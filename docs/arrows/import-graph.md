# Arrow: import-graph

Builds the local `#import` graph from the index and answers forward, reverse, cycle and fan-in queries.

## Status

**MAPPED** — mapped 2026-12-04 from git SHA `fc029a9` by brownfield sweep; not yet audited. Small, well-tested segment.

## References

### HLD
- docs/high-level-design.md (skeleton; segment list)

### LLD
- docs/intent/import-graph/import-graph-design.md

### EARS
- docs/intent/import-graph/import-graph-specs.md (10 specs)

### Tests
- test/analysis.test.ts:49-79 — directions, unresolved imports, fan-in order, cycle present / absent

### Code
- src/analysis/graph.ts

## Architecture

**Purpose:** Give consumers a header-level coupling model despite having no header search paths.

**Key Components:**
1. `buildImportGraph(index)` (`graph.ts:20`) — basename resolution into `forward`, `reverse`, `unresolved` maps.
2. `findImportCycles(graph, limit=50)` (`graph.ts:68`) — iterative DFS with an explicit stack.
3. `fanIn(graph)` (`graph.ts:116`) — headers ranked by number of importers.

Consumers: `migration-ranking` and `dead-code` (reverse, unresolved), `agent-surface` (`import_graph` tool modes, overview, report).

## Spec Coverage

| Category | Spec IDs | Implemented | Deferred | Gaps |
|----------|----------|-------------|----------|------|
| Construction | GRAPH-001 to GRAPH-006 | 6 | 0 | 0 |
| Queries | GRAPH-010 to GRAPH-013 | 4 | 0 | 0 |

**Summary:** 10 of 10 specs observed working.

## Key Findings

1. **Ambiguous basenames link to every candidate** — `#import "U.h"` with `a/U.h` and `b/U.h` indexed yields both edges (`graph.ts:45-51`; probe-verified). Deliberate: "guessing one would produce a confidently wrong graph."
2. **Directory components are discarded** — `#import "Lib/H.h"` resolves by `H.h` alone (`graph.ts:39`).
3. **Angle-bracket imports are ignored even when the header is in the tree** — `#import <Lib/H.h>` with `Lib/H.h` indexed produces no edge and no unresolved entry (`graph.ts:38`; probe-verified). Framework-style in-repo imports therefore understate coupling silently, which affects dead-code and migration results.
4. **Cycle shape** — a cycle is reported as a closed path that repeats its first node (`["X.h","Y.h","X.h"]`), capped at 50 by default (the report uses 5).
5. **No test for the ambiguous-basename case**, even though the README calls it out as a design decision.

## Work Required

### Must Fix
*(none)*

### Should Fix
1. Decide how angle-bracket imports of in-tree headers should be treated (edge, unresolved, or ignored as now).

### Nice to Have
2. Add a test for ambiguous basename resolution (GRAPH-003).
3. Add `@spec` annotations to code and tests.
