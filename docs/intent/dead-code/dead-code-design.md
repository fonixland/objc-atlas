---
parent: high-level-design
prefix: DEAD
---

# Dead-Code Candidates

## Context and Design Philosophy

The analysis is **scoped to classes, and it is evidence, not a verdict.** Method-level dead-code detection in Objective-C is unsound without a full call graph: target/action, the responder chain, KVO, NSInvocation and protocol conformance all reach methods with no syntactic reference. A method-level report would be mostly false positives, and it would invite exactly the wrong deletion (`deadcode.ts:12-20`, README "Design notes").

Every suppression rule exists because it caught a real false positive. The asymmetry is deliberate. A missed dead class costs a little cruft; a wrongly reported live class can cost a production crash. So when in doubt, the analysis suppresses the class or lowers its confidence instead of reporting it with certainty.

## Algorithm

For each class in the index, in order:

1. **Suppress** when the class:
   - is an `NSClassFromString` target (`dynamic-refs`);
   - is named in a XIB/storyboard `customClass` or an Info.plist string (`codebase-index` supplementary scans);
   - is the superclass of any indexed class;
   - has `XCTestCase`, `XCTest` or `SenTestCase` anywhere in its indexed superclass chain (test runners discover these through the runtime);
   - has no `@interface` location;
   - has its `@interface` in a file that does not end in `.h`. That makes it file-private: its users are in the same file, and the import graph cannot see intra-file use.
2. **Import test.** Take the files that import the class's header (`import-graph` reverse edges) and remove the class's own implementation file. If any remain, the class is in use.
3. **Report** what's left, with confidence `likely`, downgraded to `possible` when:
   - a category (including a class extension) is declared on the class;
   - the index contains Swift files, since Swift references through a bridging header are not indexed;
   - the candidate's header has unresolved imports, or the index's umbrella-header flag is set.
4. Every result carries the caveats that applied, plus a final caveat telling the reader to verify against XIBs, storyboards, string-based instantiation and dynamic loading before deleting.
5. Results are sorted by class name.

## Decisions & Alternatives

| Decision | Chosen | Alternatives Considered | Rationale |
|----------|--------|------------------------|-----------|
| Granularity | Class only | Method-level | Method-level is unsound in Objective-C (target/action, responder chain, KVO, NSInvocation, protocols). |
| Output framing | Candidates with confidence + caveats | Binary dead/alive | Evidence, not a verdict; the reader verifies before deleting. |
| IB / plist / `NSClassFromString` | Suppress entirely | Downgrade confidence | These are instantiated by name and have no source reference; each produced real false positives. |
| Superclasses | Suppress | Require direct import | A subclass reference keeps the superclass alive. |
| XCTest descendants | Suppress via superclass-chain walk | Name heuristics (`*Tests`) | The runner discovers them through the runtime; walking the chain catches indirect subclasses. |
| File-private classes | Exclude from analysis | Report | The import graph cannot see intra-file use. |
| Swift present | Downgrade, don't hide | Suppress all | "Mixed Swift downgrades dead-code confidence rather than hiding results" (test name). |
| Own implementation file | Not counted as a user | Count it | A class's `.m` importing its own header says nothing about outside use. |

## Open Questions & Future Decisions

### Resolved
*(none yet)*

### Deferred
1. **Class extensions** count as categories for the downgrade. A private class extension is not evidence of outside use. Should they be excluded?
2. **Unresolved-import downgrade.** The check looks at the candidate header's *own* unresolved imports, while the caveat describes the header being imported transitively. What was the intended check?
3. **Angle-bracket in-tree imports** produce no graph edge (see `import-graph`), so classes used only that way look "likely" dead.
4. **Header granularity.** One external import keeps every class in a header alive. Is that an acceptable approximation?
5. **Implementation-only classes** (no `@interface` anywhere) are never reported. Is that intended?
6. **Test-only use.** Imports from test files count as use, so a class referenced only by its tests is never reported. Intended?

## References

- README.md "Design notes" (dead-code suppression list)
- docs/intent/codebase-index/codebase-index-design.md (IB/plist scans, umbrella flag)
- docs/intent/dynamic-refs/dynamic-refs-design.md, docs/intent/import-graph/import-graph-design.md (inputs)
