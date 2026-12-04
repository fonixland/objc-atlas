---
parent: high-level-design
prefix: IDX
---

# Codebase Index

## Context and Design Philosophy

The index is the shared model every tool reads. It exists because the structure an agent needs in an Objective-C codebase is scattered across files: `@interface` and `@implementation` live apart, categories add methods to classes defined elsewhere, and imports are resolved by a preprocessor the agent cannot run.

The guiding trade-off, stated in the README "Design notes": **index anything rather than be exactly right about everything.** The parser is heuristic (regex over normalized text), needs no build, no `compile_commands.json` and no libclang, and so works on codebases that no longer build on a fresh machine. The cost of that choice is accepted and listed rather than hidden (README "Limitations").

## Pipeline

```
walk(root) ──► classify by extension ──► per source file:
                                           stat / size ceiling / read
                                           parseObjCFile(rel, src)
                                             ├─ blankCommentsAndStrings (two views)
                                             ├─ imports, #define count
                                             ├─ contexts (@interface/@implementation/@protocol)
                                             │    └─ methods, properties, ivars
                                             └─ scanDynamicRefs   (owned by dynamic-refs)
                                         merge classes / protocols
           IB + plist scans ─────────►  merge categories, flag external
                                        ──► CodebaseIndex
```

## Discovery

`buildIndex` (`indexer/build.ts:33`) resolves the root and walks it recursively.

- **Classification by extension:** `.h .m .mm .hpp .pch` → Objective-C sources; `.swift` → `swiftFiles` (path only, never parsed); `.xib .storyboard` → IB files; `.plist` → plist files.
- **Exclusions:** directory names `.git node_modules Pods Carthage build DerivedData .build vendor ThirdParty third_party` plus caller-supplied names. `.xcodeproj` and `.xcworkspace` bundles are never descended into.
- **Ceilings:** files over 2,000,000 bytes are recorded in `skipped` (they are "almost always generated"); the walk stops once `maxFiles` sources (default 20,000) have been collected.

## Lexical Normalization

Every scanner is regex-based and line-oriented, so it must not see commented-out declarations or selector-shaped text inside strings. `blankCommentsAndStrings` (`parse/strip.ts:20`) replaces those spans with spaces instead of deleting them. Length and newlines are preserved, so a character offset in the blanked text is the same offset in the source, and `lineIndex` (a binary search over line starts) yields correct 1-based line numbers without a source map.

Two views are produced from the same source:

- **Code view** (`blankStrings: true`, the default) — comments and string contents blanked, quote characters kept so `@"…"` still reads as a literal.
- **String view** (`blankStrings: false`) — comments blanked, string contents kept. Imports are read from this view because the filename lives inside quotes.

## Declaration Extraction

`parseObjCFile` (`parse/objc.ts:40`) finds context openers with `CONTEXT_RE` and pairs each with the first `@end` after it, which is exact because Objective-C contexts do not nest. Context kinds:

| Opener | Kind |
|---|---|
| `@interface Foo : Bar <P>` | interface |
| `@interface Foo (Name)` | category |
| `@interface Foo ()` | extension (category with empty name) |
| `@implementation Foo` | implementation |
| `@implementation Foo (Name)` | category-impl |
| `@protocol Foo <P>` | protocol (`@protocol Foo;` / `Foo, Bar;` are forward declarations and skipped) |

Within each context body:

- **Methods** — a line starting with `-` or `+`, a parenthesised return type, then the signature up to `;` or `{`. `parseSelector` rebuilds the selector by tracking `() [] {} <>` depth, so block and generic types never leak selector parts.
- **Properties** — `@property (attrs) type name;` with the trailing identifier as name, remaining text as type (default `id`).
- **Ivars** — only from a `{ … }` block attached directly to the opener; a `;` or `@` before the first brace means there is no ivar block.
- **Per-file record** — `#import`/`#include` targets split into quoted (local) and angled (system), with line; count of `#define` directives as a macro-density signal; line count.
- **ObjC++** — any part of a class in a `.mm` file marks the class `isObjCpp`.

## Assembly

- **Classes** merge by name across files (`mergeClass`): first non-empty superclass, interface location and implementation location win; protocols and ivars are unioned; methods and properties are concatenated.
- **Categories** — a category's header declaration and `.m` implementation produce two records; `mergeCategories` collapses them by `onClass::name`, unions methods by `scope:selector`, and prefers the header location because "that is where a reader wants to land".
- **External categories** — a category whose class has no `@interface` in the index is flagged `onExternalClass` (e.g. `NSString+Foo`). Categories on indexed classes are added by label to the owner's `categories` list.
- **Protocols** merge by name, unioning conformances and concatenating methods.
- **`effectiveMethods`** returns a class's own methods plus every method from categories on it, each tagged `via` the category name or `(class extension)`.

## Supplementary Scans

These produce fields consumed by `dead-code`, but they are part of index construction:

- **`ibClasses`** — every `customClass="…"` in `.xib`/`.storyboard` files.
- **`plistClasses`** — `<string>` values in any `.plist` that start uppercase and contain no `.` (to exclude bundle identifiers and versions).
- **`hasUmbrellaHeaders`** — true when any source is a `.pch` or matches `*-Prefix.h`.

## Decisions & Alternatives

| Decision | Chosen | Alternatives Considered | Rationale |
|----------|--------|------------------------|-----------|
| Parser technology | Regex heuristics over normalized text | libclang; `compile_commands.json`; full build | Target codebases often don't build cleanly; indexing anything beats being exact (README "Design notes"). |
| Comment/string handling | Blank to spaces, preserve length | Strip spans; keep a source map | Offsets stay identical so line numbers are exact without a map; commented-out declarations never enter the index. |
| Selector reconstruction | Depth-tracking walk | `split(":")` | Block and generic parameter types contain parentheses and colons. |
| Context pairing | First `@end` after opener | Brace/scope tracking | Objective-C contexts do not nest, so the simple pairing is exact. |
| Category halves | Merge into one record, header location preferred | Report both | Callers should see a category once, landing on its declaration. |
| Swift handling | Count files, do not parse | Parse Swift | [inferred] Scope control; consumers downgrade confidence instead (see `dead-code`). |
| Default excludes | Dependency/build dirs by name | Respect `.gitignore`; project file membership | [inferred] Vendor and generated code would swamp the model; name matching needs no project parsing. |
| Size ceiling | 2 MB, recorded in `skipped` | No ceiling | Large files are almost always generated (`indexer/build.ts:24`). |
| Plist class heuristic | Uppercase start, no dot | Key-specific extraction (`NSPrincipalClass`, …) | [inferred] Over-inclusion only suppresses dead-code results, which is the safe direction. |

## Open Questions & Future Decisions

### Resolved
*(none yet)*

### Deferred
1. **Duplicate method entries.** A method declared in a header and defined in the `.m` appears twice in `methods` and `effectiveMethods` (verified). Is that intended (two sites) or should merging dedupe by `scope:selector` as categories already do? Downstream counts are inflated either way.
2. **Lightweight generics.** `@interface Box<ObjectType> : NSObject <NSCopying>` loses the superclass and records `ObjectType` as a protocol (verified). Spec IDX-024 is an open gap.
3. **`hasUmbrellaHeaders` naming.** It detects prefix headers only. Broaden detection or rename?
4. **Silent drops.** `stat` failures are not recorded in `skipped`; reaching `maxFiles` is not recorded anywhere. Should the index carry a truncation marker?
5. **Hidden directories.** Walked unless excluded by exact name; the dot-prefix branch in `walk` is redundant. Intentional?
6. **Preprocessor blindness** (README Limitations): macro-generated declarations are invisible and `#if` branches are all indexed. Accepted cost or future work?
7. **Ivar coverage** (README Limitations): `@implementation`-scoped ivar blocks are only read when attached directly to the opener.

## References

- README.md "Design notes", "Limitations"
- docs/intent/dynamic-refs/dynamic-refs-design.md (the dynamic scan runs inside `parseObjCFile`)
- docs/intent/dead-code/dead-code-design.md (consumer of `ibClasses`, `plistClasses`, `hasUmbrellaHeaders`)
