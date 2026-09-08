/**
 * Distills xcodebuild output into structured diagnostics.
 *
 * This is the point of the build tools. A single xcodebuild run emits tens of
 * thousands of lines, and one compiler invocation line alone routinely runs to
 * four thousand characters of flags. Handing that to an agent burns its whole
 * context and tells it nothing. What it needs is: did the build succeed, and if
 * not, which file and line.
 */

export type Severity = "error" | "warning" | "note";

export interface Diagnostic {
  severity: Severity;
  /** Relative to the project root when it could be resolved, else absolute. */
  file?: string;
  line?: number;
  column?: number;
  message: string;
}

export interface BuildOutcome {
  succeeded: boolean;
  /** True when no explicit success or failure marker appeared in the output. */
  indeterminate: boolean;
  errors: Diagnostic[];
  warnings: Diagnostic[];
  /** Build commands xcodebuild listed as failed, trimmed to something readable. */
  failedCommands: string[];
  /** Lines of raw output the caller was spared. */
  rawLineCount: number;
}

/** `/path/File.swift:12:9: error: message` — clang, swiftc and ld all use it. */
const LOCATED = /^(\/[^\n:]+?):(\d+):(\d+):\s+(error|warning|note):\s+(.+)$/gm;

/** `clang: error: ...`, `ld: warning: ...`, `error: ...` with no file. */
const UNLOCATED = /^(?:([A-Za-z][\w.+-]*)\s*:\s*)?(error|warning):\s+(.+)$/gm;

const SUCCESS = /\*\*\s+(?:BUILD|TEST|CLEAN|ARCHIVE)\s+SUCCEEDED\s+\*\*/;
const FAILURE = /\*\*\s+(?:BUILD|TEST|CLEAN|ARCHIVE)\s+FAILED\s+\*\*/;

export interface ParseOptions {
  /** Absolute project root; matching prefixes are stripped from file paths. */
  root?: string;
  /** Maximum diagnostics of each severity to retain. */
  limit?: number;
}

export function parseBuildOutput(output: string, opts: ParseOptions = {}): BuildOutcome {
  const limit = opts.limit ?? 50;
  const root = opts.root ? (opts.root.endsWith("/") ? opts.root : opts.root + "/") : undefined;

  const seen = new Set<string>();
  const errors: Diagnostic[] = [];
  const warnings: Diagnostic[] = [];

  const add = (d: Diagnostic) => {
    // xcodebuild reports the same diagnostic once per build phase that saw it
    // — commonly twice, for compilation and module emission. Deduplicate on
    // identity, not on position in the log.
    const key = `${d.severity}|${d.file ?? ""}|${d.line ?? ""}|${d.column ?? ""}|${d.message}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (d.severity === "error") errors.push(d);
    else if (d.severity === "warning") warnings.push(d);
  };

  const relativize = (p: string): string => {
    if (root && p.startsWith(root)) return p.slice(root.length);
    return p;
  };

  LOCATED.lastIndex = 0;
  for (const m of output.matchAll(LOCATED)) {
    add({
      severity: m[4] as Severity,
      file: relativize(m[1]!),
      line: Number(m[2]),
      column: Number(m[3]),
      message: m[5]!.trim(),
    });
  }

  UNLOCATED.lastIndex = 0;
  for (const m of output.matchAll(UNLOCATED)) {
    const message = m[3]!.trim();
    // Skip anything the located pattern already claimed.
    if (/^\/.*:\d+:\d+:/.test(message)) continue;
    const prefix = m[1];
    add({
      severity: m[2] as Severity,
      message: prefix ? `${prefix}: ${message}` : message,
    });
  }

  const failedCommands = extractFailedCommands(output);
  const succeeded = SUCCESS.test(output);
  const failed = FAILURE.test(output);

  return {
    succeeded: succeeded && !failed,
    indeterminate: !succeeded && !failed,
    errors: errors.slice(0, limit),
    warnings: warnings.slice(0, limit),
    failedCommands,
    rawLineCount: countLines(output),
  };
}

/**
 * Pulls the "The following build commands failed:" block.
 *
 * Each entry is a full compiler invocation, so only the leading descriptor is
 * kept — the flags are what made the raw log unusable in the first place.
 */
function extractFailedCommands(output: string, limit = 10): string[] {
  const idx = output.indexOf("The following build commands failed:");
  if (idx === -1) return [];

  const out: string[] = [];
  const lines = output.slice(idx).split("\n").slice(1);

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^\(\d+ failures?\)$/.test(line)) break;
    out.push(line.length > 200 ? line.slice(0, 200) + " …" : line);
    if (out.length >= limit) break;
  }
  return out;
}

function countLines(s: string): number {
  if (!s) return 0;
  let n = 1;
  for (let i = 0; i < s.length; i++) if (s[i] === "\n") n++;
  return n;
}

/**
 * `xcodebuild -list -json` prints IDE log lines to stdout before the JSON, so
 * the payload has to be located rather than assumed to start at byte zero.
 */
export function parseSchemeList(output: string): {
  name?: string;
  kind?: "workspace" | "project";
  schemes: string[];
  configurations: string[];
  targets: string[];
} {
  const start = output.indexOf("{");
  if (start === -1) return { schemes: [], configurations: [], targets: [] };

  let payload: any;
  try {
    payload = JSON.parse(output.slice(start));
  } catch {
    return { schemes: [], configurations: [], targets: [] };
  }

  const container = payload.workspace ?? payload.project;
  const kind = payload.workspace ? "workspace" : payload.project ? "project" : undefined;

  return {
    name: container?.name,
    kind,
    schemes: container?.schemes ?? [],
    configurations: container?.configurations ?? [],
    targets: container?.targets ?? [],
  };
}
