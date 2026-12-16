# `well-architected-cli` architecture and ownership

`well-architected-cli` is the driving adapter for the `wa` command. It contains
no shared domain, provider, configuration, usage, tool-execution, MCP transport
or module implementation and no shared parser/codec dependency. All shared
behavior and module-service composition lives in `@well-architected/core`; its
runtime dependency set is only `@well-architected/core`.

## Host layers

| Layer | Location | Responsibility | May depend on |
|---|---|---|---|
| Commands | `src/commands/` | Argument parsing, command surfaces, CLI-local presentation helpers and option contracts; orchestrate Core use-case services | CLI commands, `@well-architected/core` contracts |
| Terminal | `src/terminal/` | Interactive shell, picker, terminal progress, stdin/stdout/prompt adapters | CLI commands/terminal, `@well-architected/core` contracts |
| Composition | `src/composition/` | `Application`, `CompositionRoot` (extends Core `ApplicationRoot`), version and process-level wiring | CLI host layers, `@well-architected/core`, `@well-architected/core/node` |
| Entry | `src/cli.ts` | Process signal handling, exit code mapping, CLI entrypoint | CLI composition/commands, Core contracts |

## Wiring

`ApplicationRoot` in `@well-architected/core/node` owns shared module-service
wiring; `CompositionRoot` only extends it to wire CLI commands and terminal
adapters. Commands never import `@well-architected/core/node` and never import
Core source files directly. Core use cases own gate execution, check execution,
guard evaluation/auditing, plan contract/proof verification and config value
editing so the future Studio adapter reuses them instead of reimplementing
them.

Shared assets (skills, project templates, hook configs/scripts) are built and
distributed with `@well-architected/core`; `AssetLocator` resolves them from the
Core package. The CLI tarball contains only its host code.

## Lifecycle invariants preserved

- Commands own their resource lifetime; memory opens/closes PGlite and its lock
  in `finally`, and semantic recall releases the database/lock before external
  model calls.
- Directory locks are atomic and are never removed by a non-owner process.
- Handoffs are captured before recovery checkpoints; checkpoints are written
  via temp file + rename in Core.
- Credentials are read from environment variables by name at use; no secret
  values enter options, reports, prompts or audit records.
- Model requests receive redacted text.
- Skill checks run as `python3 <script> <args>` without a shell.
- Color is decoration only; `--json` output is never colored.
- Cancellation propagates via `AbortSignal`; interrupted commands exit `130`.
