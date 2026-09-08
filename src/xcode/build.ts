import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { checkToolchain, run } from "./exec.js";
import { parseBuildOutput, parseSchemeList, type BuildOutcome } from "../parse/diagnostics.js";
import { parseTestLog, parseTestSummary, type TestOutcome } from "../parse/xcresult.js";

export interface ProjectTarget {
  /** Directory containing the project, or the .xcodeproj/.xcworkspace itself. */
  projectPath: string;
}

/**
 * Works out how to address the project on the xcodebuild command line.
 *
 * A workspace wins over a project when both are present, matching what Xcode
 * itself does — building the .xcodeproj of a CocoaPods app is the classic way
 * to get a wall of missing-header errors.
 */
export async function resolveProjectArgs(projectPath: string): Promise<{
  args: string[];
  cwd: string;
  description: string;
}> {
  const resolved = path.resolve(projectPath);
  const stat = await fs.stat(resolved).catch(() => undefined);

  if (stat?.isFile() || resolved.endsWith(".xcworkspace") || resolved.endsWith(".xcodeproj")) {
    if (resolved.endsWith(".xcworkspace")) {
      return { args: ["-workspace", resolved], cwd: path.dirname(resolved), description: `workspace ${path.basename(resolved)}` };
    }
    if (resolved.endsWith(".xcodeproj")) {
      return { args: ["-project", resolved], cwd: path.dirname(resolved), description: `project ${path.basename(resolved)}` };
    }
  }

  const entries = await fs.readdir(resolved).catch(() => [] as string[]);
  const workspace = entries.find((e) => e.endsWith(".xcworkspace"));
  if (workspace) {
    return {
      args: ["-workspace", path.join(resolved, workspace)],
      cwd: resolved,
      description: `workspace ${workspace}`,
    };
  }
  const project = entries.find((e) => e.endsWith(".xcodeproj"));
  if (project) {
    return {
      args: ["-project", path.join(resolved, project)],
      cwd: resolved,
      description: `project ${project}`,
    };
  }
  if (entries.includes("Package.swift")) {
    return { args: [], cwd: resolved, description: "Swift package" };
  }

  return { args: [], cwd: resolved, description: resolved };
}

export interface UnavailableResult {
  ok: false;
  reason: string;
}

export async function listSchemes(projectPath: string): Promise<
  | UnavailableResult
  | {
      ok: true;
      description: string;
      name?: string;
      kind?: string;
      schemes: string[];
      configurations: string[];
      targets: string[];
    }
> {
  const toolchain = await checkToolchain();
  if (!toolchain.available) return { ok: false, reason: toolchain.reason! };

  const target = await resolveProjectArgs(projectPath);
  const res = await run("xcodebuild", [...target.args, "-list", "-json"], {
    cwd: target.cwd,
    timeoutMs: 120_000,
  });

  const parsed = parseSchemeList(res.output);
  if (parsed.schemes.length === 0 && res.code !== 0) {
    return { ok: false, reason: `xcodebuild -list failed (exit ${res.code}).\n${tail(res.output, 1500)}` };
  }

  return { ok: true, description: target.description, ...parsed };
}

export interface BuildRequest {
  projectPath: string;
  scheme: string;
  destination?: string;
  configuration?: string;
  timeoutMs?: number;
  /** Extra xcodebuild arguments, passed through verbatim. */
  extraArgs?: string[];
}

export type BuildReport =
  | UnavailableResult
  | (BuildOutcome & {
      ok: true;
      description: string;
      scheme: string;
      destination?: string;
      durationMs: number;
      timedOut: boolean;
      command: string;
    });

export async function runBuild(req: BuildRequest, action: "build" | "clean" = "build"): Promise<BuildReport> {
  const toolchain = await checkToolchain();
  if (!toolchain.available) return { ok: false, reason: toolchain.reason! };

  const target = await resolveProjectArgs(req.projectPath);
  const args = [
    ...target.args,
    "-scheme",
    req.scheme,
    ...(req.configuration ? ["-configuration", req.configuration] : []),
    ...(req.destination ? ["-destination", req.destination] : []),
    ...(req.extraArgs ?? []),
    action,
  ];

  const res = await run("xcodebuild", args, { cwd: target.cwd, timeoutMs: req.timeoutMs });
  const outcome = parseBuildOutput(res.output, { root: target.cwd });

  return {
    ok: true,
    description: target.description,
    scheme: req.scheme,
    destination: req.destination,
    durationMs: res.durationMs,
    timedOut: res.timedOut,
    command: `xcodebuild ${args.join(" ")}`,
    ...outcome,
    // An exit code still matters when no marker was printed, e.g. on timeout.
    succeeded: outcome.indeterminate ? res.code === 0 && !res.timedOut : outcome.succeeded,
  };
}

export type TestReport =
  | UnavailableResult
  | {
      ok: true;
      description: string;
      scheme: string;
      destination?: string;
      durationMs: number;
      timedOut: boolean;
      build: BuildOutcome;
      tests?: TestOutcome;
      note?: string;
    };

export async function runTests(req: BuildRequest): Promise<TestReport> {
  const toolchain = await checkToolchain();
  if (!toolchain.available) return { ok: false, reason: toolchain.reason! };

  const target = await resolveProjectArgs(req.projectPath);
  const bundle = path.join(
    await fs.mkdtemp(path.join(os.tmpdir(), "objc-atlas-xcresult-")),
    "result.xcresult",
  );

  const args = [
    ...target.args,
    "-scheme",
    req.scheme,
    ...(req.configuration ? ["-configuration", req.configuration] : []),
    ...(req.destination ? ["-destination", req.destination] : []),
    "-resultBundlePath",
    bundle,
    ...(req.extraArgs ?? []),
    "test",
  ];

  const res = await run("xcodebuild", args, { cwd: target.cwd, timeoutMs: req.timeoutMs });
  const build = parseBuildOutput(res.output, { root: target.cwd });

  let tests = await readResultBundle(bundle);
  let note: string | undefined;
  if (!tests) {
    // The bundle is missing or unreadable — usually because the build failed
    // before any test ran. Fall back to the log so the caller still gets counts.
    tests = parseTestLog(res.output);
    note =
      "Test counts were recovered from the build log because the result bundle could not be read; treat them as approximate.";
    if (tests.total === 0) tests = undefined;
  }

  await fs.rm(path.dirname(bundle), { recursive: true, force: true }).catch(() => {});

  return {
    ok: true,
    description: target.description,
    scheme: req.scheme,
    destination: req.destination,
    durationMs: res.durationMs,
    timedOut: res.timedOut,
    build,
    tests,
    note,
  };
}

async function readResultBundle(bundlePath: string): Promise<TestOutcome | undefined> {
  const exists = await fs.stat(bundlePath).catch(() => undefined);
  if (!exists) return undefined;

  const res = await run(
    "xcrun",
    ["xcresulttool", "get", "test-results", "summary", "--path", bundlePath, "--format", "json"],
    { timeoutMs: 120_000 },
  );
  if (res.code !== 0) return undefined;
  return parseTestSummary(res.output);
}

function tail(s: string, n: number): string {
  return s.length <= n ? s : "…" + s.slice(s.length - n);
}
