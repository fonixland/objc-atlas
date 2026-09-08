import type { CodebaseIndex } from "../types.js";
import type { ImportGraph } from "./graph.js";

export interface MigrationCandidate {
  className: string;
  /** Lower is easier. Unitless; only meaningful relative to other classes. */
  difficulty: number;
  reasons: string[];
  factors: {
    implementationLines: number;
    dependents: number;
    categories: number;
    ivars: number;
    isObjCpp: boolean;
    macroDensity: number;
    dynamicReferences: number;
    protocolsAdopted: number;
  };
}

/**
 * Ranks classes by how painful an Objective-C -> Swift migration is likely to be.
 *
 * The ordering is a heuristic, and it is deliberately transparent: every score
 * ships with the factors that produced it so a reviewer can disagree with the
 * weighting rather than having to trust it. The weights encode what actually
 * costs time in a migration, which is rarely the size of the class:
 *
 *  - Dependents dominate. A leaf class is a contained change; a class fifty
 *    files import means fifty files gain a bridging header dependency.
 *  - Categories are worse than their size suggests. Swift extensions cannot
 *    add stored properties, and category methods on a migrated class have to
 *    move or stay behind in a compatibility shim.
 *  - Dynamic references are the real hazard. A class reached by
 *    NSClassFromString, or a method reached by @selector, will compile fine
 *    after migration and fail at runtime unless annotated @objc.
 *  - Objective-C++ is close to a stopper. Swift cannot import C++ types
 *    through a bridging header, so a .mm class needs a C wrapper first.
 */
export function rankMigrationCandidates(
  index: CodebaseIndex,
  graph: ImportGraph,
): MigrationCandidate[] {
  const dynamicSelectors = new Set(
    index.dynamicRefs
      .filter((r) => r.kind !== "NSClassFromString" && r.kind !== "kvc")
      .map((r) => r.symbol),
  );
  const dynamicClasses = new Set(
    index.dynamicRefs.filter((r) => r.kind === "NSClassFromString").map((r) => r.symbol),
  );
  const kvcKeys = new Set(index.dynamicRefs.filter((r) => r.kind === "kvc").map((r) => r.symbol));

  const linesByFile = new Map(index.files.map((f) => [f.path, f.lines] as const));
  const macrosByFile = new Map(index.files.map((f) => [f.path, f.macroCount] as const));

  const out: MigrationCandidate[] = [];

  for (const cls of Object.values(index.classes)) {
    const implFile = cls.implementationLoc?.file;
    const headerFile = cls.interfaceLoc?.file;

    const implementationLines = implFile ? (linesByFile.get(implFile) ?? 0) : 0;
    const dependents = headerFile ? (graph.reverse.get(headerFile)?.length ?? 0) : 0;
    const categories = index.categories.filter((c) => c.onClass === cls.name).length;
    const ivars = cls.ivars.length;
    const macroDensity = implFile ? (macrosByFile.get(implFile) ?? 0) : 0;

    let dynamicReferences = dynamicClasses.has(cls.name) ? 3 : 0;
    for (const m of cls.methods) {
      if (dynamicSelectors.has(m.selector)) dynamicReferences++;
    }
    for (const p of cls.properties) {
      if (kvcKeys.has(p.name)) dynamicReferences++;
    }

    const factors = {
      implementationLines,
      dependents,
      categories,
      ivars,
      isObjCpp: cls.isObjCpp,
      macroDensity,
      dynamicReferences,
      protocolsAdopted: cls.protocols.length,
    };

    const difficulty =
      implementationLines / 100 +
      dependents * 2 +
      categories * 4 +
      ivars * 0.5 +
      (cls.isObjCpp ? 25 : 0) +
      macroDensity * 1.5 +
      dynamicReferences * 5 +
      cls.protocols.length;

    const reasons: string[] = [];
    if (cls.isObjCpp) {
      reasons.push("Objective-C++ translation unit — Swift cannot bridge C++ types directly; needs a C or Obj-C wrapper first.");
    }
    if (dynamicReferences > 0) {
      reasons.push(
        `${dynamicReferences} runtime reference(s) (@selector / NSClassFromString / KVC) — these compile after migration but fail at runtime without @objc annotations.`,
      );
    }
    if (categories > 0) {
      reasons.push(`${categories} categor${categories === 1 ? "y" : "ies"} on this class — Swift extensions cannot add stored properties.`);
    }
    if (dependents > 10) {
      reasons.push(`${dependents} files import its header — wide blast radius.`);
    } else if (dependents === 0 && headerFile) {
      reasons.push("No indexed file imports its header — likely a leaf, good first candidate.");
    }
    if (macroDensity > 5) {
      reasons.push(`${macroDensity} #define directives in its implementation — macros do not survive migration.`);
    }
    if (ivars > 10) {
      reasons.push(`${ivars} instance variables — check for direct ivar access outside accessors.`);
    }
    if (reasons.length === 0) {
      reasons.push("No structural blockers detected.");
    }

    out.push({ className: cls.name, difficulty: Math.round(difficulty * 10) / 10, reasons, factors });
  }

  return out.sort((a, b) => a.difficulty - b.difficulty);
}
