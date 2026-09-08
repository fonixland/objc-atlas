import test from "node:test";
import assert from "node:assert/strict";
import { parseBuildOutput, parseSchemeList } from "../src/parse/diagnostics.js";
import { parseTestLog, parseTestSummary } from "../src/parse/xcresult.js";

/**
 * Fixtures below are trimmed from real `xcodebuild` output (Xcode 26.6). The
 * noise line is genuine and kept deliberately short-ish: in the real log a
 * single compiler invocation runs past four thousand characters, which is the
 * whole reason these parsers exist.
 */
const NOISE =
  "    builtin-Swift-Compilation-Requirements -- /Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc -module-name AtlasProbe -Onone -DSWIFT_PACKAGE -DDEBUG -sdk /Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX26.5.sdk -target arm64-apple-macos10.13 -g -module-cache-path /Users/x/Library/Developer/Xcode/DerivedData/ModuleCache.noindex";

const FAILED_BUILD = [
  "note: Building targets in dependency order",
  NOISE,
  "/Users/bill/proj/Sources/AtlasProbe/AtlasProbe.swift:5:16: error: cannot convert return expression of type 'String' to return type 'Int'",
  NOISE,
  "/Users/bill/proj/Sources/AtlasProbe/AtlasProbe.swift:8:16: error: cannot find 'undefinedSymbol' in scope",
  "/Users/bill/proj/Sources/AtlasProbe/AtlasProbe.swift:5:16: error: cannot convert return expression of type 'String' to return type 'Int'",
  "/Users/bill/proj/Sources/AtlasProbe/AtlasProbe.swift:4:13: warning: initialization of immutable value 'unused' was never used",
  "",
  "** BUILD FAILED **",
  "",
  "",
  "The following build commands failed:",
  "\tSwiftCompile normal arm64 /Users/bill/proj/Sources/AtlasProbe/AtlasProbe.swift (in target 'AtlasProbe' from project 'AtlasProbe')",
  "\tBuilding workspace pkg with scheme AtlasProbe",
  "(3 failures)",
].join("\n");

const CLEAN_BUILD = [
  "note: Building targets in dependency order",
  NOISE,
  "/Users/bill/proj/Sources/AtlasProbe/AtlasProbe.swift:4:13: warning: initialization of immutable value 'unused' was never used",
  "",
  "** BUILD SUCCEEDED **",
  "",
].join("\n");

test("errors and warnings are extracted with file, line and column", () => {
  const r = parseBuildOutput(FAILED_BUILD, { root: "/Users/bill/proj" });

  assert.equal(r.succeeded, false);
  assert.equal(r.indeterminate, false);
  assert.equal(r.errors.length, 2);

  const first = r.errors[0]!;
  assert.equal(first.file, "Sources/AtlasProbe/AtlasProbe.swift", "the root prefix is stripped");
  assert.equal(first.line, 5);
  assert.equal(first.column, 16);
  assert.match(first.message, /cannot convert return expression/);

  assert.equal(r.warnings.length, 1);
  assert.equal(r.warnings[0]!.line, 4);
});

test("a diagnostic repeated across build phases is reported once", () => {
  const r = parseBuildOutput(FAILED_BUILD);
  const dupes = r.errors.filter((e) => e.line === 5 && e.column === 16);
  assert.equal(dupes.length, 1, "xcodebuild emits the same error per phase; the report must not");
});

test("a successful build is reported as such, warnings and all", () => {
  const r = parseBuildOutput(CLEAN_BUILD, { root: "/Users/bill/proj" });
  assert.equal(r.succeeded, true);
  assert.equal(r.errors.length, 0);
  assert.equal(r.warnings.length, 1);
});

test("failed build commands are captured and truncated", () => {
  const r = parseBuildOutput(FAILED_BUILD);
  assert.equal(r.failedCommands.length, 2, "the '(3 failures)' tally line is not a command");
  assert.match(r.failedCommands[0]!, /^SwiftCompile/);
  for (const c of r.failedCommands) assert.ok(c.length <= 202);
});

test("output with no result marker is flagged indeterminate rather than guessed at", () => {
  const r = parseBuildOutput("some output\nwith no marker\n");
  assert.equal(r.indeterminate, true);
  assert.equal(r.succeeded, false);
});

test("the raw line count is reported so the caller knows what it was spared", () => {
  const r = parseBuildOutput(FAILED_BUILD);
  assert.ok(r.rawLineCount > 10);
});

test("unlocated tool errors are captured", () => {
  const r = parseBuildOutput("clang: error: linker command failed with exit code 1\n** BUILD FAILED **");
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0]!.message, /^clang: linker command failed/);
  assert.equal(r.errors[0]!.file, undefined);
});

test("diagnostics are capped", () => {
  const many = Array.from(
    { length: 200 },
    (_, i) => `/p/File.swift:${i + 1}:1: error: problem number ${i}`,
  ).join("\n");
  const r = parseBuildOutput(many + "\n** BUILD FAILED **", { limit: 10 });
  assert.equal(r.errors.length, 10);
});

test("scheme list is parsed past xcodebuild's leading log noise", () => {
  const raw = [
    "2026-09-08 01:41:35.174 xcodebuild[16525:459262] [MT] IDERunDestination: Supported platforms for the buildables in the current scheme is empty.",
    '{',
    '  "workspace" : {',
    '    "name" : "pkg",',
    '    "schemes" : [',
    '      "AtlasProbe"',
    '    ]',
    '  }',
    '}',
  ].join("\n");

  const parsed = parseSchemeList(raw);
  assert.equal(parsed.kind, "workspace");
  assert.equal(parsed.name, "pkg");
  assert.deepEqual(parsed.schemes, ["AtlasProbe"]);
});

test("malformed scheme output yields an empty list rather than throwing", () => {
  assert.deepEqual(parseSchemeList("not json at all").schemes, []);
  assert.deepEqual(parseSchemeList("{ broken").schemes, []);
});

const SUMMARY_JSON = JSON.stringify({
  environmentDescription: "AtlasProbe · Built with macOS 26.6.2",
  result: "Failed",
  totalTestCount: 2,
  passedTests: 1,
  failedTests: 1,
  skippedTests: 0,
  testFailures: [
    {
      failureText: 'XCTAssertEqual failed: ("42") is not equal to ("99") - deliberate failure',
      targetName: "AtlasProbeTests",
      testIdentifierString: "AtlasProbeTests/testFails()",
      testName: "testFails()",
    },
  ],
});

test("test results come from the xcresult bundle when it is available", () => {
  const r = parseTestSummary(SUMMARY_JSON)!;
  assert.ok(r);
  assert.equal(r.source, "xcresult");
  assert.equal(r.result, "Failed");
  assert.equal(r.total, 2);
  assert.equal(r.passed, 1);
  assert.equal(r.failed, 1);
  assert.equal(r.failures[0]!.test, "AtlasProbeTests/testFails()");
  assert.match(r.failures[0]!.message, /is not equal to/);
});

test("an unusable result bundle returns undefined so the caller can fall back", () => {
  assert.equal(parseTestSummary("not json"), undefined);
  assert.equal(parseTestSummary('{"unrelated": true}'), undefined);
});

test("the log fallback recovers counts and failures", () => {
  const log = [
    "Test Case '-[AtlasProbeTests.AtlasProbeTests testFails]' started.",
    "/Users/bill/proj/Tests/AtlasProbeTests.swift:9: error: -[AtlasProbeTests.AtlasProbeTests testFails] : XCTAssertEqual failed: (\"42\") is not equal to (\"99\")",
    "Test Case '-[AtlasProbeTests.AtlasProbeTests testFails]' failed (0.494 seconds).",
    "Test Case '-[AtlasProbeTests.AtlasProbeTests testPasses]' started.",
    "Test Case '-[AtlasProbeTests.AtlasProbeTests testPasses]' passed (0.001 seconds).",
    "** TEST FAILED **",
  ].join("\n");

  const r = parseTestLog(log);
  assert.equal(r.source, "log");
  assert.equal(r.passed, 1);
  assert.equal(r.failed, 1);
  assert.equal(r.total, 2);
  assert.equal(r.failures.length, 1);
  assert.match(r.failures[0]!.test, /testFails/);
});

test("a test log records TEST FAILED as a build-level failure too", () => {
  const r = parseBuildOutput("** TEST FAILED **");
  assert.equal(r.succeeded, false);
  assert.equal(r.indeterminate, false);
});
