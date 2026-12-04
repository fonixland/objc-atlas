---
parent: high-level-design
prefix: DYN
---

# Dynamic References

## Context and Design Philosophy

Objective-C dispatches through strings more than most languages: target/action, KVC, KVO, NSInvocation and the responder chain. A rename or Swift migration that follows only compile-time references breaks these silently, at runtime. Dead-code analysis that ignores them "is worse than useless — it will confidently recommend deleting a method that a XIB or a `performSelector:` call reaches" (`parse/dynamic.ts:4-12`).

This segment's job is to surface those call sites as evidence. It does not resolve them: a selector held in a variable cannot be known statically, but the call site is still somewhere a rename can break, so it is recorded.

## Two Views of One Source

The scan runs over two normalized views produced by `blankCommentsAndStrings` (owned by `codebase-index`):

| View | Comments | String contents | Used for |
|---|---|---|---|
| Code view | blanked | blanked | `@selector(...)`, target/action, `performSelector:` / `respondsToSelector:` on a variable |
| String view | blanked | kept | `NSSelectorFromString(@"…")`, `NSClassFromString(@"…")`, KVC/KVO keys |

`@selector` is *code*. It is matched with strings blanked, so a log message such as `@"@selector(foo)"` never registers as a reference. A false reference here would suppress a correct dead-code result downstream. The string-based APIs carry their symbol *inside* a literal, so they need the string view. Both views blank by replacing characters rather than deleting them, so offsets in either view map to the original line.

## Reference Kinds

| Kind | Pattern | Symbol recorded |
|---|---|---|
| `selector-literal` | `@selector( sel )` | the selector |
| `target-action` | `addTarget: … action:@selector(sel)` within 200 chars | the selector (also recorded as `selector-literal`) |
| `performSelector` | `performSelector:` followed by an identifier, not `@selector` | the identifier (a variable name) |
| `respondsToSelector` | `respondsToSelector:` followed by an identifier, not `@selector` | the identifier |
| `NSSelectorFromString` | `NSSelectorFromString(@"sel")` | the string contents |
| `NSClassFromString` | `NSClassFromString(@"Cls")` | the string contents |
| `kvc` | `valueForKey:`, `valueForKeyPath:`, `forKey:`, `forKeyPath:` followed by `@"key"` | the string contents |

Every record carries `kind`, the trimmed `symbol`, and `loc` (file relative to the index root, 1-based line). Empty symbols are dropped.

## Consumers

- **migration-ranking**: treats every kind except `NSClassFromString` and `kvc` as a selector, matches those against class methods, matches `NSClassFromString` against class names, and matches `kvc` against property names.
- **dead-code**: uses `NSClassFromString` symbols only, to suppress classes reached by name.
- **agent-surface**: `find_dynamic_dispatch` filters by kind and symbol substring. The overview and report count refs by kind.

## Decisions & Alternatives

| Decision | Chosen | Alternatives Considered | Rationale |
|----------|--------|------------------------|-----------|
| Source views | Code view for code-shaped refs, string view for string-contents refs | Single raw-source scan | A single view either reports selector text in log strings (false positives that suppress dead-code results) or misses string-based APIs. |
| Variable selectors | Record call site with variable name as symbol | Skip | The call site is still a rename hazard even when the selector is unknowable. |
| Target/action | Also record as its own kind | Only `selector-literal` | Lets target/action wiring be listed on its own (`parse/dynamic.ts:50-51`). |
| Matching method | Regex over normalized text | Call-graph / AST | [inferred] Consistent with the project-wide heuristic-parser trade-off (see `codebase-index`). |
| KVC key match | Any `forKey:@"…"` / `forKeyPath:@"…"` | Receiver-aware matching | [inferred] Receiver types are unknowable without a type checker; over-inclusion errs toward "possibly dynamic". |

## Open Questions & Future Decisions

### Resolved
*(none yet)*

### Deferred
1. **Variable-name symbols in consumers.** The `performSelector` / `respondsToSelector` kinds carry a variable name, but `migration-ranking` puts them in its selector set. Should consumers exclude these kinds?
2. **Uncovered variants** (probe-verified): `performSelectorOnMainThread:` / `performSelectorInBackground:` with a variable, and `NSSelectorFromString(var)`, produce no record. Intended scope or gap?
3. **NSDictionary `forKey:`** is recorded as `kvc`. Accept the over-inclusion, or narrow it?
4. **NSInvocation and responder-chain dispatch** are named in the module rationale but not scanned. Is that out of scope?
5. **Double counting.** Target/action selectors appear under two kinds. Should count-based consumers (overview, report) be aware of this?

## References

- README.md "Design notes" (two-view scanning)
- docs/intent/codebase-index/codebase-index-design.md (normalization, `DynamicRef` model)
- docs/intent/migration-ranking/migration-ranking-design.md, docs/intent/dead-code/dead-code-design.md (consumers)
