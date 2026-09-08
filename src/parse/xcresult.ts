/**
 * Reads test results from an .xcresult bundle summary.
 *
 * `xcrun xcresulttool get test-results summary --format json` returns counts and
 * per-failure detail directly, which is both cleaner and more reliable than
 * scraping `Test Case '-[…]' failed` lines out of the log. The log scraper below
 * is the fallback for when the bundle is missing or xcresulttool changes shape,
 * which it has done between Xcode releases before.
 */

export interface TestFailure {
  test: string;
  target?: string;
  message: string;
}

export interface TestOutcome {
  /** "Passed" | "Failed" | whatever xcresulttool reported. */
  result: string;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  failures: TestFailure[];
  environment?: string;
  /** How the numbers were obtained, so the caller can weigh them. */
  source: "xcresult" | "log";
}

export function parseTestSummary(json: string, limit = 50): TestOutcome | undefined {
  const start = json.indexOf("{");
  if (start === -1) return undefined;

  let payload: any;
  try {
    payload = JSON.parse(json.slice(start));
  } catch {
    return undefined;
  }
  if (typeof payload !== "object" || payload === null) return undefined;
  if (payload.totalTestCount === undefined && payload.passedTests === undefined) return undefined;

  const failures: TestFailure[] = Array.isArray(payload.testFailures)
    ? payload.testFailures.slice(0, limit).map((f: any) => ({
        test: f.testIdentifierString ?? f.testName ?? "(unknown test)",
        target: f.targetName,
        message: f.failureText ?? "",
      }))
    : [];

  return {
    result: payload.result ?? (payload.failedTests > 0 ? "Failed" : "Passed"),
    total: payload.totalTestCount ?? 0,
    passed: payload.passedTests ?? 0,
    failed: payload.failedTests ?? 0,
    skipped: payload.skippedTests ?? 0,
    failures,
    environment: payload.environmentDescription,
    source: "xcresult",
  };
}

const CASE_RESULT = /^Test Case '(.+?)' (passed|failed|skipped)\b/gm;
const CASE_FAILURE = /^(?:\/[^\n:]+:\d+:\s+)?error:\s+(-\[[^\]]+\])\s*:\s*(.+)$/gm;

/** Fallback: recover counts from the raw xcodebuild test log. */
export function parseTestLog(output: string, limit = 50): TestOutcome {
  let passed = 0;
  let failed = 0;
  let skipped = 0;

  CASE_RESULT.lastIndex = 0;
  for (const m of output.matchAll(CASE_RESULT)) {
    if (m[2] === "passed") passed++;
    else if (m[2] === "failed") failed++;
    else skipped++;
  }

  const failures: TestFailure[] = [];
  const seen = new Set<string>();
  CASE_FAILURE.lastIndex = 0;
  for (const m of output.matchAll(CASE_FAILURE)) {
    const test = m[1]!;
    const message = m[2]!.trim();
    const key = `${test}|${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (failures.length < limit) failures.push({ test, message });
  }

  return {
    result: failed > 0 ? "Failed" : "Passed",
    total: passed + failed + skipped,
    passed,
    failed,
    skipped,
    failures,
    source: "log",
  };
}
