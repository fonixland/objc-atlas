import type { DynamicRef, SourceLoc } from "../types.js";
import { blankCommentsAndStrings, lineIndex } from "./strip.js";

/**
 * Finds references that resolve at runtime rather than compile time.
 *
 * These matter more in Objective-C than in most languages: target/action, KVC,
 * KVO, NSInvocation and the responder chain all dispatch through strings. A
 * rename or a Swift migration that only follows compile-time references will
 * break every one of them, silently, at runtime. Dead-code analysis that
 * ignores them is worse than useless — it will confidently recommend deleting
 * a method that a XIB or a `performSelector:` call reaches.
 *
 * The scan runs over two views of the same source, because the two families of
 * reference need opposite treatment:
 *
 *  - `@selector(...)` and target/action wiring are *code*, so they are matched
 *    against the view with string literals blanked. Otherwise a log line or a
 *    doc comment containing the text `@selector(foo)` is reported as a real
 *    reference — a false positive that then suppresses correct dead-code
 *    results downstream.
 *  - `NSSelectorFromString(@"...")`, `NSClassFromString(@"...")` and KVC keys
 *    are *string contents*, so they are matched against the view that keeps
 *    literals intact.
 *
 * Both views are produced by blanking rather than deletion, so every offset
 * still maps to the original line.
 */
export function scanDynamicRefs(relPath: string, src: string): DynamicRef[] {
  const code = blankCommentsAndStrings(src, { blankStrings: true });
  const withStrings = blankCommentsAndStrings(src, { blankStrings: false });
  const lineAt = lineIndex(src);
  const refs: DynamicRef[] = [];

  const at = (offset: number): SourceLoc => ({ file: relPath, line: lineAt(offset) });

  const push = (kind: DynamicRef["kind"], symbol: string, offset: number) => {
    const trimmed = symbol.trim();
    if (!trimmed) return;
    refs.push({ kind, symbol: trimmed, loc: at(offset) });
  };

  // --- matched against code, with string literals blanked ---

  // @selector(doThing:withValue:)
  for (const m of code.matchAll(/@selector\s*\(\s*([^)\s]*)\s*\)/g)) {
    push("selector-literal", m[1] ?? "", m.index!);
  }

  // addTarget:...action:@selector(...) — already counted above as a selector
  // literal, but tagged separately so target/action wiring can be listed alone.
  for (const m of code.matchAll(/addTarget\s*:[\s\S]{0,200}?action\s*:\s*@selector\s*\(\s*([^)\s]*)\s*\)/g)) {
    push("target-action", m[1] ?? "", m.index!);
  }

  // performSelector: / respondsToSelector: reached through a variable rather
  // than a literal. The symbol is unknowable statically, but the call site is
  // still somewhere a rename can break.
  for (const m of code.matchAll(
    /\b(performSelector|respondsToSelector)\s*:\s*(?!@selector)([A-Za-z_][A-Za-z0-9_]*)/g,
  )) {
    const kind = m[1] === "performSelector" ? "performSelector" : "respondsToSelector";
    push(kind, m[2] ?? "", m.index!);
  }

  // --- matched against source with string literals preserved ---

  // NSSelectorFromString(@"doThing:")
  for (const m of withStrings.matchAll(/NSSelectorFromString\s*\(\s*@"([^"]*)"/g)) {
    push("NSSelectorFromString", m[1] ?? "", m.index!);
  }

  // NSClassFromString(@"MyViewController")
  for (const m of withStrings.matchAll(/NSClassFromString\s*\(\s*@"([^"]*)"/g)) {
    push("NSClassFromString", m[1] ?? "", m.index!);
  }

  // KVC and KVO string keys: forKey:@"x", valueForKeyPath:@"a.b"
  for (const m of withStrings.matchAll(
    /\b(?:valueForKey|valueForKeyPath|forKey|forKeyPath)\s*:\s*@"([^"]*)"/g,
  )) {
    push("kvc", m[1] ?? "", m.index!);
  }

  return refs;
}
