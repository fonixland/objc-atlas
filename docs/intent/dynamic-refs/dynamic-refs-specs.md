# Dynamic References — Specs

Brownfield-mapped 2026-12-04 at `fc029a9`. `[x]` = observed working in current code.

## Code-View References (string literals blanked)

- [x] **DYN-001**: When scanning a source file, the system shall record every `@selector(...)` expression outside comments and string literals as a `selector-literal` reference whose symbol is the selector.
- [x] **DYN-002**: When an `addTarget:` message is followed within 200 characters by `action:@selector(...)`, the system shall additionally record that selector as a `target-action` reference.
- [x] **DYN-003**: When `performSelector:` or `respondsToSelector:` is passed an identifier rather than an `@selector(...)` literal, the system shall record a `performSelector` or `respondsToSelector` reference whose symbol is that identifier.
- [x] **DYN-004**: When `performSelector:` or `respondsToSelector:` is passed an `@selector(...)` literal, the system shall record it only as a `selector-literal` reference.

## String-View References (string contents preserved)

- [x] **DYN-010**: When scanning a source file, the system shall record every `NSSelectorFromString(@"…")` as an `NSSelectorFromString` reference whose symbol is the string contents.
- [x] **DYN-011**: When scanning a source file, the system shall record every `NSClassFromString(@"…")` as an `NSClassFromString` reference whose symbol is the string contents.
- [x] **DYN-012**: When `valueForKey:`, `valueForKeyPath:`, `forKey:` or `forKeyPath:` is followed by a string literal `@"…"`, the system shall record a `kvc` reference whose symbol is the string contents.

## Accuracy and Shape

- [x] **DYN-020**: The system shall not record selector-shaped text that appears inside a string literal (e.g. `@"@selector(foo)"`) as a reference.
- [x] **DYN-021**: The system shall not record references that appear inside line or block comments.
- [x] **DYN-022**: The system shall record each dynamic reference with its kind, its whitespace-trimmed symbol, the file path relative to the index root, and the 1-based line of the match.
- [x] **DYN-023**: If a matched reference's symbol is empty after trimming, then the system shall not record it.
- [x] **DYN-024**: When building an index, the system shall scan every indexed Objective-C source file for dynamic references and collect the results into the index's dynamic-reference list.
