/**
 * Comment and string-literal blanking.
 *
 * Every downstream scanner is line-oriented and regex-based, so it must not see
 * declarations that are actually commented out, nor selector-shaped text inside
 * string literals. Blanking replaces those spans with spaces rather than
 * deleting them, which keeps every byte offset and line number identical to the
 * original source — that is what lets us report accurate line numbers without
 * maintaining a separate source map.
 */

export interface BlankOptions {
  /**
   * When true, the contents of string literals are blanked. Scanners that need
   * to read string contents (NSSelectorFromString, KVC keys) pass false.
   */
  blankStrings?: boolean;
}

export function blankCommentsAndStrings(src: string, opts: BlankOptions = {}): string {
  const blankStrings = opts.blankStrings !== false;
  const out = src.split("");
  const n = src.length;

  let i = 0;
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];

    // Line comment
    if (c === "/" && next === "/") {
      while (i < n && src[i] !== "\n") {
        out[i] = " ";
        i++;
      }
      continue;
    }

    // Block comment
    if (c === "/" && next === "*") {
      out[i] = " ";
      out[i + 1] = " ";
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] !== "\n") out[i] = " ";
        i++;
      }
      if (i < n) {
        out[i] = " ";
        out[i + 1] = " ";
        i += 2;
      }
      continue;
    }

    // String or char literal
    if (c === '"' || c === "'") {
      const quote = c;
      i++; // opening quote stays, so @"..." still looks like a string literal
      while (i < n && src[i] !== quote) {
        if (src[i] === "\\") {
          if (blankStrings) {
            out[i] = " ";
            if (i + 1 < n && src[i + 1] !== "\n") out[i + 1] = " ";
          }
          i += 2;
          continue;
        }
        if (src[i] === "\n") break; // unterminated literal; bail at end of line
        if (blankStrings) out[i] = " ";
        i++;
      }
      if (i < n && src[i] === quote) i++;
      continue;
    }

    i++;
  }

  return out.join("");
}

/** Build a lookup from character offset to 1-based line number. */
export function lineIndex(src: string): (offset: number) => number {
  const starts: number[] = [0];
  for (let i = 0; i < src.length; i++) {
    if (src[i] === "\n") starts.push(i + 1);
  }
  return (offset: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}
