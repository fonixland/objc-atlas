# Xcode Build & Test — Specs

Brownfield-mapped 2026-12-04 at `fc029a9`. `[x]` = observed working in current code. XC-001 to XC-025 are verified by code reading only; XC-030 onward are covered by `test/diagnostics.test.ts`.

## Toolchain and Execution

- [x] **XC-001**: If the host platform is not macOS, then the build, test and scheme-listing operations shall return an unavailable result with a reason stating that xcodebuild requires macOS, without throwing.
- [x] **XC-002**: If `xcodebuild -version` exits non-zero on macOS, then the build, test and scheme-listing operations shall return an unavailable result with a reason explaining how to install and select Xcode.
- [x] **XC-003**: When running an external command for the build tools, the system shall pass arguments as an array and shall not invoke a shell.
- [x] **XC-004**: When an external command's combined output exceeds the retention ceiling (default 8 MB), the system shall discard the oldest output and keep the most recent.
- [x] **XC-005**: When an external command exceeds its timeout (default 15 minutes), the system shall send SIGTERM, send SIGKILL 5 seconds later if needed, and report the run as timed out.
- [x] **XC-006**: If an external command cannot be spawned, then the system shall return a result with a null exit code and the spawn error appended to the output, rather than throwing.

## Project Resolution

- [x] **XC-010**: When given a path ending in `.xcworkspace` or `.xcodeproj`, the build tools shall address it directly as `-workspace` or `-project` and run from its parent directory.
- [x] **XC-011**: When given a directory, the build tools shall prefer a `.xcworkspace` in it over a `.xcodeproj`, and a `.xcodeproj` over a `Package.swift`.
- [x] **XC-012**: When given a directory containing none of `.xcworkspace`, `.xcodeproj` or `Package.swift`, the build tools shall run xcodebuild in that directory with no container arguments.

## Schemes, Build and Test

- [x] **XC-020**: When listing schemes, the system shall run `xcodebuild -list -json` and return the container's name, kind, schemes, configurations and targets.
- [x] **XC-021**: If listing schemes yields no schemes and xcodebuild exits non-zero, then the system shall return an unavailable result including the last 1,500 characters of output.
- [x] **XC-022**: When building or cleaning, the system shall pass the scheme and any given configuration and destination to xcodebuild, and return the distilled outcome with the command line, duration and timed-out flag.
- [x] **XC-023**: When a build's output contains no success or failure marker, the system shall report success only if xcodebuild exited 0 and did not time out.
- [x] **XC-024**: When running tests, the system shall direct xcodebuild to write a result bundle to a fresh temporary directory, read test results from that bundle, and remove the temporary directory afterwards.
- [x] **XC-025**: If the test result bundle is missing or unreadable, then the system shall recover test counts from the log and attach a note that the counts are approximate; if the log yields no tests, the system shall omit test results.

## Build-Output Distillation

- [x] **XC-030**: When distilling build output, the system shall extract each `/absolute/path:line:column: error|warning: message` diagnostic with severity, file, line, column and message, stripping the project-root prefix from the file path.
- [x] **XC-031**: When distilling build output, the system shall extract unlocated `tool: error|warning: message` and bare `error|warning: message` diagnostics, keeping the tool prefix in the message.
- [x] **XC-032**: When the same diagnostic (same severity, file, line, column and message) appears more than once in build output, the system shall report it once.
- [x] **XC-033**: When distilling build output, the system shall retain at most the configured number of errors and of warnings (default 50 each).
- [x] **XC-034**: When distilling build output, the system shall report success only if a `** BUILD|TEST|CLEAN|ARCHIVE SUCCEEDED **` marker appears and no corresponding FAILED marker appears, and shall flag the outcome as indeterminate when neither marker appears.
- [x] **XC-035**: When build output contains a "The following build commands failed:" block, the system shall report up to 10 of the listed commands, each truncated to 200 characters, excluding the `(N failures)` tally line.
- [x] **XC-036**: When parsing scheme-list output, the system shall locate the JSON payload after any leading log lines and, if it cannot be parsed, return empty lists rather than throwing.

## Test Results

- [x] **XC-040**: When reading an xcresult summary, the system shall report result, total, passed, failed and skipped counts, environment, and up to 50 failures with test identifier, target and message, labelled with source `xcresult`.
- [x] **XC-041**: If an xcresult summary is not JSON or lacks both a total-test count and a passed-test count, then the system shall return no result so the caller can fall back.
- [x] **XC-042**: When recovering test results from a log, the system shall count `Test Case '…' passed|failed|skipped` lines, extract up to 50 deduplicated `-[Class test]` failure messages, and label the result with source `log`.
