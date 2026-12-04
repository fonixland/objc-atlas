# Codebase Index — Specs

Brownfield-mapped 2026-12-04 at `fc029a9`. `[x]` = observed working in current code.

## Discovery

- [x] **IDX-001**: When building an index, the system shall walk the root recursively and classify files by extension: `.h`, `.m`, `.mm`, `.hpp` and `.pch` as Objective-C sources; `.swift` as Swift files; `.xib` and `.storyboard` as Interface Builder files; `.plist` as property lists.
- [x] **IDX-002**: When building an index, the system shall skip directories named `.git`, `node_modules`, `Pods`, `Carthage`, `build`, `DerivedData`, `.build`, `vendor`, `ThirdParty` or `third_party`, plus any directory names supplied by the caller as extra excludes.
- [x] **IDX-003**: When building an index, the system shall not descend into `.xcodeproj` or `.xcworkspace` bundles.
- [x] **IDX-004**: If an Objective-C source file exceeds 2,000,000 bytes or cannot be read, then the system shall record its path in the index's skipped list and continue indexing.
- [x] **IDX-005**: When the number of collected Objective-C sources reaches the file cap (default 20,000), the system shall stop walking.
- [x] **IDX-006**: The system shall record Swift file paths in the index without parsing their contents.

## Lexical Normalization

- [x] **IDX-010**: Before scanning a source file for declarations, the system shall replace comment contents with spaces while preserving every newline and the total length, so that each character offset maps to its original line.
- [x] **IDX-011**: When normalizing source in the default (code) view, the system shall blank string-literal contents while keeping the quote characters; when the string view is requested, the system shall keep string-literal contents.
- [x] **IDX-012**: The system shall map a character offset in a source file to a 1-based line number.

## Declaration Extraction

- [x] **IDX-020**: The system shall recognize `@interface`, `@implementation` and `@protocol` openers, distinguishing class interfaces, named categories `Foo (Name)`, class extensions `Foo ()`, class implementations, category implementations and protocol definitions.
- [x] **IDX-021**: The system shall treat `@protocol Name;` and `@protocol A, B;` as forward declarations and not index them as protocols.
- [x] **IDX-022**: The system shall not index a forward `@class` declaration as a class.
- [x] **IDX-023**: When parsing a class `@interface`, the system shall record the superclass and the protocols in its conformance list.
- [ ] **IDX-024**: When a class `@interface` declares lightweight generic parameters (e.g. `@interface Box<ObjectType> : NSObject <NSCopying>`), the system shall still record the superclass and conformance list and shall not record the generic parameter as a protocol. *(Broken: superclass lost, `ObjectType` recorded as a protocol, `NSCopying` dropped.)*
- [x] **IDX-025**: The system shall index each method declaration or definition beginning with `-` or `+` with its scope (instance or class), return type, full selector and line.
- [x] **IDX-026**: When reconstructing a selector, the system shall ignore colons and identifiers nested inside parentheses, brackets, braces or angle brackets, so block and generic parameter types never contribute selector parts.
- [x] **IDX-027**: The system shall index each `@property` with its name, its type (defaulting to `id` when none is written) and its attribute list.
- [x] **IDX-028**: The system shall read instance variables only from a brace block attached directly to a context opener.
- [x] **IDX-029**: The system shall record each `#import` or `#include` with its target, whether it is a system (angle-bracket) or local (quoted) import, and its line.
- [x] **IDX-030**: The system shall record, per source file, its line count and its number of `#define` directives.
- [x] **IDX-031**: When any part of a class appears in a `.mm` file, the system shall mark the class as Objective-C++.

## Assembly

- [x] **IDX-040**: When a class appears in more than one context or file, the system shall merge it into one record, keeping the first-seen superclass, interface location and implementation location, and unioning protocols and ivars.
- [x] **IDX-041**: When a category is declared in one context and implemented in another, the system shall report it as one record keyed by class and category name, union its methods by scope and selector, and prefer a header location as its reported location.
- [x] **IDX-042**: When a category targets a class with no declaration in the index, the system shall flag the category as on an external class; otherwise the system shall add the category's label to the owning class's category list.
- [x] **IDX-043**: When asked for a class's effective methods, the system shall return the class's own methods plus every method from categories and class extensions on that class, each tagged with the category it arrived through.
- [x] **IDX-044**: When a protocol appears more than once, the system shall merge it into one record by name.

## Supplementary Scans

- [x] **IDX-050**: When building an index, the system shall collect every `customClass` value from `.xib` and `.storyboard` files into the index's Interface Builder class list.
- [x] **IDX-051**: When building an index, the system shall collect `<string>` values from `.plist` files that start with an uppercase letter and contain no `.` into the index's plist class list.
- [x] **IDX-052**: When any Objective-C source is a `.pch` file or is named `*-Prefix.h`, the system shall set the index's umbrella-header flag.
