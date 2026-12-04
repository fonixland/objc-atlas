# Arrow: codebase-index

Walks an Objective-C project and builds the in-memory structural model (`CodebaseIndex`) that every other segment reads.

## Status

**MAPPED** — mapped 2026-12-04 from git SHA `fc029a9` by brownfield sweep; not yet audited. Specs describe observed behavior; one known parser gap (lightweight generics) and one merge quirk (duplicate methods) are open.

## References

### HLD
- docs/high-level-design.md (skeleton; segment list)

### LLD
- docs/intent/codebase-index/codebase-index-design.md

### EARS
- docs/intent/codebase-index/codebase-index-specs.md (29 specs)

### Tests
- test/build.test.ts — category merge, external categories, excludes, IB/plist collection (dead-code assertions in the same file belong to `dead-code`)
- test/objc.test.ts — declarations, imports, comment handling, line numbers (the dynamic-ref case belongs to `dynamic-refs`)
- test/strip.test.ts
- test/selector.test.ts

### Code
- src/indexer/build.ts
- src/parse/objc.ts
- src/parse/strip.ts
- src/parse/selector.ts
- src/types.ts

## Architecture

**Purpose:** Turn a directory of `.h`/`.m`/`.mm` files into one merged model of classes, categories, protocols, imports and per-file stats, without a compiler, preprocessor or build.

**Key Components:**
1. `buildIndex` (`indexer/build.ts:33`) — walk, classify, read, parse, merge.
2. `blankCommentsAndStrings` / `lineIndex` (`parse/strip.ts`) — length-preserving normalization so offsets map to source lines.
3. `parseObjCFile` (`parse/objc.ts:40`) — regex context scanner producing a `ParsedFile`.
4. `parseSelector` / `parseProtocolList` (`parse/selector.ts`) — depth-aware selector reconstruction.
5. Merge helpers (`indexer/build.ts:202-260`) — `mergeClass`, `mergeCategories`, `mergeProtocol`, external-category flagging.
6. `effectiveMethods` (`indexer/build.ts:263`) — class methods plus category methods tagged `via`.
7. IB / plist scanners (`indexer/build.ts:162-200`) — produce `ibClasses` and `plistClasses` for consumers.

## Spec Coverage

| Category | Spec IDs | Implemented | Deferred | Gaps |
|----------|----------|-------------|----------|------|
| Discovery | IDX-001 to IDX-006 | 6 | 0 | 0 |
| Lexical normalization | IDX-010 to IDX-012 | 3 | 0 | 0 |
| Declaration extraction | IDX-020 to IDX-031 | 11 | 0 | 1 |
| Assembly | IDX-040 to IDX-044 | 5 | 0 | 0 |
| Supplementary scans | IDX-050 to IDX-052 | 3 | 0 | 0 |

**Summary:** 28 of 29 active specs observed working; 1 gap (IDX-024).

## Key Findings

1. **Lightweight generics break the class opener** — `@interface Box<ObjectType> : NSObject <NSCopying>` yields `protocols: ["ObjectType"]`, no superclass, and drops `NSCopying` (`parse/objc.ts:30-31`; verified by probe against `dist/` at `fc029a9`). Untested.
2. **Declared and implemented methods are both kept** — `mergeClass` and the per-file interface/implementation cases concatenate method lists (`parse/objc.ts:94,102`, `indexer/build.ts:214`), so `effectiveMethods` returns `go` twice for a method declared in `T.h` and defined in `T.m` (verified by probe). Inflates `class_detail` method lists, "largest classes" counts and migration dynamic-reference counts. [inferred: unintended]
3. **`hasUmbrellaHeaders` detects only prefix headers** — true only for `.pch` or `*-Prefix.h` (`indexer/build.ts:55-57`); framework umbrella headers are not detected despite the name.
4. **Hidden directories are walked** unless excluded by name (`indexer/build.ts:132-135`; the dot-prefix branch is redundant with the following check).
5. **Silent losses** — a `stat` failure drops a file without recording it (`indexer/build.ts:64-68`), and reaching `maxFiles` leaves no marker in the index.

## Work Required

### Must Fix
1. Decide intended method-merge semantics (dedupe by scope+selector, or keep both sites deliberately) — affects IDX-040, IDX-043 and downstream consumers.

### Should Fix
2. Handle lightweight generic parameters in the class opener (IDX-024).
3. Record stat failures and file-cap truncation in the index.

### Nice to Have
4. Rename or broaden `hasUmbrellaHeaders` to match what it detects.
5. Add `@spec` annotations to code and tests.
