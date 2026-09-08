import { spawn } from "node:child_process";
import os from "node:os";

export interface RunResult {
  code: number | null;
  output: string;
  timedOut: boolean;
  durationMs: number;
  /** Bytes discarded because the output exceeded the retention ceiling. */
  truncatedBytes: number;
}

export interface RunOptions {
  cwd?: string;
  timeoutMs?: number;
  /** Retain at most this many bytes; the tail is kept, since errors land late. */
  maxBytes?: number;
}

const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

/**
 * Runs a command with an argument array — never a shell string, so nothing in a
 * scheme or path name can be interpreted as shell syntax.
 *
 * Output is retained tail-first: a build that fails does so at the end, and
 * holding an unbounded log for a large project is a real memory risk.
 */
export function run(command: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const started = Date.now();

  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: opts.cwd,
      env: { ...process.env, NSUnbufferedIO: "YES" },
      stdio: ["ignore", "pipe", "pipe"],
    });

    const chunks: string[] = [];
    let bytes = 0;
    let truncatedBytes = 0;
    let timedOut = false;

    const collect = (buf: Buffer) => {
      const s = buf.toString("utf8");
      chunks.push(s);
      bytes += s.length;
      while (bytes > maxBytes && chunks.length > 1) {
        const dropped = chunks.shift()!;
        bytes -= dropped.length;
        truncatedBytes += dropped.length;
      }
    };

    child.stdout.on("data", collect);
    child.stderr.on("data", collect);

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5000).unref();
    }, timeoutMs);

    const finish = (code: number | null) => {
      clearTimeout(timer);
      resolve({
        code,
        output: chunks.join(""),
        timedOut,
        durationMs: Date.now() - started,
        truncatedBytes,
      });
    };

    child.on("error", (err) => {
      chunks.push(`\n${command}: ${err.message}\n`);
      finish(null);
    });
    child.on("close", finish);
  });
}

export interface ToolchainStatus {
  available: boolean;
  reason?: string;
  xcodeVersion?: string;
}

let cachedToolchain: ToolchainStatus | undefined;

/**
 * Reports whether xcodebuild can be used here.
 *
 * The indexing tools are pure string work and run anywhere, including Linux CI.
 * The build tools are not. Rather than crashing on a non-macOS host, they return
 * a result that says plainly why they cannot run.
 */
export async function checkToolchain(): Promise<ToolchainStatus> {
  if (cachedToolchain) return cachedToolchain;

  if (os.platform() !== "darwin") {
    cachedToolchain = {
      available: false,
      reason: `xcodebuild requires macOS; this host reports "${os.platform()}". The indexing and analysis tools work here regardless.`,
    };
    return cachedToolchain;
  }

  const res = await run("xcodebuild", ["-version"], { timeoutMs: 30_000 });
  if (res.code !== 0) {
    cachedToolchain = {
      available: false,
      reason:
        "xcodebuild is not usable. Install Xcode and select it with `sudo xcode-select -s /Applications/Xcode.app`. Command Line Tools alone are not enough.",
    };
    return cachedToolchain;
  }

  cachedToolchain = {
    available: true,
    xcodeVersion: res.output.split("\n")[0]?.trim(),
  };
  return cachedToolchain;
}
