# `@well-architected/core` architecture and ownership

`@well-architected/core` is the shared, authoritative system package for the
Well Architected platform. It owns the shared kernel, platform contracts,
reusable services, domain modules, Node runtime infrastructure and composition.
The CLI and the future Studio host are driving adapters over its published
contracts.

## Package graph

```text
packages/cli (driving adapter + CLI composition root)
  ├─ @well-architected/core        contracts, platform services, module APIs
  └─ @well-architected/core/node   Node infrastructure + shared composition

packages/studio (future driving adapter + GUI composition root)
  ├─ @well-architected/core
  └─ @well-architected/core/node (only when running on Node)

packages/core never depends on CLI or Studio.
```

## Layers and dependency direction

| Layer | Location | Owns | May depend on |
|---|---|---|---|
| Kernel | `src/kernel/` | Errors/exit codes, clocks/schedulers and environment/filesystem/process contracts, path/hash/UUID/value/UTF-8 helpers, text and credential helpers | Kernel only |
| Platform | `src/platform/` | Model/provider contracts and capabilities, configuration resolution and value codec port, usage pricing/accounting, tool execution/authorization, process and Git ports, shared directory lock, environment directories | Kernel, platform |
| Shared infrastructure | `src/infrastructure/` | Node filesystem, Git CLI, process execution, worker isolation, model/provider adapters, YAML config store, JSONL usage ledger, MCP transport, asset resolution, recovery store | Kernel, platform, shared infrastructure |
| Modules | `src/modules/<name>/` | Each bounded capability: pure domain policy, application services using ports, owned adapters/interfaces, owned persistence/output and published API | Kernel, platform, own domain/application/adapters, shared infrastructure (adapters only), other modules' `api/` |
| Composition | `src/composition/` | Shared Node composition (`FoundationRoot`, `ApplicationRoot`) and tool-host entry/command | All Core layers and module adapters |
| Root entry | `src/index.ts` | Shared contracts, pure utilities, platform services and module APIs without Node runtime modules, Node types or host globals | Kernel, platform, module `api/` |
| Node entry | `src/node.ts` | Node runtime infrastructure, module adapters/interfaces and shared composition for hosts | Core infrastructure, module adapters/interfaces, composition |

Inside a module, `domain/` stays independent of `application/` and adapters;
`application/` orchestrates module ports and domain rules; adapters implement
ports and external interfaces. The architecture test distinguishes and enforces
these layers.

## Module inventory

| Module | Published API | Responsibility | Owned adapters/data | Consumers |
|---|---|---|---|---|
| `audit` | `modules/audit/api/index.ts` | Parse trace events (including JSONL), audit tool-call approval ordering | — | Core root, CLI `agent audit` |
| `create` | `modules/create/api/index.ts` | Project detection, architecture fit, config/answer validation, template rendering, write planning/preflight, rendered config validation, snapshot gathering and write application | `ProjectInspector`, `TemplateRepository` | Core root, CLI `create`/`plan init`, tests |
| `delegation` | `modules/delegation/api/index.ts` | Task assembly, coding-agent runner port, quota detection, recovery checkpoints/fallback | `CliCodingAgentRunner` | Core root, lifecycle module, `ApplicationRoot`, CLI `delegate` |
| `evaluation` | `modules/evaluation/api/index.ts` | Metric extraction, threshold document parsing and threshold gates | — | Core root, CLI `agent evaluate` |
| `gate` | `modules/gate/api/index.ts` | Gate config validation/YAML parsing, path globs, mode/file selection, finding normalization, gate check/smoke execution | — | Core root, `ApplicationRoot`, CLI `gate`/`create` validation, plan module |
| `guardrails` | `modules/guardrails/api/index.ts` | Deterministic policy, credential/leak/risk classification, plan pinning, verdict semantics, guard evaluation/audit runner | `JsonlAuditLog` | Core root, `ApplicationRoot`, CLI `guard` |
| `handoff` | `modules/handoff/api/index.ts` | Handoff capture model/application capture, redaction, report rendering and model summary prompt | — | Core root, delegation and lifecycle modules, `ApplicationRoot`, CLI `handoff` |
| `lifecycle` | `modules/lifecycle/api/index.ts` | Claude stop/usage lifecycle checkpoints and fallback orchestration | — | Core root, `ApplicationRoot`, CLI `lifecycle` |
| `memory` | `modules/memory/api/index.ts` | Opt-in project memory records, lexical ranking, bounded recall, semantic rerank | `PGliteMemoryRepository`, MCP interface (`McpServer`, `MemoryMcpToolset`) | Core root, `ApplicationRoot`, CLI `memory`/`mcp`/`handoff`, tests |
| `plan` | `modules/plan/api/index.ts` | Checked-plan parsing, briefs, guard config/cadence, deterministic drift, hook responses, proof state, optional semantic judge, plan file/contract helpers and plan verification/proof writing | — | Core root, `ApplicationRoot`, CLI `plan`/`plan guard`, tests |
| `review` | `modules/review/api/index.ts` | Agent manifest review rules | — | Core root, CLI `agent review` |
| `skills` | `modules/skills/api/index.ts` | Skill index contract/loading, lexical routing, brief extraction, check resolution and bounded Python check execution | `BundledSkillRepository`, `CheckRunner` (ports only) | Core root, `ApplicationRoot`, CLI `skills`/`check`/`gate`/`leaks`/`plan`, tests |
| `wiki` | `modules/wiki/api/index.ts` | Repository-level Wiki engine: native TypeScript analyzers (Python, JS/TS, Vue, Java, C#, Kotlin, C/C++, Go, Rust, Scala, Ruby, PHP, Dart, Zig, Lean), artifact analysis, dependency graph/diff, structural clustering, incremental module-tree repair and update reports, deterministic/LLM-assisted documentation generation, Mermaid validation/repair, hierarchical/flat layout, HTML viewer, Backstage TechDocs export and MCP sessions/tools | Output docs/metadata/module tree/graphs/reference index/update records via `FileStore`; `WikiMcpToolset`, `WikiMcpServer`; project `wiki` config section | Core root, `ApplicationRoot`, CLI `wiki analyze`/`generate`/`techdocs`/`mcp`, tests, future Studio |

Cross-module imports in Core are allowed only through `<module>/api/` and are
enforced by the architecture fitness tests. Module domain/application code may
not import concrete module or shared infrastructure.

## Shared platform and infrastructure inventory

| Capability | Authoritative implementation | Public surface |
|---|---|---|
| Provider registry and model contracts | `platform/model.ts`, `platform/modelConfig.ts`, `platform/config/ModelConfigService.ts`, `platform/capabilities.ts`, `infrastructure/providers/ModelProviderFactory.ts` | Core root contracts/capability resolution; Node provider factory via `core/node` |
| Coding-agent integrations | `infrastructure/providers/AgentProviders.ts`, `OpenCodeProvider.ts`, `AgentCliCommands.ts`, `modules/delegation/infrastructure/CodingAgentRunner.ts` | `core/node`; capability contracts in Core root |
| Configuration resolution | `platform/config/ConfigService.ts`, `platform/config/index.ts`, `infrastructure/config/YamlConfigRepository.ts`; modules publish config sections (e.g. `modules/wiki/application/config.ts`) | Core root services (including value parsing/formatting and `setConfigPath`); Node YAML adapter via `core/node` |
| Usage accounting and pricing | `platform/usage/pricing.ts`, `accounting.ts`, `UsageAccountingRegistry.ts`, `infrastructure/usage/JsonlUsageLedgerRepository.ts` | Core root contracts/services; Node ledger via `core/node` |
| Tool execution and authorization | `platform/tools/index.ts`, `ToolExecutor.ts` | Core root contracts/services |
| Process execution and isolation | `platform/process.ts`, `infrastructure/process/NodeProcessRunner.ts`, `infrastructure/tools/WorkerTaskRunner.ts` | Core root contract; Node runners via `core/node` |
| MCP transport and protocol | `infrastructure/mcp/contracts.ts`, `StdioMcpServer.ts`, `BoundedMcpToolset.ts`; memory interface in `modules/memory/interface/` | `core/node` plus Core root contracts |
| Filesystem and Git access | `kernel/files.ts`, `platform/git.ts`, `infrastructure/files/NodeFileStore.ts`, `infrastructure/git/GitCliRepository.ts` | Core root ports; Node adapters via `core/node` |
| Cancellation, timing and IDs | `kernel/clock.ts`, `kernel/random.ts`, `platform/lock.ts`, provider/process contracts | Core root contracts; Node clock/scheduler via `core/node` |
| Assets and templates | `infrastructure/assets/AssetLocator.ts`, `modules/create/infrastructure/`, generated bundles under `dist/{skills,project,hooks}` | `core/node` |
| Shared module composition | `composition/FoundationRoot.ts`, `composition/ApplicationRoot.ts` | `core/node` |
| Tool host | `composition/ToolHostEntry.ts`, `composition/ToolHostCommand.ts` | `core/node` |

## Package exports

`packages/core/package.json` seals exactly two export roots:

- `.` (`dist/index.js`): kernel, platform contracts/services, pure utilities and
  module APIs; no `infrastructure/`, `composition/`, module adapters, `node:*`
  runtime modules, `NodeJS` types, `process`/`Buffer` or host timers/network
  globals.
- `./node` (`dist/node.js`): reusable Node infrastructure, module adapters and
  shared composition.

The CLI imports Core only through these two package roots. Deep imports fail at
runtime with `ERR_PACKAGE_PATH_NOT_EXPORTED`. The CLI runtime dependency set is
limited to `@well-architected/core`; shared behavior such as YAML config
parsing/formatting remains in Core rather than a second CLI implementation.

## Enforced fitness functions

`packages/cli/tests/architecture-boundaries.test.mjs` statically analyses all
Core and CLI TypeScript files, including type-only imports, re-exports, dynamic
imports and cycles. It fails on:

- any Core dependency on CLI or Studio;
- relative CLI imports into Core source instead of the published package;
- deep imports of `@well-architected/core/*`;
- `@well-architected/core/node` imports outside CLI composition roots;
- forbidden layer dependencies, module domain/application inversion and module
  deep imports;
- `node:*` runtime imports and `NodeJS` types in kernel/platform/module
  domain/application/API or the transitive Core root graph;
- `process`, `Buffer`, host timers (`setTimeout`/`setInterval`) and `fetch` in
  Core root logic or CLI commands;
- unauthorized infrastructure construction outside adapters/composition roots;
- circular dependencies across the full graph;
- package export drift and CLI runtime dependencies beyond Core.

The same test includes controlled-violation fixtures proving every rule fails
closed.
