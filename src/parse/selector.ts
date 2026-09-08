/**
 * Reconstructs an Objective-C selector from a method signature.
 *
 * Signatures interleave selector parts with parenthesised types, and the types
 * themselves nest — block parameters like `(void (^)(NSError *))` contain both
 * parentheses and colons that must not be mistaken for selector parts. So this
 * walks the signature tracking depth rather than splitting on ":".
 *
 *   "tableView:(UITableView *)tv numberOfRowsInSection:(NSInteger)s"
 *     -> "tableView:numberOfRowsInSection:"
 *   "loadWithCompletion:(void (^)(NSError *e))done"
 *     -> "loadWithCompletion:"
 *   "reload"
 *     -> "reload"
 */
export function parseSelector(signature: string): string {
  const parts: string[] = [];
  let depth = 0;
  let ident = "";
  let sawColon = false;

  for (let i = 0; i < signature.length; i++) {
    const c = signature[i]!;

    if (c === "(" || c === "[" || c === "{" || c === "<") {
      depth++;
      continue;
    }
    if (c === ")" || c === "]" || c === "}" || c === ">") {
      depth--;
      continue;
    }
    if (depth > 0) continue;

    if (/[A-Za-z0-9_$]/.test(c)) {
      ident += c;
      continue;
    }

    if (c === ":") {
      parts.push(ident + ":");
      sawColon = true;
      ident = "";
      continue;
    }

    // Any other top-level character (space, *, comma) ends the current run.
    // A run that is not immediately followed by a colon is an argument name,
    // so it is discarded.
    ident = "";
  }

  if (!sawColon) {
    // No-argument selector: the first identifier in the signature.
    const m = signature.match(/[A-Za-z_$][A-Za-z0-9_$]*/);
    return m ? m[0] : signature.trim();
  }

  return parts.join("");
}

/** Splits a `<A, B, C>` protocol conformance list into names. */
export function parseProtocolList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .replace(/^</, "")
    .replace(/>$/, "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(s));
}
