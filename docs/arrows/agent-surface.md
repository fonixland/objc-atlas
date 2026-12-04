# Arrow: agent-surface

Exposes the index, analyses and build tools to coding agents as an MCP server over stdio, and to humans as a one-shot `--report` text summary.

## Status

**MAPPED** — mapped 2026-12-04 from git SHA `fc029a9` by brownfield sweep; not yet audited. Behavior is straightforward, but it has no unit tests; only the CI smoke run touches it.

## References

### HLD
- docs/high-level-design.md (skeleton; segment list)

### LLD
- docs/intent/agent-surface/agent-surface-design.md

### EARS
- docs/intent/agent-surface/agent-surface-specs.md (27 specs)

### Tests
- *(no unit tests)*
- .github/workflows/ci.yml:28-46 — smoke: `--report` on a fresh AFNetworking clone, greps for `Objective-C files` and `RUNTIME-RESOLVED REFERENCES`

### Code
- src/index.ts
- src/report.ts
- package.json (`bin`, `version`)

## Architecture

**Purpose:** Turn the library into something an agent can call with bounded, structured answers, and something a person can run once with no MCP client.

**Key Components:**
1. `McpServer` + 12 `registerTool` calls (`index.ts:50-447`), Zod input schemas.
2. Session (`index.ts:22-34`) — single in-memory `{ index, graph }`, replaced on each `index_codebase`.
3. `truncate` (`index.ts:40-48`) — `{ total, returned, truncated, results }` envelope, default 50, max 300.
4. `projectRootOr` (`index.ts:57-65`) — build tools default to the indexed root.
5. `main` (`index.ts:450-469`) — `--report <path>` mode vs stdio server.
6. `runReport` (`report.ts:11`) — fixed-section plain-text summary.

## Spec Coverage

| Category | Spec IDs | Implemented | Deferred | Gaps |
|----------|----------|-------------|----------|------|
| Server & session | MCP-001 to MCP-005 | 5 | 0 | 0 |
| Index & orientation tools | MCP-010 to MCP-015 | 6 | 0 | 0 |
| Analysis tools | MCP-020 to MCP-024 | 5 | 0 | 0 |
| Build tools | MCP-030 to MCP-032 | 3 | 0 | 0 |
| Report mode | MCP-040 to MCP-047 | 8 | 0 | 0 |

**Summary:** 27 of 27 specs observed in code; none covered by unit tests.

## Key Findings

1. **No unit tests.** None of the tool handlers, `truncate`, `projectRootOr`, argument parsing or `runReport` is tested. The CI smoke run checks only that two section headings appear.
2. **Errors are signalled two ways.** "No session" and "no projectPath" *throw* (`index.ts:29-33,57-63`), which reaches the client as a tool error. An unknown class or a missing `file` *returns* a normal JSON payload with an `error` field (`index.ts:223-228,314`).
3. **Version is hard-coded twice:** `"0.2.0"` in `index.ts:50` and in `package.json:3`.
4. **Capabilities built below but not exposed:** `xcode_build`/`xcode_test` don't accept `extraArgs`; `index_codebase` doesn't accept `maxFiles`; `xcode_test` has no clean option.
5. **Upstream inflation shows here.** `codebase_overview.largestClasses`, `class_detail.methods` and the report's "LARGEST CLASSES" use `effectiveMethods`, which repeats header-declared methods (see `codebase-index` Key Finding 2).
6. **Easiest and hardest can overlap in the report.** It prints the 6 easiest and 3 hardest classes (`report.ts:71-80`), so with fewer than 9 classes the same class appears in both lists.
7. **CLI is minimal.** `--report` is found anywhere in argv; there is no `--help` or `--version`.

## Work Required

### Must Fix
*(none)*

### Should Fix
1. Add handler-level tests (session guard, truncation envelope, `projectRootOr`, `--report` argument handling).
2. Choose one error-signalling convention for tool failures.
3. Read the server version from `package.json`.

### Nice to Have
4. Decide whether `extraArgs` / `maxFiles` should be exposed.
5. Avoid easiest/hardest overlap in the report for small codebases.
6. Add `@spec` annotations to code.
