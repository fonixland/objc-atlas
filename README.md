# objc-atlas

**An MCP server that makes a large legacy Objective-C codebase legible to a coding agent.**

Point an agent at a 200,000-line Objective-C app and it is close to useless. Not
because the model is weak — because the structure it needs is not in the text it
can see. `@interface` and `@implementation` live in different files. Categories
add methods to classes defined somewhere else entirely, including framework
classes. Half the wiring is target/action and KVC, which is to say strings.
Grepping for a class name returns four thousand hits, the agent reads a hundred
of them, and its context is gone before it has understood anything.

`objc-atlas` indexes the codebase once and answers structural questions directly,
so the agent spends its context on the task instead of on orientation. It also
builds and tests the project headlessly, returning structured diagnostics rather
than the log, so the migrate-build-fix loop can actually close.

```
  objc-atlas  ~/src/LegacyApp
  indexed in 0.3s
  ------------------------------------------------------------------
  SIZE
    82 Objective-C files, 15,581 lines
    62 classes, 30 categories, 6 protocols
    4 Swift files (mixed codebase)

  CATEGORIES ON FRAMEWORK CLASSES
    UIButton (AFNetworking)      UIKit+AFNetworking/UIButton+AFNetworking.h:39
    UIImageView (AFNetworking)   UIKit+AFNetworking/UIImageView+AFNetworking.h:37
    NSStream (class extension)   AFNetworking/AFURLRequestSerialization.m:839
    ... and 8 more

  MOST-IMPORTED HEADERS
      21  Tests/Tests/AFTestCase.h
      12  AFNetworking/AFURLResponseSerialization.h
      10  AFNetworking/AFURLSessionManager.h

  RUNTIME-RESOLVED REFERENCES
     147  selector-literal
      36  kvc
      10  NSClassFromString
    these break silently on rename or Swift migration

  EASIEST SWIFT MIGRATION CANDIDATES
       1.1  AFUIButtonTests
            No indexed file imports its header — likely a leaf.
  HARDEST
     107.3  AFURLSessionManager
            12 runtime references — compile after migration, fail at runtime
            without @objc annotations.
```

*(Real output. The worked example throughout this README is
[AFNetworking](https://github.com/AFNetworking/AFNetworking), so every number
here is reproducible: `objc-atlas --report path/to/AFNetworking`.)*

## The method behind it

`objc-atlas` is the tool half of a larger approach.
**[agent-ready-ios](https://github.com/fonixland/agent-ready-ios)** is the other
half: why coding agents struggle in Objective-C codebases specifically, the four
steps that fix it, and the skills that implement them.

It explains most of the design decisions below — why dead-code detection is
scoped to classes, why the build tools return diagnostics instead of logs, why
the parser is heuristic on purpose. Read that for the reasoning; install this for
the tool.

## Install

From source:

```bash
git clone https://github.com/fonixland/objc-atlas.git
cd objc-atlas && npm install && npm run build && npm link
```

Once published to npm, `npm install -g objc-atlas` will do the same.

Then register it with your MCP client. For Claude Code:

```bash
claude mcp add objc-atlas -- objc-atlas
```

Or add it to a client config directly:

```json
{
  "mcpServers": {
    "objc-atlas": {
      "command": "objc-atlas"
    }
  }
}
```

Ask the agent to `index_codebase` with your project root once per session, then
ask it questions.

You can also run the whole analysis as a one-shot report, with no MCP client
involved — useful for a first look at a codebase you have just inherited:

```bash
objc-atlas --report ~/src/LegacyApp
```

## Tools

| Tool | What it answers |
| --- | --- |
| `index_codebase` | Build the index. Call once per project, before anything else. |
| `codebase_overview` | How big, what shape, what is hottest. Start here. |
| `find_symbol` | Where is this class / category / protocol declared and implemented? |
| `class_detail` | Everything about one class, **including methods added by categories elsewhere**. |
| `list_categories` | All categories; optionally only those on framework classes. |
| `import_graph` | What imports this, what does it import, where are the header cycles, what is most depended on. |
| `find_dynamic_dispatch` | Every `@selector`, `NSClassFromString`, KVC key and target/action. Check before renaming anything. |
| `migration_candidates` | Classes ranked by Objective-C → Swift difficulty, with the factors behind each score. |
| `dead_code_candidates` | Classes nothing appears to reference, with the caveats that matter. |
| `xcode_schemes` | Schemes, targets and configurations. Headless. |
| `xcode_build` | Build a scheme; returns structured diagnostics, not the log. |
| `xcode_test` | Run tests; results read from the `.xcresult` bundle. |

`class_detail` is the one that changes how a session goes. In Objective-C the
answer to "what does this class do" is spread across a header, an
implementation, a class extension, and any number of categories in unrelated
files. One call assembles all of it and tags each method with the category it
arrived through.

## Building and testing

The build tools exist so the loop can close. Ranking a class for migration is
only half a workflow; the other half is migrating it and finding out what broke.

```
migration_candidates  →  edit  →  xcode_build  →  read the errors  →  repeat
```

They are **headless** by design: no running Xcode, no GUI session, so they work
over SSH, on a build box, and in CI. Xcode 26 ships its own MCP server at
`Developer/usr/bin/mcpbridge`, but it connects to a *running* Xcode instance and
exits without one — it serves the interactive case well, and deliberately not
this one.

What `xcode_build` returns is a structured list of errors and warnings with file,
line and column, deduplicated across build phases and capped. What it does not
return is the log. That is not a cosmetic choice: a single compiler invocation
line in real xcodebuild output runs past four thousand characters, and a full
build is tens of thousands of lines. Handing that to an agent costs its entire
context and answers nothing.

`xcode_test` reads counts and per-test failure messages from the `.xcresult`
bundle via `xcresulttool` rather than scraping `Test Case '-[…]' failed` lines.
When the bundle can't be read — usually because the build failed before any test
ran — it falls back to the log and labels the result `source: "log"` so you know
the numbers are approximate rather than silently trusting them.

Off macOS these three tools return `{ ok: false, reason: … }` explaining that
xcodebuild needs macOS. They do not throw, and the indexing and analysis tools
are unaffected, which is why the whole suite still runs in Linux CI.

## Design notes

**It is a heuristic parser, not a compiler frontend.** No libclang, no
`compile_commands.json`, no build required. That is a deliberate trade: the
codebases where this is most useful are exactly the ones that do not build
cleanly on a fresh machine, where the Xcode project has drifted, or where you
have been handed a zip file and an afternoon. Being able to index anything
beats being exactly right about everything. The cost is real and is listed
under Limitations.

**Comments and strings are blanked, not stripped.** Every scanner replaces
comment and literal spans with spaces rather than removing them, which keeps
byte offsets identical to the original file. That is what lets the tool report
accurate line numbers without carrying a source map. It also means a
commented-out `@interface` never enters the index — there is a test for exactly
that, because the first version got it wrong.

**Dynamic references are scanned against two views of the source.**
`@selector(...)` is code, so it is matched with string literals blanked —
otherwise a log message containing the text `@selector(foo)` registers as a real
reference. `NSSelectorFromString(@"...")` and KVC keys are string *contents*, so
they are matched with literals preserved. Getting this backwards produces false
references, which then suppress correct dead-code results downstream. Also a
test.

**Dead-code detection is scoped to classes, and it is evidence rather than a
verdict.** Method-level dead-code detection on Objective-C is unsound without a
full call graph: target/action, the responder chain, KVO, NSInvocation and
protocol conformance all reach methods with no syntactic reference. A
method-level report would be mostly false positives and would invite exactly the
wrong deletion. Even at class level, every suppression rule below exists because
it produced a false positive on a real codebase:

- classes named as `customClass` in a XIB or storyboard — the nib loader
  instantiates them with no source reference at all;
- classes named in `Info.plist` (`NSPrincipalClass`,
  `WKExtensionDelegateClassName`, extension principal classes);
- `XCTestCase` subclasses, which the test runner discovers through the runtime;
- classes reached via `NSClassFromString`;
- superclasses, which their subclasses keep alive;
- classes whose `@interface` sits inside a `.m` — those are file-private and
  their callers are in the same file, which an import graph cannot see.

On AFNetworking the unfiltered analysis reports 32 candidates; with these rules
it reports none, which is the correct answer.

**The migration ranking shows its work.** Every score ships with the factors
that produced it — dependents, categories, ivars, macro density, Objective-C++,
runtime references — so you can disagree with the weighting instead of having to
trust it. The weights encode what actually costs time, which is rarely the size
of the class:

- *Dependents dominate.* A leaf class is a contained change. A class fifty files
  import means fifty files gain a bridging-header dependency.
- *Categories are worse than their line count suggests.* Swift extensions cannot
  add stored properties, so category state has to move or stay behind in a shim.
- *Runtime references are the real hazard.* A method reached by `@selector` will
  compile fine after migration and fail at runtime without `@objc`.
- *Objective-C++ is nearly a stopper.* Swift cannot import C++ types through a
  bridging header, so a `.mm` class needs a C wrapper first.

**Every list result is capped.** An agent asking about a 400k-line codebase will
accept ten thousand rows and then have no budget left to act on them, so tools
truncate by default and say so in the payload.

## Limitations

Worth knowing before you trust a result:

- **The preprocessor is not run.** Declarations produced by macros are invisible.
  Anything inside `#if` is indexed regardless of whether it would compile.
- **Imports resolve by basename.** Header search paths are not available, so
  `#import "Foo.h"` matches any indexed `Foo.h`. Ambiguous names are recorded
  against every candidate rather than guessed at, and unresolved imports are
  reported per file.
- **A prefix or umbrella header understates coupling**, because headers reach
  files without an explicit import. The index flags when one is present.
- **Swift is counted, not parsed.** In a mixed codebase, references from Swift
  through a bridging header are invisible; this downgrades dead-code confidence
  rather than being ignored.
- **Ivars are read only from the declaration block**, not from modern
  `@implementation`-scoped declarations in every form.

## Development

```bash
npm install
npm test          # unit + integration, no Xcode or macOS required
npm run typecheck
```

The parsers and analyses are pure functions over strings, so the suite runs
anywhere. Fixtures cover the cases that actually bite: block parameters in
selectors, commented-out declarations, selector-shaped string literals,
categories split across header and implementation, nib- and plist-instantiated
classes, and file-private classes.

## License

MIT © Bill Weakley
