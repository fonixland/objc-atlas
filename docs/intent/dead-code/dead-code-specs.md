# Dead-Code Candidates — Specs

Brownfield-mapped 2026-12-04 at `fc029a9`. `[x]` = observed working in current code.

## Scope

- [x] **DEAD-001**: The system shall report dead-code candidates at class granularity only, never for individual methods.
- [x] **DEAD-002**: When reporting dead-code candidates, the system shall order them by class name.

## Suppression

- [x] **DEAD-010**: The system shall not report as a dead-code candidate any class named in an `NSClassFromString(@"…")` reference.
- [x] **DEAD-011**: The system shall not report as a dead-code candidate any class named as a `customClass` in a `.xib` or `.storyboard` file, or collected from a `.plist` string value (see IDX-050, IDX-051).
- [x] **DEAD-012**: The system shall not report as a dead-code candidate any class that is the superclass of another indexed class.
- [x] **DEAD-013**: The system shall not report as a dead-code candidate any class whose indexed superclass chain reaches `XCTestCase`, `XCTest` or `SenTestCase`.
- [x] **DEAD-014**: The system shall not report as a dead-code candidate any class that has no `@interface` location, or whose `@interface` is in a file not ending in `.h`.
- [x] **DEAD-015**: When any file other than the class's own implementation file imports the class's interface header, the system shall not report the class as a dead-code candidate.
- [x] **DEAD-016**: If a class's superclass chain contains a cycle, then the system shall stop walking the chain rather than loop.

## Confidence and Caveats

- [x] **DEAD-020**: The system shall assign each dead-code candidate a confidence of `likely` unless a downgrade condition applies, in which case it shall assign `possible`.
- [x] **DEAD-021**: When a category or class extension is declared on a candidate class, the system shall downgrade its confidence and add a caveat that a category usually implies a live use.
- [x] **DEAD-022**: While the index contains Swift files, the system shall downgrade every dead-code candidate's confidence and add a caveat that Swift references through a bridging header are not indexed.
- [x] **DEAD-023**: When the candidate's header has unresolved imports or the index's umbrella-header flag is set, the system shall downgrade its confidence and add a caveat that the header may be imported transitively.
- [x] **DEAD-024**: The system shall add to every dead-code candidate a caveat to verify against XIBs, storyboards, string-based instantiation and dynamic loading before deleting.
