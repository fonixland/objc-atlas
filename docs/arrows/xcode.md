# Arrow: xcode

Runs `xcodebuild` headlessly (list schemes, build, clean, test) and distills its output into structured diagnostics and test results instead of raw logs.

## Status

**MAPPED** — mapped 2026-12-04 from git SHA `fc029a9` by brownfield sweep; not yet audited. Output parsers are well tested against real Xcode 26.6 fixtures; process execution and orchestration have no tests.

## References

### HLD
- docs/high-level-design.md (skeleton; segment list)

### LLD
- docs/intent/xcode/xcode-design.md

### EARS
- docs/intent/xcode/xcode-specs.md (25 specs)

### Tests
- test/diagnostics.test.ts — build-output parsing, scheme list, xcresult summary, log fallback

### Code
- src/xcode/exec.ts
- src/xcode/build.ts
- src/parse/diagnostics.ts
- src/parse/xcresult.ts

## Architecture

**Purpose:** Close the migrate → build → read errors → repeat loop for an agent without handing it a log of tens of thousands of lines.

**Key Components:**
1. `run` (`exec.ts:30`) — spawn with argument array, tail-retained output, timeout with SIGTERM → SIGKILL.
2. `checkToolchain` (`exec.ts:101`) — cached macOS + `xcodebuild -version` probe; returns a reason instead of throwing.
3. `resolveProjectArgs` (`build.ts:21`) — workspace > project > Swift package.
4. `listSchemes` / `runBuild` / `runTests` (`build.ts:67,118,164`) — orchestration; `runTests` writes a temp `.xcresult` bundle and removes it.
5. `parseBuildOutput` / `parseSchemeList` (`parse/diagnostics.ts`) — diagnostics, result markers, failed-commands block, scheme JSON.
6. `parseTestSummary` / `parseTestLog` (`parse/xcresult.ts`) — `xcresulttool` JSON with log-scrape fallback, labelled by `source`.

Consumed by `agent-surface` (`xcode_schemes`, `xcode_build`, `xcode_test`).

## Spec Coverage

| Category | Spec IDs | Implemented | Deferred | Gaps |
|----------|----------|-------------|----------|------|
| Toolchain & execution | XC-001 to XC-006 | 6 | 0 | 0 |
| Project resolution | XC-010 to XC-012 | 3 | 0 | 0 |
| Schemes, build, test | XC-020 to XC-025 | 6 | 0 | 0 |
| Build-output distillation | XC-030 to XC-036 | 7 | 0 | 0 |
| Test results | XC-040 to XC-042 | 3 | 0 | 0 |

**Summary:** 25 of 25 specs observed in code; XC-001 to XC-025 are verified by reading only (no tests).

## Key Findings

1. **Graceful degradation is claimed by CI but not tested.** `ci.yml:10-13` says the Linux run checks that "the build tools … degrade gracefully rather than throw when xcodebuild is absent", but no test calls `checkToolchain`, `runBuild`, `runTests` or `listSchemes` (grep-verified). On Linux the suite never touches `src/xcode/`.
2. **Diagnostic caps are silent.** Errors and warnings are each capped at 50 (`diagnostics.ts:51,104-105`), and nothing in `BuildOutcome` reports the totals or that truncation happened. That contradicts the project principle that truncated lists "say so" (`index.ts:14-18`).
3. **Output truncation is not reported.** `run` counts `truncatedBytes` (`exec.ts:47-56`), but neither `BuildReport` nor `TestReport` includes it. The count is in UTF-16 code units, not bytes.
4. **Toolchain status is cached for the process lifetime, including failures** (`exec.ts:92-127`). Installing or selecting Xcode mid-session needs a server restart.
5. **Inconsistent fallback for indeterminate results.** `runBuild` uses the exit code when no result marker appears (`build.ts:146`); `runTests` does not apply the same fallback to its `build` outcome (`build.ts:187`).
6. **Stale note after a failed log fallback.** In `runTests`, when the log fallback finds zero tests, `tests` becomes `undefined` but the `note` saying "counts were recovered from the build log" is still returned (`build.ts:194-197`).
7. **Some diagnostic forms are not matched.** Diagnostics with relative paths, and `note:` lines, are dropped by design or by omission (`diagnostics.ts:35-38,65-66`).
8. **Directory scan picks the first match.** When a directory contains several `.xcworkspace` or `.xcodeproj` bundles, the first one `readdir` returns wins (`build.ts:39-47`).

## Work Required

### Must Fix
*(none)*

### Should Fix
1. Report totals and truncation for capped diagnostics (and `truncatedBytes`).
2. Add tests for orchestration's unavailable path (non-darwin) so CI enforces what `ci.yml` claims.
3. Clear the `note` when the log fallback yields no tests; align indeterminate handling between build and test.

### Nice to Have
4. Allow re-probing the toolchain after a failure.
5. Surface ambiguity when multiple workspaces/projects are present.
6. Add `@spec` annotations to code and tests.
