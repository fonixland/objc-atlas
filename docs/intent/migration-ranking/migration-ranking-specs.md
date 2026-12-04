# Migration Ranking — Specs

Brownfield-mapped 2026-12-04 at `fc029a9`. `[x]` = observed working in current code. Known scoring inflations are tracked as Open Questions in the design doc rather than as specs.

## Factors

- [x] **MIG-001**: When ranking migration candidates, the system shall produce one candidate per indexed class.
- [x] **MIG-002**: When ranking migration candidates, the system shall report for each class its implementation-file line count, the number of files importing its interface header, its category count, its ivar count, whether it is Objective-C++, the `#define` count of its implementation file, its runtime-reference count, and its adopted-protocol count.
- [x] **MIG-003**: When computing a class's runtime-reference count, the system shall add 3 if the class name is an `NSClassFromString` target, 1 for each of the class's methods whose selector appears in a non-class, non-KVC dynamic reference, and 1 for each of its properties whose name appears as a KVC key.
- [x] **MIG-004**: If a class has no implementation file or no interface header, then the system shall treat the line count, `#define` count or dependent count derived from the missing file as 0.

## Scoring and Order

- [x] **MIG-010**: When ranking migration candidates, the system shall score each class as implementation lines / 100 + dependents × 2 + categories × 4 + ivars × 0.5 + 25 if Objective-C++ + `#define` count × 1.5 + runtime references × 5 + adopted protocols, rounded to one decimal place.
- [x] **MIG-011**: When ranking migration candidates, the system shall order candidates from lowest to highest difficulty score.
- [x] **MIG-012**: The system shall describe migration difficulty scores as unitless and meaningful only relative to other classes in the same codebase.

## Reasons

- [x] **MIG-020**: When a class is Objective-C++, has runtime references, has categories, or has more than 10 dependents, more than 5 `#define` directives or more than 10 ivars, the system shall attach a reason naming each of those conditions to its candidate.
- [x] **MIG-021**: When a class has an interface header that no indexed file imports, the system shall attach a reason identifying it as a likely leaf and good first candidate.
- [x] **MIG-022**: If no reason condition applies to a class, then the system shall attach the reason "No structural blockers detected."
- [x] **MIG-023**: The system shall attach at least one reason to every migration candidate.
