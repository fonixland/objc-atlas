import { buildIndex, effectiveMethods } from "./indexer/build.js";
import { buildImportGraph, fanIn, findImportCycles } from "./analysis/graph.js";
import { rankMigrationCandidates } from "./analysis/migration.js";
import { findDeadClassCandidates } from "./analysis/deadcode.js";

/**
 * `objc-atlas --report <path>` prints the same analysis the MCP tools expose,
 * as plain text. It exists so the server can be evaluated, and demonstrated,
 * without wiring up an MCP client first.
 */
export async function runReport(root: string): Promise<void> {
  const started = Date.now();
  const index = await buildIndex({ root });
  const graph = buildImportGraph(index);
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);

  const objcLines = index.files.reduce((n, f) => n + f.lines, 0);
  const classes = Object.values(index.classes);

  out("");
  out(`  objc-atlas  ${index.root}`);
  out(`  indexed in ${elapsed}s`);
  rule();

  out("  SIZE");
  out(`    ${fmt(index.files.length)} Objective-C files, ${fmt(objcLines)} lines`);
  out(`    ${fmt(classes.length)} classes, ${fmt(index.categories.length)} categories, ${fmt(Object.keys(index.protocols).length)} protocols`);
  if (index.swiftFiles.length) out(`    ${fmt(index.swiftFiles.length)} Swift files (mixed codebase)`);
  const mm = index.files.filter((f) => f.ext === ".mm").length;
  if (mm) out(`    ${fmt(mm)} Objective-C++ translation units`);
  out("");

  const external = index.categories.filter((c) => c.onExternalClass);
  if (external.length) {
    out("  CATEGORIES ON FRAMEWORK CLASSES");
    for (const c of external.slice(0, 8)) {
      out(`    ${c.onClass} (${c.name || "class extension"})  ${c.loc.file}:${c.loc.line}`);
    }
    if (external.length > 8) out(`    ... and ${external.length - 8} more`);
    out("");
  }

  const hot = fanIn(graph).slice(0, 8);
  if (hot.length) {
    out("  MOST-IMPORTED HEADERS");
    for (const h of hot) out(`    ${String(h.dependents).padStart(4)}  ${h.file}`);
    out("");
  }

  const cycles = findImportCycles(graph, 5);
  if (cycles.length) {
    out("  IMPORT CYCLES");
    for (const c of cycles) out(`    ${c.join(" -> ")}`);
    out("");
  }

  const dyn: Record<string, number> = {};
  for (const r of index.dynamicRefs) dyn[r.kind] = (dyn[r.kind] ?? 0) + 1;
  if (Object.keys(dyn).length) {
    out("  RUNTIME-RESOLVED REFERENCES");
    for (const [k, v] of Object.entries(dyn).sort((a, b) => b[1] - a[1])) {
      out(`    ${String(v).padStart(4)}  ${k}`);
    }
    out("    these break silently on rename or Swift migration");
    out("");
  }

  const ranked = rankMigrationCandidates(index, graph);
  if (ranked.length) {
    out("  EASIEST SWIFT MIGRATION CANDIDATES");
    for (const c of ranked.slice(0, 6)) {
      out(`    ${c.difficulty.toFixed(1).padStart(6)}  ${c.className}`);
      out(`            ${c.reasons[0]}`);
    }
    out("");
    out("  HARDEST");
    for (const c of ranked.slice(-3).reverse()) {
      out(`    ${c.difficulty.toFixed(1).padStart(6)}  ${c.className}`);
      out(`            ${c.reasons[0]}`);
    }
    out("");
  }

  const dead = findDeadClassCandidates(index, graph);
  if (dead.length) {
    out("  POSSIBLY UNREFERENCED CLASSES");
    for (const d of dead.slice(0, 8)) {
      out(`    ${d.className}  (${d.confidence})  ${d.header ?? "?"}`);
    }
    if (dead.length > 8) out(`    ... and ${dead.length - 8} more`);
    out("    evidence only — verify against XIBs and dynamic loading before deleting");
    out("");
  }

  const biggest = classes
    .map((c) => ({ name: c.name, methods: effectiveMethods(index, c.name).length }))
    .sort((a, b) => b.methods - a.methods)
    .slice(0, 5);
  if (biggest.length) {
    out("  LARGEST CLASSES BY METHOD COUNT");
    for (const b of biggest) out(`    ${String(b.methods).padStart(4)}  ${b.name}`);
    out("");
  }

  rule();
  out("");
}

function out(s: string): void {
  process.stdout.write(s + "\n");
}

function rule(): void {
  out("  " + "-".repeat(66));
}

function fmt(n: number): string {
  return n.toLocaleString("en-US");
}
