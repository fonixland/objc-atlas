# Arrow: dynamic-refs

Finds references that resolve at runtime rather than compile time — `@selector`, `performSelector:`, `NSSelectorFromString`, `NSClassFromString`, KVC/KVO keys and target/action wiring.

## Status

**MAPPED** — mapped 2026-12-04 from git SHA `fc029a9` by brownfield sweep; not yet audited. Core scanning works and is tested; coverage gaps are deliberate-looking but unconfirmed.

## References

### HLD
- docs/high-level-design.md (skeleton; segment list)

### LLD
- docs/intent/dynamic-refs/dynamic-refs-design.md

### EARS
- docs/intent/dynamic-refs/dynamic-refs-specs.md (12 specs)

### Tests
- test/objc.test.ts:104-121 — "dynamic references are found, and selector text inside a string is not a reference"

### Code
- src/parse/dynamic.ts
- src/types.ts:80-99 (`DynamicRefKind`, `DynamicRef` — model owned by `codebase-index`)
- Called from src/parse/objc.ts:151

## Architecture

**Purpose:** Produce a per-file list of runtime-resolved references so consumers can warn before a rename or migration, rank migration hazard, and suppress false dead-code results.

**Key Components:**
1. `scanDynamicRefs(relPath, src)` (`parse/dynamic.ts:29`) — builds a code view and a string view of the source and runs six regex families over them.
2. Consumers (outside this segment): `migration-ranking` (selectors, `NSClassFromString`, KVC keys), `dead-code` (`NSClassFromString` only), `agent-surface` (`find_dynamic_dispatch`, overview and report counts).

## Spec Coverage

| Category | Spec IDs | Implemented | Deferred | Gaps |
|----------|----------|-------------|----------|------|
| Code-view references | DYN-001 to DYN-004 | 4 | 0 | 0 |
| String-view references | DYN-010 to DYN-012 | 3 | 0 | 0 |
| Accuracy & shape | DYN-020 to DYN-024 | 5 | 0 | 0 |

**Summary:** 12 of 12 specs observed working.

## Key Findings

1. **Two-view scan is the core invariant** — code-shaped refs match against the string-blanked view; string-contents refs against the string-preserving view (`parse/dynamic.ts:30-31`). Getting this backwards suppresses correct dead-code results downstream (README "Design notes").
2. **Target/action is double-recorded by design** — a selector in `addTarget:…action:@selector(x)` is recorded both as `selector-literal` and `target-action` (`parse/dynamic.ts:50-54`). Consumers that count refs see it twice.
3. **Variable `performSelector:` records the variable name** as `symbol` (`parse/dynamic.ts:59-64`; probe: `[o performSelector:sel …]` → `symbol: "sel"`). `migration-ranking` puts these symbols in its selector set (`analysis/migration.ts:44-47`), so a method named like a local variable could be miscounted.
4. **Coverage gaps (probe-verified):**
   - `performSelectorOnMainThread:sel …` with a variable → nothing recorded (a literal would still be caught as `selector-literal`).
   - `NSSelectorFromString(name)` with a variable → nothing recorded.
   - The other dispatch routes in the module doc comment (NSInvocation, responder chain) are not scanned.
5. **KVC is over-inclusive:**
   - `[dict setObject:v forKey:@"userName"]` → `kvc: userName`, because the regex matches any `forKey:@"…"`, including NSDictionary keys.
   - `addObserver:…forKeyPath:@"frame"` (KVO) → `kvc: frame`. That one is correct.

## Work Required

### Must Fix
*(none)*

### Should Fix
1. Decide whether variable-argument `performSelector:` / `respondsToSelector:` symbols should be excluded from consumers' selector sets (affects `migration-ranking`).

### Nice to Have
2. Cover `performSelectorOnMainThread:` / `performSelectorInBackground:` / `performSelector:withObject:afterDelay:` variable forms and `NSSelectorFromString(var)` call sites.
3. Distinguish NSDictionary `forKey:` from KVC, or document the over-inclusion.
4. Add `@spec` annotations to code and tests.
