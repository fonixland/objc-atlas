import test from "node:test";
import assert from "node:assert/strict";
import type { CodebaseIndex, ClassDecl } from "../src/types.js";
import { buildImportGraph, fanIn, findImportCycles } from "../src/analysis/graph.js";
import { rankMigrationCandidates } from "../src/analysis/migration.js";
import { findDeadClassCandidates } from "../src/analysis/deadcode.js";

function cls(name: string, over: Partial<ClassDecl> = {}): ClassDecl {
  return {
    name,
    protocols: [],
    methods: [],
    properties: [],
    ivars: [],
    categories: [],
    isObjCpp: false,
    interfaceLoc: { file: `${name}.h`, line: 1 },
    implementationLoc: { file: `${name}.m`, line: 1 },
    ...over,
  };
}

function makeIndex(over: Partial<CodebaseIndex> = {}): CodebaseIndex {
  return {
    root: "/tmp/proj",
    createdAt: new Date().toISOString(),
    files: [],
    classes: {},
    categories: [],
    protocols: {},
    dynamicRefs: [],
    swiftFiles: [],
    ibClasses: [],
    plistClasses: [],
    hasUmbrellaHeaders: false,
    skipped: [],
    ...over,
  };
}

const file = (path: string, imports: string[], lines = 50, macroCount = 0) => ({
  path,
  ext: path.slice(path.lastIndexOf(".")),
  lines,
  macroCount,
  imports: imports.map((t, i) => ({ target: t, system: false, line: i + 1 })),
});

test("import graph records both directions and unresolved imports", () => {
  const index = makeIndex({
    files: [
      file("A.m", ["A.h", "B.h"]),
      file("A.h", []),
      file("B.h", []),
      file("C.m", ["B.h", "Missing.h"]),
    ],
  });
  const g = buildImportGraph(index);

  assert.deepEqual(g.forward.get("A.m"), ["A.h", "B.h"]);
  assert.deepEqual(g.reverse.get("B.h")!.sort(), ["A.m", "C.m"]);
  assert.deepEqual(g.unresolved.get("C.m"), ["Missing.h"]);
  assert.equal(fanIn(g)[0]!.file, "B.h");
});

test("import cycles are detected", () => {
  const index = makeIndex({
    files: [file("X.h", ["Y.h"]), file("Y.h", ["Z.h"]), file("Z.h", ["X.h"]), file("Lone.h", [])],
  });
  const cycles = findImportCycles(buildImportGraph(index));
  assert.ok(cycles.length >= 1, "expected at least one cycle");
  const names = new Set(cycles[0]!);
  assert.ok(names.has("X.h") && names.has("Y.h") && names.has("Z.h"));
});

test("a codebase with no cycles reports none", () => {
  const index = makeIndex({ files: [file("A.h", ["B.h"]), file("B.h", [])] });
  assert.deepEqual(findImportCycles(buildImportGraph(index)), []);
});

test("migration ranking puts a leaf class ahead of a widely-imported one", () => {
  const index = makeIndex({
    classes: { Leaf: cls("Leaf"), Hub: cls("Hub") },
    files: [
      file("Leaf.h", []),
      file("Leaf.m", ["Leaf.h"]),
      file("Hub.h", []),
      file("Hub.m", ["Hub.h"]),
      ...Array.from({ length: 12 }, (_, i) => file(`Client${i}.m`, ["Hub.h"])),
    ],
  });
  const ranked = rankMigrationCandidates(index, buildImportGraph(index));
  assert.equal(ranked[0]!.className, "Leaf");
  assert.ok(ranked.find((r) => r.className === "Hub")!.difficulty > ranked[0]!.difficulty);
});

test("Objective-C++ and runtime references push a class down the ranking", () => {
  const index = makeIndex({
    classes: {
      Plain: cls("Plain"),
      Cpp: cls("Cpp", { isObjCpp: true }),
      Dynamic: cls("Dynamic", { methods: [{ selector: "doIt", scope: "instance", returnType: "void", loc: { file: "Dynamic.m", line: 3 } }] }),
    },
    files: [file("Plain.h", []), file("Cpp.h", []), file("Dynamic.h", [])],
    dynamicRefs: [
      { kind: "selector-literal", symbol: "doIt", loc: { file: "Other.m", line: 9 } },
      { kind: "NSClassFromString", symbol: "Dynamic", loc: { file: "Other.m", line: 10 } },
    ],
  });
  const ranked = rankMigrationCandidates(index, buildImportGraph(index));
  assert.equal(ranked[0]!.className, "Plain");

  const dyn = ranked.find((r) => r.className === "Dynamic")!;
  assert.ok(dyn.factors.dynamicReferences > 0);
  assert.ok(dyn.reasons.some((r) => r.includes("runtime reference")));

  const cpp = ranked.find((r) => r.className === "Cpp")!;
  assert.ok(cpp.reasons.some((r) => r.includes("Objective-C++")));
});

test("every migration score carries the factors that produced it", () => {
  const index = makeIndex({ classes: { A: cls("A") }, files: [file("A.h", [])] });
  const [row] = rankMigrationCandidates(index, buildImportGraph(index));
  assert.ok(row);
  assert.ok(Object.keys(row!.factors).length >= 8, "score must be auditable");
  assert.ok(row!.reasons.length > 0);
});

test("dead-code detection suppresses nib-instantiated classes", () => {
  const base = {
    classes: { Orphan: cls("Orphan"), FromNib: cls("FromNib") },
    files: [file("Orphan.h", []), file("Orphan.m", ["Orphan.h"]), file("FromNib.h", []), file("FromNib.m", ["FromNib.h"])],
  };

  const without = makeIndex(base);
  const namesWithout = findDeadClassCandidates(without, buildImportGraph(without)).map((d) => d.className);
  assert.deepEqual(namesWithout.sort(), ["FromNib", "Orphan"]);

  const withNib = makeIndex({ ...base, ibClasses: ["FromNib"] });
  const namesWithNib = findDeadClassCandidates(withNib, buildImportGraph(withNib)).map((d) => d.className);
  assert.deepEqual(namesWithNib, ["Orphan"], "a class named in a XIB must never be called dead");
});

test("dead-code detection suppresses NSClassFromString targets and superclasses", () => {
  const index = makeIndex({
    classes: { Base: cls("Base"), Child: cls("Child", { superclass: "Base" }), Reflected: cls("Reflected") },
    files: [file("Base.h", []), file("Child.h", []), file("Reflected.h", [])],
    dynamicRefs: [{ kind: "NSClassFromString", symbol: "Reflected", loc: { file: "Loader.m", line: 4 } }],
  });
  const names = findDeadClassCandidates(index, buildImportGraph(index)).map((d) => d.className);
  assert.ok(!names.includes("Base"), "a superclass is referenced by its subclass");
  assert.ok(!names.includes("Reflected"), "NSClassFromString keeps a class alive");
  assert.ok(names.includes("Child"));
});

test("mixed Swift downgrades dead-code confidence rather than hiding results", () => {
  const index = makeIndex({
    classes: { Orphan: cls("Orphan") },
    files: [file("Orphan.h", [])],
    swiftFiles: ["App.swift"],
  });
  const [row] = findDeadClassCandidates(index, buildImportGraph(index));
  assert.equal(row!.confidence, "possible");
  assert.ok(row!.caveats.some((c) => c.includes("Swift")));
});
