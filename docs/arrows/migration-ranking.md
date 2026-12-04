# Arrow: migration-ranking

Ranks every indexed class by how hard an Objective-C → Swift migration is likely to be, with the factors and reasons behind each score.

## Status

**MAPPED** — mapped 2026-12-04 from git SHA `fc029a9` by brownfield sweep; not yet audited. Ranking works and is transparent, but three probe-verified inflations skew absolute scores.

## References

### HLD
- docs/high-level-design.md (skeleton; segment list)

### LLD
- docs/intent/migration-ranking/migration-ranking-design.md

### EARS
- docs/intent/migration-ranking/migration-ranking-specs.md (11 specs)

### Tests
- test/analysis.test.ts:81-127 — leaf ahead of hub, ObjC++ and runtime refs push down, factors always present

### Code
- src/analysis/migration.ts

## Architecture

**Purpose:** Give an agent or reviewer a defensible "migrate this first" order, and show the work so the weighting can be disputed rather than trusted.

**Key Components:**
1. `rankMigrationCandidates(index, graph)` (`migration.ts:40`) — per-class factor collection, weighted sum, reasons, ascending sort.

Inputs: `codebase-index` (classes, files, categories), `dynamic-refs` (selector / class / KVC symbols), `import-graph` (reverse edges). Output consumed by `agent-surface` (`migration_candidates`, report).

## Spec Coverage

| Category | Spec IDs | Implemented | Deferred | Gaps |
|----------|----------|-------------|----------|------|
| Factors | MIG-001 to MIG-004 | 4 | 0 | 0 |
| Scoring & order | MIG-010 to MIG-012 | 3 | 0 | 0 |
| Reasons | MIG-020 to MIG-023 | 4 | 0 | 0 |

**Summary:** 11 of 11 specs observed working as written. The quirks below are captured as Open Questions, not as failing specs.

## Key Findings

Probe: class `T` with `T.h` declaring `go`, `T.m` containing an empty class extension and defining `go`, and `U.m` calling `performSelector:@selector(go)`. Result: difficulty 18.1, with three inflations:

1. **Runtime references double-counted** — 1 `@selector(go)` reported as `dynamicReferences: 2`, because `go` appears in `cls.methods` once per declaration site (root cause in `codebase-index`, Key Finding 2; loop at `migration.ts:70-72`).
2. **Class extensions scored as categories** — an empty `@interface T ()` adds +4 and the reason "Swift extensions cannot add stored properties" (`migration.ts:65,107`). Class extensions are routine in modern Objective-C, so nearly every class pays this.
3. **Own implementation counted as a dependent** — `T.m` imports `T.h`, so `dependents: 2` instead of 1 (`migration.ts:64`). `dead-code` excludes the implementation file (`deadcode.ts:87`); this segment does not. Every class with a separate `.m` pays +2.
4. **Category methods are not checked for runtime references** — only `cls.methods`, not `effectiveMethods`, is matched against dynamic selectors (`migration.ts:70`).
5. **Variable-name symbols** from `performSelector:` / `respondsToSelector:` enter the selector set (`migration.ts:44-47`; see `dynamic-refs`).

Relative order mostly survives findings 2 and 3 because they apply to almost every class. Finding 1 distorts order: it doubles the heaviest weight (×5) for header-declared methods only.

## Work Required

### Must Fix
1. Stop double-counting runtime references (dedupe methods by scope+selector here, or fix at the `codebase-index` merge).

### Should Fix
2. Exclude a class's own implementation file from `dependents`.
3. Decide whether class extensions should count toward `categories`.

### Nice to Have
4. Include category methods in the runtime-reference check.
5. Add `@spec` annotations to code and tests.
