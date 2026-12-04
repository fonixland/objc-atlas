# Agent Surface — Specs

Brownfield-mapped 2026-12-04 at `fc029a9`. `[x]` = observed working in current code (verified by code reading; no unit tests exist for this segment).

## Server and Session

- [x] **MCP-001**: When launched without `--report`, the system shall serve MCP tools named `objc-atlas` over stdio.
- [x] **MCP-002**: If any index-reading tool is called before `index_codebase` has succeeded in the session, then the system shall fail the call with a message directing the caller to call `index_codebase` first.
- [x] **MCP-003**: When `index_codebase` is called, the system shall replace any previously indexed codebase in the session.
- [x] **MCP-004**: When a tool returns a list result, the system shall cap it at the requested limit clamped to between 1 and 300 (default 50 unless the tool states otherwise) and report the total count, the returned count and whether the list was truncated.
- [x] **MCP-005**: The system shall return every tool result as JSON text.

## Index and Orientation Tools

- [x] **MCP-010**: When `index_codebase` is called with a root and optional extra excludes, the system shall build the index and import graph and return a summary of files, total lines, classes, categories, protocols, Swift files, Interface Builder classes, dynamic references, the umbrella-header flag and skipped files.
- [x] **MCP-011**: When `codebase_overview` is called, the system shall return codebase size, symbol counts including categories on external classes, the 15 most-imported headers, the 15 largest classes by effective method count, dynamic-reference counts by kind, the Interface Builder class count, and notes when umbrella headers or Swift files are present.
- [x] **MCP-012**: When `find_symbol` is called, the system shall return classes, categories and protocols (or only the requested kind) whose names contain the query case-insensitively, matching categories on the label `Class(Name)`.
- [x] **MCP-013**: When `class_detail` is called for an indexed class, the system shall return its superclass, protocols, Objective-C++ flag, interface and implementation locations, dependent-file count, properties, ivars, categories, and (unless disabled) its effective methods tagged with the category they arrived through.
- [x] **MCP-014**: If `class_detail` is called for a class not in the index, then the system shall return an error message and up to 10 indexed class names containing the query.
- [x] **MCP-015**: When `list_categories` is called, the system shall return categories with their class, external flag, location and selectors, optionally filtered to categories on external classes or on one named class.

## Analysis Tools

- [x] **MCP-020**: When `import_graph` is called in `imports` or `importedBy` mode with a file, the system shall return that file's resolved imports (with unresolved imports) or its importers.
- [x] **MCP-021**: If `import_graph` is called in `imports` or `importedBy` mode without a file, then the system shall return an error stating that the mode requires a file path.
- [x] **MCP-022**: When `find_dynamic_dispatch` is called, the system shall return dynamic references filtered by an optional kind and an optional case-insensitive symbol substring.
- [x] **MCP-023**: When `migration_candidates` is called, the system shall return the migration ranking easiest first (or hardest first when requested), capped at a default limit of 20, with a statement that scores are unitless and relative.
- [x] **MCP-024**: When `dead_code_candidates` is called, the system shall return dead-code candidates, optionally filtered to one confidence level.

## Build Tools

- [x] **MCP-030**: When `xcode_schemes`, `xcode_build` or `xcode_test` is called without a project path, the system shall use the indexed root as the project path.
- [x] **MCP-031**: If `xcode_schemes`, `xcode_build` or `xcode_test` is called with no project path and no indexed codebase, then the system shall fail the call with a message to pass a project path or call `index_codebase` first.
- [x] **MCP-032**: When `xcode_build` is called with `clean` set, the system shall run a clean instead of a build.

## Report Mode

- [x] **MCP-040**: When launched with `--report <path>`, the system shall index the path and print a plain-text report to standard output instead of starting the MCP server.
- [x] **MCP-041**: If `--report` is given without a path, then the system shall print a usage line and exit with status 2.
- [x] **MCP-042**: When printing the report, the system shall show the root, the indexing time and the size section (Objective-C files and lines; classes, categories and protocols; Swift and Objective-C++ counts when non-zero).
- [x] **MCP-043**: When printing the report, the system shall omit any section that would be empty.
- [x] **MCP-044**: When printing the report, the system shall list at most 8 categories on framework classes, 8 most-imported headers, 5 import cycles, 8 possibly unreferenced classes and 5 largest classes, indicating how many more exist where a list is cut.
- [x] **MCP-045**: When printing the report, the system shall list runtime-resolved reference counts by kind in descending order with a warning that they break silently on rename or Swift migration.
- [x] **MCP-046**: When printing the report, the system shall list the 6 easiest and 3 hardest migration candidates, each with its first reason.
- [x] **MCP-047**: If an unhandled error occurs in either mode, then the system shall print the error to standard error and exit with status 1.
