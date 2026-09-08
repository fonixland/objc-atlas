import path from "node:path";
import type { CodebaseIndex } from "../types.js";

export interface ImportGraph {
  /** file -> local headers it imports (resolved to indexed paths where possible) */
  forward: Map<string, string[]>;
  /** header -> files importing it */
  reverse: Map<string, string[]>;
  unresolved: Map<string, string[]>;
}

/**
 * Builds the local (non-framework) import graph.
 *
 * Objective-C imports are resolved by the preprocessor against header search
 * paths we do not have, so `#import "Foo.h"` is matched by basename against the
 * indexed tree. When a basename is ambiguous the import is recorded against
 * every candidate, because guessing one would produce a confidently wrong graph.
 */
export function buildImportGraph(index: CodebaseIndex): ImportGraph {
  const byBasename = new Map<string, string[]>();
  for (const f of index.files) {
    const base = path.basename(f.path);
    const list = byBasename.get(base) ?? [];
    list.push(f.path);
    byBasename.set(base, list);
  }

  const forward = new Map<string, string[]>();
  const reverse = new Map<string, string[]>();
  const unresolved = new Map<string, string[]>();

  for (const f of index.files) {
    const targets: string[] = [];
    const missing: string[] = [];

    for (const imp of f.imports) {
      if (imp.system) continue;
      const base = path.basename(imp.target);
      const candidates = byBasename.get(base);
      if (!candidates || candidates.length === 0) {
        missing.push(imp.target);
        continue;
      }
      for (const c of candidates) {
        if (c === f.path) continue;
        targets.push(c);
        const back = reverse.get(c) ?? [];
        if (!back.includes(f.path)) back.push(f.path);
        reverse.set(c, back);
      }
    }

    forward.set(f.path, [...new Set(targets)]);
    if (missing.length) unresolved.set(f.path, missing);
  }

  return { forward, reverse, unresolved };
}

/**
 * Finds import cycles with an iterative DFS.
 *
 * Header cycles are common in codebases that grew past the point where anyone
 * kept `@class` forward declarations tidy, and they are the usual reason a
 * "simple" header change triggers a full rebuild.
 */
export function findImportCycles(graph: ImportGraph, limit = 50): string[][] {
  const cycles: string[][] = [];
  const state = new Map<string, 0 | 1 | 2>(); // 0 unvisited, 1 on stack, 2 done
  const stack: string[] = [];

  const nodes = [...graph.forward.keys()];

  for (const start of nodes) {
    if (state.get(start)) continue;

    const work: Array<{ node: string; iter: number }> = [{ node: start, iter: 0 }];
    state.set(start, 1);
    stack.push(start);

    while (work.length > 0) {
      const frame = work[work.length - 1]!;
      const neighbours = graph.forward.get(frame.node) ?? [];

      if (frame.iter >= neighbours.length) {
        state.set(frame.node, 2);
        stack.pop();
        work.pop();
        continue;
      }

      const next = neighbours[frame.iter++]!;
      const s = state.get(next) ?? 0;

      if (s === 1) {
        const at = stack.indexOf(next);
        if (at !== -1) {
          const cycle = [...stack.slice(at), next];
          if (cycles.length < limit) cycles.push(cycle);
        }
        continue;
      }
      if (s === 2) continue;

      state.set(next, 1);
      stack.push(next);
      work.push({ node: next, iter: 0 });
    }
  }

  return cycles;
}

/** Number of files importing each header, highest first. */
export function fanIn(graph: ImportGraph): Array<{ file: string; dependents: number }> {
  return [...graph.reverse.entries()]
    .map(([file, deps]) => ({ file, dependents: deps.length }))
    .sort((a, b) => b.dependents - a.dependents);
}
