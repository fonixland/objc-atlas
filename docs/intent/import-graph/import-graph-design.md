---
parent: high-level-design
prefix: GRAPH
---

# Import Graph

## Context and Design Philosophy

In Objective-C, header coupling decides two things: how far a header change ripples through the build, and how many files a migrated class touches. The preprocessor resolves `#import` against header search paths that `objc-atlas` does not have, because it runs without a build. The graph is therefore an approximation, and it is designed to fail toward over-connection rather than toward a confident wrong answer.

## Construction

`buildImportGraph(index)` (`graph.ts:20`):

1. Build a basename → indexed paths table across all indexed Objective-C files.
2. For each file and each import:
   - Skip angle-bracket (system) imports.
   - Look up the import target's basename. If there is no match, record the target under `unresolved[file]`.
   - Otherwise add an edge to **every** candidate except the file itself, and record the reverse edge once.
3. `forward[file]` is deduplicated and present for every indexed file (possibly empty). `unresolved[file]` exists only when there is something to report.

```
forward:    file   → [headers it imports]
reverse:    header → [files importing it]
unresolved: file   → [import targets with no indexed basename match]
```

## Queries

- **Cycles** (`findImportCycles`, `graph.ts:68`): iterative DFS with three node states (unvisited, on stack, done) and an explicit work stack, which avoids recursion-depth limits on large trees. Hitting an on-stack node emits the stack slice from that node plus the node again, a closed path. Results are capped at `limit` (default 50). Rationale in the code: header cycles are "the usual reason a 'simple' header change triggers a full rebuild."
- **Fan-in** (`fanIn`, `graph.ts:116`): every header with at least one importer, with its importer count, sorted from highest to lowest.

## Decisions & Alternatives

| Decision | Chosen | Alternatives Considered | Rationale |
|----------|--------|------------------------|-----------|
| Import resolution | Basename match against indexed tree | Header search paths from the Xcode project; relative-path resolution | No build or project parsing required; matches the heuristic-index trade-off. |
| Ambiguous basename | Edge to every candidate | Pick nearest / first | "Guessing one would produce a confidently wrong graph" (`graph.ts:17-18`). |
| System imports | Ignored | Resolve against tree | [inferred] Angle brackets normally mean framework/SDK headers outside the tree. |
| Unresolved imports | Reported per file | Drop silently | Consumers (dead-code) use them to lower confidence; agents see them via `import_graph`. |
| Cycle search | Iterative DFS, capped | Recursive DFS; Tarjan SCC | [inferred] Avoids stack overflow on deep graphs; capped output fits the context-budget principle. |

## Open Questions & Future Decisions

### Resolved
*(none yet)*

### Deferred
1. **In-tree angle-bracket imports.** `#import <Lib/H.h>` produces no edge and no unresolved entry even when `Lib/H.h` is indexed (verified). That silently understates coupling for framework-style codebases.
2. **Path-qualified imports.** `"Sub/Foo.h"` matches by `Foo.h` only. Should the directory part be used to narrow ambiguous matches?
3. **Cycle completeness.** The DFS reports one cycle per back edge it meets, not every elementary cycle. Is that sufficient for "where are the header cycles"?
4. **Umbrella and prefix headers** reach files without an explicit import, so the graph understates use. This is flagged via the index's umbrella-header flag rather than modelled.

## References

- README.md "Limitations" (imports resolve by basename; umbrella headers)
- docs/intent/codebase-index/codebase-index-design.md (`FileRecord.imports`)
- docs/intent/dead-code/dead-code-design.md, docs/intent/migration-ranking/migration-ranking-design.md (consumers)
