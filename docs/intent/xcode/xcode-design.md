---
parent: high-level-design
prefix: XC
---

# Xcode Build & Test

## Context and Design Philosophy

Ranking a class for migration is only half a workflow. The other half is migrating it and finding out what broke:

```
migration_candidates → edit → xcode_build → read the errors → repeat
```

Two principles shape the segment:

- **Headless.** No running Xcode and no GUI session, so the tools work over SSH, on a build box and in CI. Xcode's own MCP bridge (`mcpbridge`) needs a running Xcode instance and deliberately doesn't cover this case (README "Building and testing").
- **Distill, don't relay.** A single compiler invocation line in real `xcodebuild` output runs past 4,000 characters, and a full build is tens of thousands of lines. Handing that to an agent "burns its whole context and tells it nothing" (`diagnostics.ts:4-8`). The segment returns *did it succeed, and if not, which file and line*.

Off macOS the tools return `{ ok: false, reason }` instead of throwing, so the indexing and analysis tools keep working on Linux.

## Process Execution

`run(command, args, opts)` (`exec.ts:30`):

- Spawns with an **argument array, never a shell string**, so nothing in a scheme or path can be read as shell syntax.
- Merges stdout and stderr and sets `NSUnbufferedIO=YES`.
- Keeps output **tail-first** up to 8 MB by default, dropping the oldest chunks, because failures land at the end and an unbounded log is a memory risk.
- Times out after 15 minutes by default: SIGTERM, then SIGKILL 5 s later. The result reports `timedOut`.
- Never rejects. A spawn error is appended to the output and the exit code is `null`.

`checkToolchain()` (`exec.ts:101`) is cached per process. It reports unavailable on non-darwin platforms and when `xcodebuild -version` exits non-zero (with an `xcode-select` hint; Command Line Tools alone are not enough). Otherwise it records the Xcode version line.

## Project Resolution

`resolveProjectArgs(path)` (`build.ts:21`):

| Input | Result |
|---|---|
| path ending `.xcworkspace` | `-workspace <path>`, cwd = parent |
| path ending `.xcodeproj` | `-project <path>`, cwd = parent |
| directory containing a `.xcworkspace` | `-workspace` (wins over a project, "matching what Xcode itself does"; building a CocoaPods app's `.xcodeproj` produces a wall of missing-header errors) |
| directory containing a `.xcodeproj` | `-project` |
| directory containing `Package.swift` | no container args; "Swift package" |
| anything else | no container args; description is the path |

## Operations

- **List schemes**: `xcodebuild … -list -json` with a 120 s timeout. It is a failure only when no schemes were parsed *and* the exit code is non-zero. The failure reason includes the last 1,500 characters of output.
- **Build / clean**: `xcodebuild <container> -scheme S [-configuration C] [-destination D] [extraArgs] build|clean`. The report includes the command line, duration, `timedOut` and the distilled outcome. When the outcome is indeterminate, `succeeded` falls back to exit code 0 and not timed out.
- **Test**: as build, plus `-resultBundlePath <tmp>/result.xcresult` and the `test` action. Counts come from `xcrun xcresulttool get test-results summary --format json`. If the bundle is missing or unreadable, counts are recovered from the log, and a note marks them approximate; zero recovered tests means no `tests` field. The temp directory is always removed.

## Build-Output Distillation

`parseBuildOutput(output, { root, limit = 50 })`:

- **Located diagnostics**: `/abs/path:line:col: error|warning|note: message` (clang, swiftc, ld). The project-root prefix is stripped from paths.
- **Unlocated diagnostics**: `tool: error: …`, `ld: warning: …`, bare `error: …`. Kept with the tool prefix in the message.
- **Deduplication** on severity + file + line + column + message, because xcodebuild repeats a diagnostic once per build phase.
- Notes are parsed but not kept. Errors and warnings are each capped at `limit`.
- **Result**: `succeeded` when a `** BUILD|TEST|CLEAN|ARCHIVE SUCCEEDED **` marker appears and no FAILED marker does; `indeterminate` when neither marker appears.
- **Failed commands**: the "The following build commands failed:" block, up to 10 entries, each cut to 200 characters, stopping at the `(N failures)` tally.
- `rawLineCount` tells the caller how much log was spared.

`parseSchemeList` finds the JSON payload after xcodebuild's leading IDE log lines (from the first `{`). If the output is malformed it returns empty lists rather than throwing.

## Test Results

- **Primary**: `parseTestSummary`. Reads result, total, passed, failed, skipped, environment, and up to 50 failures (test identifier, target, message), with `source: "xcresult"`. It returns `undefined` when the payload has neither `totalTestCount` nor `passedTests`, so the caller can fall back.
- **Fallback**: `parseTestLog`. Counts `Test Case '…' passed|failed|skipped` lines and extracts `error: -[Class test] : message` failures (deduplicated, max 50), with `source: "log"`.

## Decisions & Alternatives

| Decision | Chosen | Alternatives Considered | Rationale |
|----------|--------|------------------------|-----------|
| Driver | Headless `xcodebuild` | Xcode `mcpbridge`; GUI automation | Works over SSH, on build boxes and in CI; `mcpbridge` needs a running Xcode. |
| Output to caller | Structured diagnostics, never the log | Raw / tailed log | Logs exhaust agent context and answer nothing. |
| Process invocation | Argument array | Shell string | No shell interpretation of scheme or path names. |
| Retention | Tail-first, 8 MB | Unbounded; head-first | Failures land late; unbounded logs are a memory risk. |
| Container choice | Workspace over project | Project first | Matches Xcode; avoids CocoaPods missing-header failures. |
| Test counts | `.xcresult` via `xcresulttool`, log fallback labelled `source` | Log scraping only | Cleaner and more reliable; `xcresulttool` has changed shape between releases, so a fallback is kept. |
| Missing toolchain | `{ok:false, reason}` | Throw | Indexing tools must keep working on Linux and in CI. |
| Indeterminate outcome | Explicit flag | Guess from content | "Flagged indeterminate rather than guessed at" (test name). |

## Open Questions & Future Decisions

### Resolved
*(none yet)*

### Deferred
1. **Silent caps.** Diagnostics are capped at 50 per severity with no total or truncation flag; `truncatedBytes` is never surfaced. Should these follow the MCP layer's "truncate and say so" rule?
2. **Untested degradation.** CI claims Linux runs check graceful degradation, but no test exercises it.
3. **Toolchain caching** also caches failures for the process lifetime. Intended?
4. **Indeterminate handling** differs between build (exit-code fallback) and test (none).
5. **Stale note** when the log fallback yields zero tests.
6. **Multiple containers** in one directory: the first `readdir` entry wins silently.
7. **Relative-path diagnostics** are not matched. Does xcodebuild ever emit them in practice?
8. **`extraArgs`** is supported here but not exposed through MCP (see `agent-surface`). Intentional, for safety?

## References

- README.md "Building and testing"
- .github/workflows/ci.yml (Linux matrix rationale)
- docs/intent/agent-surface/agent-surface-design.md (tool exposure, project-path defaulting)
