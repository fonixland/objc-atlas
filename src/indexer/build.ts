import fs from "node:fs/promises";
import path from "node:path";
import type { CategoryDecl, ClassDecl, CodebaseIndex, ProtocolDecl } from "../types.js";
import { parseObjCFile } from "../parse/objc.js";

const SOURCE_EXTS = new Set([".h", ".m", ".mm", ".hpp", ".pch"]);
const SWIFT_EXT = ".swift";
const IB_EXTS = new Set([".xib", ".storyboard"]);
const PLIST_EXT = ".plist";

const DEFAULT_EXCLUDES = [
  ".git",
  "node_modules",
  "Pods",
  "Carthage",
  "build",
  "DerivedData",
  ".build",
  "vendor",
  "ThirdParty",
  "third_party",
];

/** Files larger than this are skipped; they are almost always generated. */
const MAX_FILE_BYTES = 2_000_000;

export interface BuildOptions {
  root: string;
  exclude?: string[];
  maxFiles?: number;
}

export async function buildIndex(opts: BuildOptions): Promise<CodebaseIndex> {
  const root = path.resolve(opts.root);
  const excludes = new Set([...DEFAULT_EXCLUDES, ...(opts.exclude ?? [])]);
  const maxFiles = opts.maxFiles ?? 20000;

  const sources: string[] = [];
  const swiftFiles: string[] = [];
  const ibFiles: string[] = [];
  const plistFiles: string[] = [];
  await walk(root, root, excludes, sources, swiftFiles, ibFiles, plistFiles, maxFiles);

  const index: CodebaseIndex = {
    root,
    createdAt: new Date().toISOString(),
    files: [],
    classes: {},
    categories: [],
    protocols: {},
    dynamicRefs: [],
    swiftFiles,
    ibClasses: await scanInterfaceBuilderClasses(root, ibFiles),
    plistClasses: await scanPlistClasses(root, plistFiles),
    hasUmbrellaHeaders: sources.some(
      (f) => f.toLowerCase().endsWith(".pch") || /-Prefix\.h$/i.test(f),
    ),
    skipped: [],
  };

  for (const rel of sources) {
    const abs = path.join(root, rel);
    let stat;
    try {
      stat = await fs.stat(abs);
    } catch {
      continue;
    }
    if (stat.size > MAX_FILE_BYTES) {
      index.skipped.push(rel);
      continue;
    }

    let src: string;
    try {
      src = await fs.readFile(abs, "utf8");
    } catch {
      index.skipped.push(rel);
      continue;
    }

    const parsed = parseObjCFile(rel, src);
    index.files.push(parsed.record);
    index.dynamicRefs.push(...parsed.dynamicRefs);
    index.categories.push(...parsed.categories);

    for (const c of parsed.classes) mergeClass(index.classes, c);
    for (const p of parsed.protocols) mergeProtocol(index.protocols, p);
  }

  // A category is normally declared in a header and implemented in a .m, which
  // produces two records for one category. Merge them so callers see the
  // category once, preferring the declaration site as its location.
  index.categories = mergeCategories(index.categories);

  // A category on a class with no @interface in this tree is a category on a
  // framework class (NSString+Foo) or on a closed-source dependency. Those are
  // the ones that surprise people, so they are flagged.
  for (const cat of index.categories) {
    cat.onExternalClass = !index.classes[cat.onClass];
    const owner = index.classes[cat.onClass];
    if (owner) {
      const label = cat.name || "(class extension)";
      if (!owner.categories.includes(label)) owner.categories.push(label);
    }
  }

  return index;
}

async function walk(
  root: string,
  dir: string,
  excludes: Set<string>,
  sources: string[],
  swiftFiles: string[],
  ibFiles: string[],
  plistFiles: string[],
  maxFiles: number,
): Promise<void> {
  if (sources.length >= maxFiles) return;

  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (sources.length >= maxFiles) return;
    if (entry.name.startsWith(".") && entry.name !== ".") {
      if (excludes.has(entry.name)) continue;
    }
    if (excludes.has(entry.name)) continue;

    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.endsWith(".xcodeproj") || entry.name.endsWith(".xcworkspace")) continue;
      await walk(root, abs, excludes, sources, swiftFiles, ibFiles, plistFiles, maxFiles);
      continue;
    }
    if (!entry.isFile()) continue;

    const ext = path.extname(entry.name).toLowerCase();
    const rel = path.relative(root, abs);
    if (SOURCE_EXTS.has(ext)) sources.push(rel);
    else if (ext === SWIFT_EXT) swiftFiles.push(rel);
    else if (IB_EXTS.has(ext)) ibFiles.push(rel);
    else if (ext === PLIST_EXT) plistFiles.push(rel);
  }
}

/**
 * Pulls class names out of Info.plist string values.
 *
 * NSPrincipalClass, WKExtensionDelegateClassName and the extension-point keys
 * name a class the system instantiates at launch. Nothing in the source
 * references it, so without this every app delegate in an extension target
 * looks unused.
 */
async function scanPlistClasses(root: string, plistFiles: string[]): Promise<string[]> {
  const names = new Set<string>();
  for (const rel of plistFiles) {
    let xml: string;
    try {
      xml = await fs.readFile(path.join(root, rel), "utf8");
    } catch {
      continue;
    }
    for (const m of xml.matchAll(/<string>\s*([A-Za-z_][A-Za-z0-9_.]*)\s*<\/string>/g)) {
      const value = m[1];
      // Class names, not bundle identifiers or version strings.
      if (value && !value.includes(".") && /^[A-Z]/.test(value)) names.add(value);
    }
  }
  return [...names].sort();
}

/**
 * Pulls `customClass` names out of XIBs and storyboards.
 *
 * Nib-instantiated classes have no source-level reference anywhere, so without
 * this every view controller wired up in Interface Builder looks unused.
 */
async function scanInterfaceBuilderClasses(root: string, ibFiles: string[]): Promise<string[]> {
  const names = new Set<string>();
  for (const rel of ibFiles) {
    let xml: string;
    try {
      xml = await fs.readFile(path.join(root, rel), "utf8");
    } catch {
      continue;
    }
    for (const m of xml.matchAll(/customClass\s*=\s*"([^"]+)"/g)) {
      if (m[1]) names.add(m[1]);
    }
  }
  return [...names].sort();
}

function mergeClass(into: Record<string, ClassDecl>, c: ClassDecl): void {
  const existing = into[c.name];
  if (!existing) {
    into[c.name] = c;
    return;
  }
  existing.superclass = existing.superclass ?? c.superclass;
  existing.interfaceLoc = existing.interfaceLoc ?? c.interfaceLoc;
  existing.implementationLoc = existing.implementationLoc ?? c.implementationLoc;
  existing.protocols = [...new Set([...existing.protocols, ...c.protocols])];
  existing.ivars = [...new Set([...existing.ivars, ...c.ivars])];
  existing.isObjCpp = existing.isObjCpp || c.isObjCpp;
  existing.methods.push(...c.methods);
  existing.properties.push(...c.properties);
}

/**
 * Collapses the @interface and @implementation halves of each category into one
 * record. Keyed on class plus category name; the header declaration wins as the
 * reported location because that is where a reader wants to land.
 */
function mergeCategories(cats: CategoryDecl[]): CategoryDecl[] {
  const byKey = new Map<string, CategoryDecl>();

  for (const cat of cats) {
    const key = `${cat.onClass}::${cat.name}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...cat, methods: [...cat.methods], protocols: [...cat.protocols] });
      continue;
    }

    const seen = new Set(existing.methods.map((m) => `${m.scope}:${m.selector}`));
    for (const m of cat.methods) {
      const id = `${m.scope}:${m.selector}`;
      if (!seen.has(id)) {
        existing.methods.push(m);
        seen.add(id);
      }
    }
    existing.protocols = [...new Set([...existing.protocols, ...cat.protocols])];

    const existingIsHeader = existing.loc.file.endsWith(".h");
    const incomingIsHeader = cat.loc.file.endsWith(".h");
    if (!existingIsHeader && incomingIsHeader) existing.loc = cat.loc;
  }

  return [...byKey.values()];
}

function mergeProtocol(into: Record<string, ProtocolDecl>, p: ProtocolDecl): void {
  const existing = into[p.name];
  if (!existing) {
    into[p.name] = p;
    return;
  }
  existing.protocols = [...new Set([...existing.protocols, ...p.protocols])];
  existing.methods.push(...p.methods);
}

/** All methods a class responds to, including those arriving via categories. */
export function effectiveMethods(index: CodebaseIndex, className: string) {
  const cls = index.classes[className];
  if (!cls) return [];
  const viaCategories: CategoryDecl[] = index.categories.filter((c) => c.onClass === className);
  return [...cls.methods, ...viaCategories.flatMap((c) => c.methods)];
}
