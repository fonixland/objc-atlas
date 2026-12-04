# High-Level Design: objc-atlas

> Skeleton produced by brownfield mapping on 2026-12-04 at `fc029a9`. Sections marked `*(not yet specified)*` are open gaps. Text marked `[inferred]` was reconstructed from the code and README and needs confirmation.

## Problem

*(not yet specified)*

[inferred] Coding agents are close to useless in large legacy Objective-C codebases. The model isn't the problem: the structure the agent needs isn't in the text it can see. Declarations and implementations live in separate files, categories add methods to classes defined elsewhere, much of the wiring is strings (target/action, KVC), and grepping a class name floods the agent's context before it has understood anything (README intro).

## Approach

*(not yet specified)*

[inferred] Index the codebase once with a heuristic parser that needs no build, then answer structural questions directly through MCP tools with capped, structured results. Close the migrate → build → fix loop with headless `xcodebuild` tools that return distilled diagnostics instead of logs. This tool is the implementation half of the agent-ready-ios method.

## Target Users

*(not yet specified)*

## Goals

*(not yet specified)*

## Non-Goals

*(not yet specified)*

[inferred] Candidates evident in the code:
- Compiler-accurate parsing (no libclang, no preprocessor).
- Method-level dead-code detection.
- Parsing Swift.
- Driving a running Xcode GUI.

## Tenets

*(not yet specified — to be elicited)*

[inferred] Candidate leans visible in the code, for confirmation and ordering:
- **Index anything over being exactly right.** Heuristics that work on a codebase that doesn't build beat precision that needs one that does.
- **Evidence over verdicts.** When an analysis can't be certain, report confidence and caveats instead of a clean answer.
- **Suppress before you accuse.** When a runtime path might reach something, assume it is live.
- **Protect the agent's context.** Cap every result and say so; distill rather than relay.
- **Show the work.** Every score ships with the factors that produced it.

## System Design

*(not yet specified)*

[inferred] Seven segments, all at the top level of the design tree:

```mermaid
flowchart LR
  subgraph model
    IDX[codebase-index]
    DYN[dynamic-refs]
  end
  subgraph analysis
    GRAPH[import-graph]
    MIG[migration-ranking]
    DEAD[dead-code]
  end
  XC[xcode]
  MCP[agent-surface]

  IDX --> DYN
  IDX --> GRAPH
  IDX --> MIG
  IDX --> DEAD
  DYN --> MIG
  DYN --> DEAD
  GRAPH --> MIG
  GRAPH --> DEAD
  IDX --> MCP
  GRAPH --> MCP
  MIG --> MCP
  DEAD --> MCP
  DYN --> MCP
  XC --> MCP
```

| Segment | Design doc | Spec prefix |
|---|---|---|
| codebase-index | [codebase-index-design.md](intent/codebase-index/codebase-index-design.md) | `IDX` |
| dynamic-refs | [dynamic-refs-design.md](intent/dynamic-refs/dynamic-refs-design.md) | `DYN` |
| import-graph | [import-graph-design.md](intent/import-graph/import-graph-design.md) | `GRAPH` |
| migration-ranking | [migration-ranking-design.md](intent/migration-ranking/migration-ranking-design.md) | `MIG` |
| dead-code | [dead-code-design.md](intent/dead-code/dead-code-design.md) | `DEAD` |
| xcode | [xcode-design.md](intent/xcode/xcode-design.md) | `XC` |
| agent-surface | [agent-surface-design.md](intent/agent-surface/agent-surface-design.md) | `MCP` |

Cross-cutting concerns that sit across segments rather than in one:
- **Portability.** Everything except `xcode` is pure string work and runs on any OS. CI runs the suite on Linux with Node 20, 22 and 24.
- **Context budgeting.** MCP list caps (`agent-surface`), diagnostic distillation (`xcode`), and report section limits.

## Key Design Decisions

*(not yet specified)*

[inferred] Each is recorded in detail in the segment design docs:
- Heuristic regex parser over blanked source instead of a compiler frontend (`codebase-index`).
- Two-view dynamic-reference scanning (`dynamic-refs`).
- Basename import resolution that links to every candidate when ambiguous (`import-graph`).
- Transparent fixed-weight migration score (`migration-ranking`).
- Class-only dead-code analysis with suppress-first rules (`dead-code`).
- Headless `xcodebuild` with structured output and graceful degradation off macOS (`xcode`).

## Success Metrics

*(not yet specified)*

## References

- README.md
- https://github.com/fonixland/agent-ready-ios (the method this tool implements)
- docs/arrows/index.yaml (segment status)
