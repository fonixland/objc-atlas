#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import type { CodebaseIndex } from "./types.js";
import { buildIndex, effectiveMethods } from "./indexer/build.js";
import { buildImportGraph, fanIn, findImportCycles, type ImportGraph } from "./analysis/graph.js";
import { rankMigrationCandidates } from "./analysis/migration.js";
import { findDeadClassCandidates } from "./analysis/deadcode.js";
import { listSchemes, runBuild, runTests } from "./xcode/build.js";
import { runReport } from "./report.js";

/**
 * Result payloads are capped. An agent asking about a 400k-line codebase will
 * happily accept ten thousand rows and then have no context budget left to do
 * anything with them, so every list tool truncates and says so.
 */
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 300;

interface Session {
  index: CodebaseIndex;
  graph: ImportGraph;
}

let session: Session | undefined;

function requireSession(): Session {
  if (!session) {
    throw new Error("No codebase indexed yet. Call index_codebase with the path to the project root first.");
  }
  return session;
}

function json(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function truncate<T>(rows: T[], limit: number) {
  const capped = Math.min(Math.max(limit, 1), MAX_LIMIT);
  return {
    total: rows.length,
    returned: Math.min(rows.length, capped),
    truncated: rows.length > capped,
    results: rows.slice(0, capped),
  };
}

const server = new McpServer({ name: "objc-atlas", version: "0.2.0" });

/**
 * Build tools accept an explicit path but default to the indexed root, so a
 * session reads "index this, rank it for migration, now build it" without
 * repeating the path at every step.
 */
function projectRootOr(explicit?: string): string {
  if (explicit) return explicit;
  if (!session) {
    throw new Error(
      "No projectPath given and no codebase indexed yet. Either pass projectPath, or call index_codebase first.",
    );
  }
  return session.index.root;
}

server.registerTool(
  "index_codebase",
  {
    title: "Index an Objective-C codebase",
    description:
      "Walk a project directory and build the structural index every other tool reads. Call this once per project before anything else. Returns a summary of what was found.",
    inputSchema: {
      root: z.string().describe("Absolute path to the project root."),
      exclude: z.array(z.string()).optional().describe("Extra directory names to skip, in addition to Pods, Carthage, build, DerivedData and node_modules."),
    },
  },
  async ({ root, exclude }) => {
    const index = await buildIndex({ root, exclude });
    const graph = buildImportGraph(index);
    session = { index, graph };

    return json({
      root: index.root,
      files: index.files.length,
      totalLines: index.files.reduce((n, f) => n + f.lines, 0),
      classes: Object.keys(index.classes).length,
      categories: index.categories.length,
      protocols: Object.keys(index.protocols).length,
      swiftFiles: index.swiftFiles.length,
      interfaceBuilderClasses: index.ibClasses.length,
      dynamicReferences: index.dynamicRefs.length,
      hasUmbrellaHeaders: index.hasUmbrellaHeaders,
      skippedFiles: index.skipped.length,
    });
  },
);

server.registerTool(
  "codebase_overview",
  {
    title: "Orient in the codebase",
    description:
      "High-level shape of the indexed project: size, language mix, the most-imported headers, the largest classes, and how much of the code is reached dynamically. Start here before drilling in.",
    inputSchema: {},
  },
  async () => {
    const { index, graph } = requireSession();
    const classes = Object.values(index.classes);
    const objcLines = index.files.reduce((n, f) => n + f.lines, 0);

    const largest = classes
      .map((c) => ({
        className: c.name,
        methods: effectiveMethods(index, c.name).length,
        properties: c.properties.length,
        ivars: c.ivars.length,
        categories: c.categories.length,
      }))
      .sort((a, b) => b.methods - a.methods)
      .slice(0, 15);

    const dynamicByKind: Record<string, number> = {};
    for (const r of index.dynamicRefs) dynamicByKind[r.kind] = (dynamicByKind[r.kind] ?? 0) + 1;

    return json({
      root: index.root,
      size: {
        objcFiles: index.files.length,
        objcLines,
        swiftFiles: index.swiftFiles.length,
        objcppFiles: index.files.filter((f) => f.ext === ".mm").length,
      },
      symbols: {
        classes: classes.length,
        categories: index.categories.length,
        categoriesOnExternalClasses: index.categories.filter((c) => c.onExternalClass).length,
        protocols: Object.keys(index.protocols).length,
      },
      mostImportedHeaders: fanIn(graph).slice(0, 15),
      largestClasses: largest,
      dynamicDispatch: dynamicByKind,
      interfaceBuilderClasses: index.ibClasses.length,
      notes: [
        index.hasUmbrellaHeaders
          ? "A prefix or umbrella header is present, so headers may be imported transitively and fan-in counts understate real coupling."
          : null,
        index.swiftFiles.length > 0
          ? "Mixed Objective-C and Swift. Swift references through a bridging header are not indexed."
          : null,
      ].filter(Boolean),
    });
  },
);

server.registerTool(
  "find_symbol",
  {
    title: "Locate a class, category, or protocol",
    description:
      "Find where a symbol is declared and implemented. Substring match, case-insensitive. Use this instead of grepping — it returns declaration and implementation sites rather than every textual hit.",
    inputSchema: {
      name: z.string().describe("Symbol name or fragment."),
      kind: z.enum(["class", "category", "protocol", "any"]).optional().default("any"),
      limit: z.number().int().optional().default(DEFAULT_LIMIT),
    },
  },
  async ({ name, kind, limit }) => {
    const { index } = requireSession();
    const needle = name.toLowerCase();
    const rows: unknown[] = [];

    if (kind === "class" || kind === "any") {
      for (const c of Object.values(index.classes)) {
        if (!c.name.toLowerCase().includes(needle)) continue;
        rows.push({
          kind: "class",
          name: c.name,
          superclass: c.superclass ?? null,
          interface: c.interfaceLoc ?? null,
          implementation: c.implementationLoc ?? null,
        });
      }
    }
    if (kind === "category" || kind === "any") {
      for (const c of index.categories) {
        const label = `${c.onClass}(${c.name})`;
        if (!label.toLowerCase().includes(needle)) continue;
        rows.push({
          kind: "category",
          name: c.name || "(class extension)",
          onClass: c.onClass,
          onExternalClass: c.onExternalClass,
          at: c.loc,
        });
      }
    }
    if (kind === "protocol" || kind === "any") {
      for (const p of Object.values(index.protocols)) {
        if (!p.name.toLowerCase().includes(needle)) continue;
        rows.push({ kind: "protocol", name: p.name, at: p.loc, methods: p.methods.length });
      }
    }

    return json(truncate(rows, limit ?? DEFAULT_LIMIT));
  },
);

server.registerTool(
  "class_detail",
  {
    title: "Full picture of one class",
    description:
      "Everything about a single class: superclass, protocols, properties, ivars, and the complete method list including methods that arrive through categories declared elsewhere in the tree. This is the call that replaces reading five files.",
    inputSchema: {
      className: z.string(),
      includeMethods: z.boolean().optional().default(true),
    },
  },
  async ({ className, includeMethods }) => {
    const { index, graph } = requireSession();
    const cls = index.classes[className];
    if (!cls) {
      const near = Object.keys(index.classes)
        .filter((n) => n.toLowerCase().includes(className.toLowerCase()))
        .slice(0, 10);
      return json({ error: `No class named "${className}" in the index.`, didYouMean: near });
    }

    const cats = index.categories.filter((c) => c.onClass === className);
    const header = cls.interfaceLoc?.file;
    const dependents = header ? (graph.reverse.get(header) ?? []) : [];

    return json({
      name: cls.name,
      superclass: cls.superclass ?? null,
      protocols: cls.protocols,
      isObjCpp: cls.isObjCpp,
      interface: cls.interfaceLoc ?? null,
      implementation: cls.implementationLoc ?? null,
      dependentFiles: dependents.length,
      properties: cls.properties.map((p) => ({ name: p.name, type: p.type, attributes: p.attributes, line: p.loc.line })),
      ivars: cls.ivars,
      categories: cats.map((c) => ({
        name: c.name || "(class extension)",
        at: c.loc,
        methods: c.methods.length,
      })),
      methods: includeMethods === false
        ? undefined
        : effectiveMethods(index, className).map((m) => ({
            selector: m.selector,
            scope: m.scope,
            returnType: m.returnType,
            via: m.via ?? null,
            at: m.loc,
          })),
    });
  },
);

server.registerTool(
  "list_categories",
  {
    title: "List categories",
    description:
      "All categories in the tree. Categories on classes that are not defined here — NSString+Whatever, UIView+Whatever — are the ones that surprise people, so they can be listed on their own.",
    inputSchema: {
      onExternalOnly: z.boolean().optional().default(false).describe("Only categories on classes not defined in this tree (framework classes)."),
      onClass: z.string().optional(),
      limit: z.number().int().optional().default(DEFAULT_LIMIT),
    },
  },
  async ({ onExternalOnly, onClass, limit }) => {
    const { index } = requireSession();
    let rows = index.categories;
    if (onExternalOnly) rows = rows.filter((c) => c.onExternalClass);
    if (onClass) rows = rows.filter((c) => c.onClass === onClass);

    return json(
      truncate(
        rows.map((c) => ({
          name: c.name || "(class extension)",
          onClass: c.onClass,
          onExternalClass: c.onExternalClass,
          at: c.loc,
          methods: c.methods.map((m) => m.selector),
        })),
        limit ?? DEFAULT_LIMIT,
      ),
    );
  },
);

server.registerTool(
  "import_graph",
  {
    title: "Header import relationships",
    description:
      "Query the local #import graph: what a file imports, what imports it, header cycles, or the most-depended-on headers. Use fanIn to find the headers that make the build slow.",
    inputSchema: {
      mode: z.enum(["imports", "importedBy", "cycles", "fanIn"]),
      file: z.string().optional().describe("Path relative to the index root. Required for imports and importedBy."),
      limit: z.number().int().optional().default(DEFAULT_LIMIT),
    },
  },
  async ({ mode, file, limit }) => {
    const { graph } = requireSession();
    const cap = limit ?? DEFAULT_LIMIT;

    if (mode === "cycles") return json(truncate(findImportCycles(graph), cap));
    if (mode === "fanIn") return json(truncate(fanIn(graph), cap));

    if (!file) return json({ error: `mode "${mode}" requires a file path relative to the index root.` });

    const rows = mode === "imports" ? (graph.forward.get(file) ?? []) : (graph.reverse.get(file) ?? []);
    const unresolved = mode === "imports" ? (graph.unresolved.get(file) ?? []) : [];
    return json({ file, mode, unresolvedImports: unresolved, ...truncate(rows, cap) });
  },
);

server.registerTool(
  "find_dynamic_dispatch",
  {
    title: "Find runtime-resolved references",
    description:
      "Every @selector, performSelector:, NSSelectorFromString, NSClassFromString, KVC key and target/action wiring. These are the references a rename or a Swift migration breaks silently — check here before renaming anything.",
    inputSchema: {
      symbol: z.string().optional().describe("Filter to references whose symbol contains this fragment."),
      kind: z
        .enum(["selector-literal", "performSelector", "respondsToSelector", "NSSelectorFromString", "NSClassFromString", "kvc", "target-action"])
        .optional(),
      limit: z.number().int().optional().default(DEFAULT_LIMIT),
    },
  },
  async ({ symbol, kind, limit }) => {
    const { index } = requireSession();
    let rows = index.dynamicRefs;
    if (kind) rows = rows.filter((r) => r.kind === kind);
    if (symbol) {
      const needle = symbol.toLowerCase();
      rows = rows.filter((r) => r.symbol.toLowerCase().includes(needle));
    }
    return json(truncate(rows, limit ?? DEFAULT_LIMIT));
  },
);

server.registerTool(
  "migration_candidates",
  {
    title: "Rank classes for Swift migration",
    description:
      "Classes ordered by how hard an Objective-C to Swift migration looks, easiest first. Every score ships with the factors that produced it — dependents, categories, ivars, macros, Objective-C++, and runtime references — so you can disagree with the weighting.",
    inputSchema: {
      limit: z.number().int().optional().default(20),
      hardestFirst: z.boolean().optional().default(false),
    },
  },
  async ({ limit, hardestFirst }) => {
    const { index, graph } = requireSession();
    const ranked = rankMigrationCandidates(index, graph);
    const rows = hardestFirst ? [...ranked].reverse() : ranked;
    return json({
      scoring: "Lower difficulty is easier. Unitless; only meaningful relative to other classes in this codebase.",
      ...truncate(rows, limit ?? 20),
    });
  },
);

server.registerTool(
  "dead_code_candidates",
  {
    title: "Classes that appear unreferenced",
    description:
      "Classes nothing in the tree appears to use, after suppressing nib-instantiated classes, NSClassFromString targets and superclasses. Evidence, not a verdict — each result carries its caveats. Scoped to classes on purpose: method-level dead-code detection on Objective-C is unsound.",
    inputSchema: {
      limit: z.number().int().optional().default(DEFAULT_LIMIT),
      confidence: z.enum(["likely", "possible", "any"]).optional().default("any"),
    },
  },
  async ({ limit, confidence }) => {
    const { index, graph } = requireSession();
    let rows = findDeadClassCandidates(index, graph);
    if (confidence && confidence !== "any") rows = rows.filter((r) => r.confidence === confidence);
    return json(truncate(rows, limit ?? DEFAULT_LIMIT));
  },
);

server.registerTool(
  "xcode_schemes",
  {
    title: "List schemes, targets and configurations",
    description:
      "Run xcodebuild -list against the project and return its schemes, targets and configurations. Headless — no running Xcode required. Call this before xcode_build to find out what the scheme is actually called.",
    inputSchema: {
      projectPath: z
        .string()
        .optional()
        .describe("Path to a .xcworkspace, .xcodeproj, or a directory containing one. Defaults to the indexed root."),
    },
  },
  async ({ projectPath }) => json(await listSchemes(projectRootOr(projectPath))),
);

server.registerTool(
  "xcode_build",
  {
    title: "Build a scheme and get structured diagnostics",
    description:
      "Build headlessly and return errors and warnings as structured rows with file, line and column — not the raw log, which runs to tens of thousands of lines and will exhaust your context. Pair it with migration_candidates: migrate a class, build, read the errors, repeat.",
    inputSchema: {
      scheme: z.string().describe("Scheme name, from xcode_schemes."),
      projectPath: z.string().optional().describe("Defaults to the indexed root."),
      destination: z
        .string()
        .optional()
        .describe('xcodebuild destination, e.g. "platform=iOS Simulator,name=iPhone 16" or "generic/platform=iOS".'),
      configuration: z.string().optional().describe('Usually "Debug" or "Release".'),
      clean: z.boolean().optional().default(false).describe("Run clean instead of build."),
      timeoutMs: z.number().int().optional().describe("Defaults to 15 minutes."),
    },
  },
  async ({ scheme, projectPath, destination, configuration, clean, timeoutMs }) =>
    json(
      await runBuild(
        { projectPath: projectRootOr(projectPath), scheme, destination, configuration, timeoutMs },
        clean ? "clean" : "build",
      ),
    ),
);

server.registerTool(
  "xcode_test",
  {
    title: "Run tests and get a structured result",
    description:
      "Run the scheme's tests headlessly. Counts and per-test failure messages come from the .xcresult bundle rather than from scraped log lines; if the bundle cannot be read the log is used as a fallback and the result says so.",
    inputSchema: {
      scheme: z.string(),
      projectPath: z.string().optional().describe("Defaults to the indexed root."),
      destination: z.string().optional(),
      configuration: z.string().optional(),
      timeoutMs: z.number().int().optional().describe("Defaults to 15 minutes."),
    },
  },
  async ({ scheme, projectPath, destination, configuration, timeoutMs }) =>
    json(await runTests({ projectPath: projectRootOr(projectPath), scheme, destination, configuration, timeoutMs })),
);

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const reportAt = argv.indexOf("--report");
  if (reportAt !== -1) {
    const target = argv[reportAt + 1];
    if (!target) {
      console.error("usage: objc-atlas --report <path-to-project>");
      process.exit(2);
    }
    await runReport(target);
    return;
  }

  await server.connect(new StdioServerTransport());
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
