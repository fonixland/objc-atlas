---
parent: high-level-design
prefix: MIG
---

# Migration Ranking

## Context and Design Philosophy

Migration ranking answers "which class should be moved to Swift first?" The score is a heuristic, and it is **deliberately transparent**: every score ships with the factors that produced it, so a reviewer can disagree with the weighting instead of having to trust it (`migration.ts:21-27`, README "Design notes").

The weights encode what actually costs time in a migration, which is rarely the size of the class:

- **Dependents dominate.** A leaf class is a contained change. A class that fifty files import means fifty files gain a bridging-header dependency.
- **Categories are worse than their size suggests.** Swift extensions cannot add stored properties, and category methods on a migrated class must move or stay behind in a shim.
- **Dynamic references are the real hazard.** They compile after migration and fail at runtime unless annotated `@objc`.
- **Objective-C++ is close to a stopper.** Swift cannot import C++ types through a bridging header, so a `.mm` class needs a C wrapper first.

## Factors

For each class in the index:

| Factor | Source |
|---|---|
| `implementationLines` | line count of the file holding `@implementation` (0 if none) |
| `dependents` | number of files importing the class's interface header (`import-graph` reverse edges) |
| `categories` | categories in the index whose `onClass` is this class (includes class extensions) |
| `ivars` | ivar count |
| `isObjCpp` | any part of the class lives in a `.mm` file |
| `macroDensity` | `#define` count in the implementation file |
| `dynamicReferences` | 3 if the class name is an `NSClassFromString` target, +1 per class method whose selector appears in any non-class, non-KVC dynamic ref, +1 per property whose name appears as a KVC key |
| `protocolsAdopted` | protocols on the main `@interface` |

## Score

```
difficulty = implementationLines / 100
           + dependents         × 2
           + categories         × 4
           + ivars              × 0.5
           + (isObjCpp ? 25 : 0)
           + macroDensity       × 1.5
           + dynamicReferences  × 5
           + protocolsAdopted   × 1
```

Rounded to one decimal place. Unitless, and only meaningful relative to other classes in the same codebase. Results are sorted easiest first; `agent-surface` reverses the list for `hardestFirst`.

## Reasons

Human-readable reasons are attached in this order when the condition holds:

| Condition | Reason |
|---|---|
| ObjC++ | needs a C or Obj-C wrapper first |
| `dynamicReferences > 0` | N runtime reference(s); fail at runtime without `@objc` |
| `categories > 0` | N categor(y/ies); Swift extensions cannot add stored properties |
| `dependents > 10` | wide blast radius |
| `dependents == 0` and a header exists | likely a leaf, good first candidate |
| `macroDensity > 5` | macros do not survive migration |
| `ivars > 10` | check for direct ivar access |
| none of the above | "No structural blockers detected." |

## Decisions & Alternatives

| Decision | Chosen | Alternatives Considered | Rationale |
|----------|--------|------------------------|-----------|
| Score form | Fixed linear weights + exposed factors | Opaque model; size-only | Transparency lets reviewers dispute the weighting (`migration.ts:24-27`). |
| Heaviest weights | ObjC++ (25), dynamic refs (×5), categories (×4), dependents (×2) | Lines of code dominant | What costs time is coupling and runtime hazards, not size (README). |
| `NSClassFromString` weight | Fixed 3 refs | Count call sites | [inferred] Class-by-name use is one hazard regardless of how many call sites. |
| Output order | Easiest first | Hardest first | [inferred] The primary use is picking a first candidate; reverse is offered at the surface. |
| Absolute meaning | None (relative only) | Calibrated hours/effort | Stated explicitly in the tool payload. |

## Open Questions & Future Decisions

### Resolved
*(none yet)*

### Deferred
1. **Runtime reference double-counting** (verified): a method declared in the header and defined in the `.m` is counted once per site. Fix here or at the index merge (see `codebase-index` Open Question 1).
2. **Class extensions as categories** (verified): an empty `@interface Foo ()` adds +4 and a stored-property warning. Class extensions can add stored properties, so the warning doesn't apply to them. Should they be excluded or weighted differently?
3. **Own implementation as dependent** (verified): `dependents` includes the class's own `.m`, unlike `dead-code`. Was this intended?
4. **Category methods** are not checked for runtime references. Intended?
5. **Variable-name symbols** from `performSelector:` / `respondsToSelector:` are treated as selectors (see `dynamic-refs`).
6. **Weights unvalidated.** The weights have no calibration source beyond the stated rationale. Should they be validated against a real migration (e.g. AFNetworking)?

## References

- README.md "Design notes" (migration ranking)
- docs/intent/codebase-index/codebase-index-design.md, docs/intent/dynamic-refs/dynamic-refs-design.md, docs/intent/import-graph/import-graph-design.md (inputs)
