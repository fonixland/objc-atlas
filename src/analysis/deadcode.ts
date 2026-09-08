import type { CodebaseIndex } from "../types.js";
import type { ImportGraph } from "./graph.js";

export interface DeadClassCandidate {
  className: string;
  header?: string;
  implementation?: string;
  confidence: "likely" | "possible";
  caveats: string[];
}

/**
 * Classes that nothing in the indexed tree appears to reference.
 *
 * Deliberately scoped to classes rather than methods. Method-level dead-code
 * detection on Objective-C is unsound without a full call graph: target/action,
 * the responder chain, KVO, NSInvocation and protocol conformance all reach
 * methods without a syntactic reference, so a method-level report would be
 * mostly false positives and would invite exactly the wrong deletion.
 *
 * Even at class level this is evidence, not a verdict. Every suppression rule
 * below exists because it caught a real false positive:
 *
 *  - Classes named in a XIB or storyboard `customClass` are instantiated by the
 *    nib loader with no source reference at all.
 *  - Classes reached through NSClassFromString are invisible to the import graph.
 *  - Classes whose header is unresolvable (umbrella headers, prefix headers,
 *    modules) may be imported without a matching basename.
 *  - A subclass reference keeps a superclass alive even when nothing imports it
 *    directly.
 *  - XCTestCase subclasses are discovered by the test runner through the
 *    runtime, so no source file ever references them.
 *  - A class whose @interface sits inside a .m is file-private, and its callers
 *    are in that same file. An import-graph analysis cannot see intra-file use,
 *    so it must not report on them at all.
 */
const RUNTIME_DISCOVERED_ROOTS = new Set(["XCTestCase", "XCTest", "SenTestCase"]);

/** Walks the superclass chain within the index looking for a runtime-discovered root. */
function isRuntimeDiscovered(index: CodebaseIndex, className: string): boolean {
  const seen = new Set<string>();
  let current: string | undefined = className;

  while (current && !seen.has(current)) {
    seen.add(current);
    const parent: string | undefined = index.classes[current]?.superclass;
    if (!parent) return false;
    if (RUNTIME_DISCOVERED_ROOTS.has(parent)) return true;
    current = parent;
  }
  return false;
}

export function findDeadClassCandidates(
  index: CodebaseIndex,
  graph: ImportGraph,
): DeadClassCandidate[] {
  const dynamicClasses = new Set(
    index.dynamicRefs.filter((r) => r.kind === "NSClassFromString").map((r) => r.symbol),
  );
  const externallyNamed = new Set([...(index.ibClasses ?? []), ...(index.plistClasses ?? [])]);

  const superclasses = new Set(
    Object.values(index.classes)
      .map((c) => c.superclass)
      .filter((s): s is string => Boolean(s)),
  );

  const categoryTargets = new Set(index.categories.map((c) => c.onClass));

  const out: DeadClassCandidate[] = [];

  for (const cls of Object.values(index.classes)) {
    if (dynamicClasses.has(cls.name)) continue;
    if (externallyNamed.has(cls.name)) continue;
    if (superclasses.has(cls.name)) continue;
    if (isRuntimeDiscovered(index, cls.name)) continue;

    const header = cls.interfaceLoc?.file;
    if (!header) continue;

    // File-private class: declared inside an implementation file, so its users
    // are in that same file and the import graph says nothing useful about it.
    if (!header.endsWith(".h")) continue;

    const dependents = graph.reverse.get(header) ?? [];
    const external = dependents.filter((d) => d !== cls.implementationLoc?.file);
    if (external.length > 0) continue;

    const caveats: string[] = [];
    let confidence: "likely" | "possible" = "likely";

    if (categoryTargets.has(cls.name)) {
      caveats.push("A category is declared on this class, which usually implies a live use.");
      confidence = "possible";
    }
    if (index.swiftFiles.length > 0) {
      caveats.push("Swift files are present; Swift references through a bridging header are not indexed.");
      confidence = "possible";
    }
    if ((graph.unresolved.get(header) ?? []).length > 0 || index.hasUmbrellaHeaders) {
      caveats.push("Umbrella or prefix headers detected — the header may be imported transitively.");
      confidence = "possible";
    }
    caveats.push("Verify against XIBs, storyboards, string-based instantiation and any dynamic loading before deleting.");

    out.push({
      className: cls.name,
      header,
      implementation: cls.implementationLoc?.file,
      confidence,
      caveats,
    });
  }

  return out.sort((a, b) => a.className.localeCompare(b.className));
}
