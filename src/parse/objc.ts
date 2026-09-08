import path from "node:path";
import type {
  CategoryDecl,
  ClassDecl,
  FileRecord,
  ImportRef,
  MethodDecl,
  ParsedFile,
  ProtocolDecl,
  PropertyDecl,
} from "../types.js";
import { blankCommentsAndStrings, lineIndex } from "./strip.js";
import { parseProtocolList, parseSelector } from "./selector.js";
import { scanDynamicRefs } from "./dynamic.js";

type ContextKind = "interface" | "category" | "extension" | "implementation" | "category-impl" | "protocol";

interface Context {
  kind: ContextKind;
  name: string;
  /** Category name, for category contexts. */
  categoryName?: string;
  superclass?: string;
  protocols: string[];
  start: number;
  end: number;
  line: number;
}

const CONTEXT_RE =
  /@(interface|implementation|protocol)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:\(\s*([A-Za-z_][A-Za-z0-9_]*)?\s*\)\s*)?(?::\s*([A-Za-z_][A-Za-z0-9_]*)\s*)?(<[^>{]*>)?/g;
const END_RE = /@end\b/g;

/**
 * Parses one Objective-C translation unit or header.
 *
 * This is a heuristic parser, not a compiler frontend. See README "Design
 * notes" for why that trade-off is deliberate and what it costs.
 */
export function parseObjCFile(relPath: string, src: string): ParsedFile {
  const text = blankCommentsAndStrings(src);
  const lineAt = lineIndex(text);
  const ext = path.extname(relPath).toLowerCase();
  const isObjCpp = ext === ".mm";

  // Import targets live inside quotes, so they must be read from a view that
  // keeps string literals intact — the fully blanked view erases the filename.
  const imports = parseImports(blankCommentsAndStrings(src, { blankStrings: false }), lineAt);
  const macroCount = (text.match(/^[ \t]*#\s*define\b/gm) ?? []).length;

  const record: FileRecord = {
    path: relPath,
    ext,
    lines: countLines(src),
    imports,
    macroCount,
  };

  const contexts = collectContexts(text, lineAt);

  const classes = new Map<string, ClassDecl>();
  const categories: CategoryDecl[] = [];
  const protocols: ProtocolDecl[] = [];

  const classFor = (name: string): ClassDecl => {
    let c = classes.get(name);
    if (!c) {
      c = {
        name,
        protocols: [],
        methods: [],
        properties: [],
        ivars: [],
        categories: [],
        isObjCpp,
      };
      classes.set(name, c);
    }
    return c;
  };

  for (const ctx of contexts) {
    const body = text.slice(ctx.start, ctx.end);
    const methods = parseMethods(body, ctx.start, relPath, lineAt);
    const properties = parseProperties(body, ctx.start, relPath, lineAt);
    const ivars = parseIvars(body);

    switch (ctx.kind) {
      case "interface": {
        const c = classFor(ctx.name);
        c.superclass = ctx.superclass ?? c.superclass;
        c.protocols = mergeUnique(c.protocols, ctx.protocols);
        c.interfaceLoc = { file: relPath, line: ctx.line };
        c.methods.push(...methods);
        c.properties.push(...properties);
        c.ivars = mergeUnique(c.ivars, ivars);
        break;
      }
      case "implementation": {
        const c = classFor(ctx.name);
        c.implementationLoc = { file: relPath, line: ctx.line };
        c.methods.push(...methods);
        c.ivars = mergeUnique(c.ivars, ivars);
        if (isObjCpp) c.isObjCpp = true;
        break;
      }
      case "category":
      case "extension": {
        const catName = ctx.categoryName ?? "";
        const tagged = methods.map((m): MethodDecl => ({ ...m, via: catName || "(class extension)" }));
        categories.push({
          name: catName,
          onClass: ctx.name,
          protocols: ctx.protocols,
          loc: { file: relPath, line: ctx.line },
          methods: tagged,
          onExternalClass: false, // resolved during index assembly
        });
        break;
      }
      case "category-impl": {
        const catName = ctx.categoryName ?? "";
        const tagged = methods.map((m): MethodDecl => ({ ...m, via: catName || "(class extension)" }));
        categories.push({
          name: catName,
          onClass: ctx.name,
          protocols: [],
          loc: { file: relPath, line: ctx.line },
          methods: tagged,
          onExternalClass: false,
        });
        break;
      }
      case "protocol": {
        protocols.push({
          name: ctx.name,
          protocols: ctx.protocols,
          loc: { file: relPath, line: ctx.line },
          methods,
        });
        break;
      }
    }
  }

  return {
    record,
    classes: [...classes.values()],
    categories,
    protocols,
    dynamicRefs: scanDynamicRefs(relPath, src),
  };
}

function collectContexts(text: string, lineAt: (o: number) => number): Context[] {
  const opens: Array<Omit<Context, "end">> = [];
  CONTEXT_RE.lastIndex = 0;
  for (const m of text.matchAll(CONTEXT_RE)) {
    const [full, keyword, name, categoryName, superclass, protoList] = m;
    const offset = m.index!;

    // `@protocol Foo;` and `@protocol Foo, Bar;` are forward declarations, not
    // definitions — they have no body and no @end.
    if (keyword === "protocol") {
      const after = text.slice(offset + full.length, offset + full.length + 40);
      if (/^\s*[;,]/.test(after)) continue;
    }

    const hasParens = /\(\s*[A-Za-z_0-9]*\s*\)/.test(full);
    let kind: ContextKind;
    if (keyword === "protocol") kind = "protocol";
    else if (keyword === "interface") kind = hasParens ? (categoryName ? "category" : "extension") : "interface";
    else kind = hasParens ? "category-impl" : "implementation";

    opens.push({
      kind,
      name: name!,
      categoryName,
      superclass,
      protocols: parseProtocolList(protoList),
      start: offset + full.length,
      line: lineAt(offset),
    });
  }

  const ends: number[] = [];
  END_RE.lastIndex = 0;
  for (const m of text.matchAll(END_RE)) ends.push(m.index!);

  // Objective-C contexts never nest, so pairing each opener with the first
  // @end after it is exact.
  return opens.map((o, i) => {
    const next = opens[i + 1]?.start ?? text.length;
    const end = ends.find((e) => e >= o.start) ?? next;
    return { ...o, end: Math.min(end, next) };
  });
}

function parseImports(text: string, lineAt: (o: number) => number): ImportRef[] {
  const out: ImportRef[] = [];
  for (const m of text.matchAll(/^[ \t]*#\s*(?:import|include)\s+(?:"([^"]+)"|<([^>]+)>)/gm)) {
    const quoted = m[1];
    const angled = m[2];
    out.push({
      target: (quoted ?? angled)!,
      system: angled !== undefined,
      line: lineAt(m.index!),
    });
  }
  return out;
}

function parseMethods(
  body: string,
  base: number,
  relPath: string,
  lineAt: (o: number) => number,
): MethodDecl[] {
  const out: MethodDecl[] = [];
  // A method starts at the beginning of a line with - or +, then a
  // parenthesised return type, then the signature up to ; or {.
  for (const m of body.matchAll(/^[ \t]*([-+])[ \t]*\(([^)]*)\)([^;{]*)[;{]/gm)) {
    const scope = m[1] === "+" ? "class" : "instance";
    const returnType = (m[2] ?? "").trim();
    const signature = (m[3] ?? "").trim();
    const selector = parseSelector(signature);
    if (!selector) continue;
    out.push({
      selector,
      scope,
      returnType,
      loc: { file: relPath, line: lineAt(base + m.index!) },
    });
  }
  return out;
}

function parseProperties(
  body: string,
  base: number,
  relPath: string,
  lineAt: (o: number) => number,
): PropertyDecl[] {
  const out: PropertyDecl[] = [];
  for (const m of body.matchAll(/@property\s*(\(([^)]*)\))?\s*([^;]+);/g)) {
    const attributes = (m[2] ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const decl = (m[3] ?? "").trim();
    const nameMatch = decl.match(/([A-Za-z_][A-Za-z0-9_]*)\s*$/);
    if (!nameMatch) continue;
    const name = nameMatch[1]!;
    const type = decl.slice(0, nameMatch.index).trim() || "id";
    out.push({
      name,
      type,
      attributes,
      loc: { file: relPath, line: lineAt(base + m.index!) },
    });
  }
  return out;
}

function parseIvars(body: string): string[] {
  const open = body.indexOf("{");
  if (open === -1) return [];
  // Only an ivar block attached directly to the context opener counts; anything
  // further in is a method body.
  if (/[;@]/.test(body.slice(0, open))) return [];

  let depth = 0;
  let close = -1;
  for (let i = open; i < body.length; i++) {
    if (body[i] === "{") depth++;
    else if (body[i] === "}") {
      depth--;
      if (depth === 0) {
        close = i;
        break;
      }
    }
  }
  if (close === -1) return [];

  const names: string[] = [];
  for (const line of body.slice(open + 1, close).split(";")) {
    const t = line.trim();
    if (!t || t.startsWith("@")) continue;
    const m = t.match(/([A-Za-z_][A-Za-z0-9_]*)\s*(\[[^\]]*\])?\s*$/);
    if (m) names.push(m[1]!);
  }
  return names;
}

function countLines(src: string): number {
  if (src.length === 0) return 0;
  let n = 1;
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") n++;
  return n;
}

function mergeUnique(a: string[], b: string[]): string[] {
  return [...new Set([...a, ...b])];
}
