# Import Graph — Specs

Brownfield-mapped 2026-12-04 at `fc029a9`. `[x]` = observed working in current code.

## Construction

- [x] **GRAPH-001**: When building the import graph, the system shall ignore angle-bracket (system) imports.
- [x] **GRAPH-002**: When building the import graph, the system shall resolve each quoted import by matching the basename of its target against the basenames of indexed Objective-C files.
- [x] **GRAPH-003**: When a quoted import's basename matches more than one indexed file, the system shall record an edge to every matching file.
- [x] **GRAPH-004**: When a quoted import's basename matches no indexed file, the system shall record the import target in that file's unresolved-imports list.
- [x] **GRAPH-005**: When building the import graph, the system shall record each resolved edge in both directions (file → imported header, and header → importing file) without duplicates.
- [x] **GRAPH-006**: When an import resolves to the importing file itself, the system shall not record an edge.

## Queries

- [x] **GRAPH-010**: When asked for import cycles, the system shall return each cycle it finds as a path of files that begins and ends with the same file.
- [x] **GRAPH-011**: When asked for import cycles, the system shall return at most the requested limit (default 50).
- [x] **GRAPH-012**: If the import graph contains no cycle, then the system shall return an empty cycle list.
- [x] **GRAPH-013**: When asked for fan-in, the system shall return every header that has at least one importing file, with its importer count, ordered from most to fewest importers.
