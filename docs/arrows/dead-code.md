# Arrow: dead-code

Reports classes nothing in the indexed tree appears to reference, after suppressing every known kind of runtime-only reference, with confidence and caveats on each result.

## Status

**MAPPED** — mapped 2026-12-04 from git SHA `fc029a9` by brownfield sweep; not yet audited. Every suppression rule has a test; confidence-downgrade rules have quirks.

## References

### HLD
- docs/high-level-design.md (skeleton; segment list)

### LLD
- docs/intent/dead-code/dead-code-design.md

### EARS
- docs/intent/dead-code/dead-code-specs.md (14 specs)

### Tests
- test/analysis.test.ts:129-165 — nib suppression, `NSClassFromString` and superclass suppression, Swift downgrade
- test/build.test.ts:78-136, 151-175 — XCTestCase subclasses, file-private classes, storyboard classes, Info.plist classes

### Code
- src/analysis/deadcode.ts

## Architecture

**Purpose:** Give evidence (not a verdict) about which classes may be deletable, without ever recommending the deletion of a class the runtime reaches by name.

**Key Components:**
1. `findDeadClassCandidates(index, graph)` (`deadcode.ts:54`) — suppression filters, then the import-graph test, then confidence and caveats.
2. `isRuntimeDiscovered` (`deadcode.ts:40`) — walks the superclass chain looking for XCTest roots, with cycle protection.

Inputs: `codebase-index` (classes, categories, `ibClasses`, `plistClasses`, `swiftFiles`, `hasUmbrellaHeaders`), `dynamic-refs` (`NSClassFromString` symbols only), `import-graph` (reverse edges, unresolved imports). Output consumed by `agent-surface` (`dead_code_candidates`, report).

## Spec Coverage

| Category | Spec IDs | Implemented | Deferred | Gaps |
|----------|----------|-------------|----------|------|
| Scope | DEAD-001 to DEAD-002 | 2 | 0 | 0 |
| Suppression | DEAD-010 to DEAD-016 | 7 | 0 | 0 |
| Confidence & caveats | DEAD-020 to DEAD-024 | 5 | 0 | 0 |

**Summary:** 14 of 14 specs observed working.

## Key Findings

1. **Every suppression rule has a test that matches its stated rationale** (`deadcode.ts:21-36`, README). On AFNetworking the unfiltered analysis reports 32 candidates and the filtered one reports none (README "Design notes"; not re-run during mapping).
2. **Class extensions trigger the category downgrade.** A class with only an `@interface Foo ()` in its `.m` is marked "possible", with the caveat "A category is declared on this class, which usually implies a live use" (`deadcode.ts:69,93-96`). A private class extension says nothing about outside use. Root cause shared with `migration-ranking` Key Finding 2.
3. **The unresolved-import downgrade checks the wrong file.** It tests whether the *candidate's own header* has unresolved imports (`deadcode.ts:101`), not whether some other file has an unresolved import that might be this header. The caveat text talks about the header being "imported transitively". [inferred: mismatch between intent and check]
4. **Angle-bracket in-tree imports cause false positives.** `import-graph` drops `#import <Lib/Foo.h>` edges silently (see `import-graph` Key Finding 3), so a class used only through such imports is reported "likely" dead. This follows from verified `import-graph` behaviour; it was not probed end-to-end here.
5. **The import test works per header, not per class.** Any external import of a header keeps every class declared in it alive, and test files count as users.
6. **Implementation-only classes are skipped.** A class with no `@interface` location is never reported (`deadcode.ts:79-80`).

## Work Required

### Must Fix
*(none)*

### Should Fix
1. Exclude class extensions from the category downgrade.
2. Align the unresolved-import downgrade with its caveat: downgrade when any file's unresolved import could resolve to this header.

### Nice to Have
3. Add an end-to-end test for angle-bracket in-tree imports once `import-graph` decides their treatment.
4. Add `@spec` annotations to code and tests.
