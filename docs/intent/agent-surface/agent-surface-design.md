---
parent: high-level-design
prefix: MCP
---

# Agent Surface

## Context and Design Philosophy

`objc-atlas` exists so that an agent spends its context on the task instead of on orientation. This segment is where that promise is kept or broken. Its principles:

- **Index once, then ask structural questions.** `index_codebase` builds the model one time per session, and every other tool reads it.
- **Every list result is capped and says so.** An agent asking about a 400k-line codebase "will happily accept ten thousand rows and then have no context budget left" (`index.ts:14-18`).
- **Answers, not search hits.** For example, `find_symbol` returns declaration and implementation sites "instead of grepping".
- **Usable without an MCP client.** `--report` exists "so the server can be evaluated, and demonstrated, without wiring up an MCP client first" (`report.ts:6-9`).

## Server and Session

- An MCP server named `objc-atlas` on stdio, launched by the `objc-atlas` bin (`package.json` → `dist/index.js`).
- One module-level session `{ index, graph }`. `index_codebase` replaces it. Every other read tool throws "No codebase indexed yet. Call index_codebase…" until a session exists.
- Responses are pretty-printed JSON in a single text content block.
- **Truncation envelope:** `{ total, returned, truncated, results }`. The limit is clamped to the range 1–300. Default 50 (20 for `migration_candidates`).

## Tools

| Tool | Inputs | Returns |
|---|---|---|
| `index_codebase` | `root`, `exclude?` | summary: files, total lines, classes, categories, protocols, Swift files, IB classes, dynamic refs, umbrella flag, skipped |
| `codebase_overview` | — | size (ObjC files/lines, Swift, ObjC++), symbol counts incl. categories on external classes, top-15 most-imported headers, top-15 largest classes by effective method count, dynamic refs by kind, IB class count, notes (umbrella / mixed Swift) |
| `find_symbol` | `name`, `kind` = class/category/protocol/any, `limit` | case-insensitive substring matches; categories match on `Class(Name)` |
| `class_detail` | `className`, `includeMethods` = true | superclass, protocols, ObjC++, locations, dependent-file count, properties, ivars, categories, effective methods with `via`; unknown name → `error` + up to 10 `didYouMean` |
| `list_categories` | `onExternalOnly`, `onClass?`, `limit` | categories with selectors |
| `import_graph` | `mode` = imports/importedBy/cycles/fanIn, `file?`, `limit` | edges (+ unresolved for `imports`), cycles, or fan-in; `imports`/`importedBy` without `file` → `error` |
| `find_dynamic_dispatch` | `symbol?`, `kind?`, `limit` | dynamic refs filtered by kind and case-insensitive symbol substring |
| `migration_candidates` | `limit` = 20, `hardestFirst` | ranking with a `scoring` explanation |
| `dead_code_candidates` | `limit`, `confidence` = likely/possible/any | candidates with caveats |
| `xcode_schemes` | `projectPath?` | `listSchemes` result |
| `xcode_build` | `scheme`, `projectPath?`, `destination?`, `configuration?`, `clean`, `timeoutMs?` | `runBuild` report |
| `xcode_test` | `scheme`, `projectPath?`, `destination?`, `configuration?`, `timeoutMs?` | `runTests` report |

The build tools default `projectPath` to the indexed root, so a session reads "index this, rank it, now build it" without repeating the path. With neither a path nor a session, they throw.

## Report Mode

`objc-atlas --report <path>` indexes the path, builds the graph, and prints these sections, each omitted when it would be empty:

| Section | Content |
|---|---|
| header | root, elapsed seconds |
| SIZE | ObjC files and lines; classes, categories, protocols; Swift and ObjC++ counts when non-zero |
| CATEGORIES ON FRAMEWORK CLASSES | up to 8, then "… and N more" |
| MOST-IMPORTED HEADERS | top 8 by fan-in |
| IMPORT CYCLES | up to 5 |
| RUNTIME-RESOLVED REFERENCES | counts by kind, descending, with a warning line |
| EASIEST SWIFT MIGRATION CANDIDATES / HARDEST | 6 easiest and 3 hardest, each with its first reason |
| POSSIBLY UNREFERENCED CLASSES | up to 8, then "… and N more", with an evidence-only warning |
| LARGEST CLASSES BY METHOD COUNT | top 5 |

`--report` with no path prints usage and exits 2. Any uncaught error prints its stack and exits 1.

## Decisions & Alternatives

| Decision | Chosen | Alternatives Considered | Rationale |
|----------|--------|------------------------|-----------|
| Transport | MCP over stdio | HTTP server; library-only | [inferred] Standard local MCP client integration (`claude mcp add`). |
| State | Single in-memory session | Persisted index; multi-project map | [inferred] One project per session is the documented workflow ("call once per project"). |
| Result size | Capped, truncation reported | Unbounded; pagination | Protects agent context budget (`index.ts:14-18`). |
| Build path default | Indexed root | Always required | Lets a session chain index → rank → build without repeating paths. |
| Human mode | `--report` plain text | Separate CLI package | Evaluate and demo without an MCP client. |
| `extraArgs` exposure | Not exposed | Pass-through | [inferred] Possibly to limit flag injection from agents; unconfirmed. |

## Open Questions & Future Decisions

### Resolved
*(none yet)*

### Deferred
1. **Error convention.** Some failures throw (tool error), others return `{ error }` as a normal result. Which should agents rely on?
2. **Version duplication** between `index.ts` and `package.json`.
3. **Unexposed parameters**: `extraArgs`, `maxFiles`, clean-before-test. Deliberate?
4. **Report overlap** of the easiest and hardest lists in small codebases.
5. **Test coverage.** There are no handler tests, and the smoke test checks only two headings.
6. **Inflated method counts** shown by overview, `class_detail` and the report (root cause in `codebase-index`).

## References

- README.md "Install", "Tools"
- .github/workflows/ci.yml (smoke job)
- All other segment design docs (this segment composes them)
