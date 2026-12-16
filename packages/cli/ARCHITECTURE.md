# `wa` architecture and ownership

`wa` is a single-process TypeScript CLI. The composition root builds concrete
adapters once, commands receive interfaces, and every command owns its resource
lifetime. The dependencies point inward:

```
cli.ts
  └─ app/CompositionRoot        (only place that constructs adapters)
       ├─ commands/*             (orchestration, one command = one operation)
       ├─ domain/*               (pure rules and contracts)
       └─ infrastructure/*       (Git, HTTP, PGlite, process, filesystem)
```

## Boundaries

| Module | Owns | Depends on |
|---|---|---|
| `core/` | Errors, exit codes, option parsing, JSON envelopes, environment/paths, color decisions | nothing |
| `domain/skills` | skill metadata, the checks each skill ships, deterministic routing | skill repository contract |
| `domain/evaluation` | metric extraction, threshold gates | nothing |
| `domain/review` | manifest rules | nothing |
| `domain/audit` | tool-call approval ordering | nothing |
| `domain/handoff` | report model, redaction, capture contract | Git contract, model contract |
| `domain/memory` | record validation, lexical ranking, bounded recall | memory repository contract |
| `domain/guardrails` | deterministic policy and verdict semantics | Git contract, model contract |
| `domain/gate` | gate config validation, path globs, mode and file selection, finding normalization | nothing |
| `domain/create` | project detection, architecture fit, config/answer validation, template rendering, hook settings merge, write planning and preflight | template/file ports, catalog |
| `domain/plan` | checked-plan parsing, briefs, guard config/cadence, deterministic drift rules, hook responses/state, optional semantic judge, proof outcomes | plan checker skill (process), model provider |
| `domain/delegation` | task assembly, quota signals, recovery contract | process contract, handoff |
| `infrastructure/` | concrete Git CLI, HTTP providers, process spawn, PGlite, files | domain contracts |
| `commands/` | argument validation, adapter calls, output and exit codes | domain + core contracts |
| `terminal/` | interactive shell, pickers, completion, history, cancellation, spinner | command dispatcher, skill catalog |
| `app/` | wiring and top-level dispatch | every layer above |

## Lifecycle invariants

- A command opens PGlite and its per-checkout lock for one operation and closes
  both in `finally`. Semantic recall releases the database and lock **before**
  an external model call.
- The memory lock is a directory created atomically. It is shared by the CLI,
  the prompt hook, and the MCP server, and is never removed by a process that
  did not create it.
- A handoff is captured before a recovery checkpoint is written. Checkpoints are
  written with a temporary file plus rename so a crash cannot leave a partial
  report.
- Credentials are read from the environment by name at the point of use. They
  are never stored in options, reports, audit records, or prompts.
- Model requests receive redacted text. Deterministic credential detection runs
  before any model classification.
- Skill checks run as `python3 <script> <args>` without a shell. The script path
  comes from the bundled index and is resolved inside the skill root; a path that
  escapes it is rejected. The tool's exit code is returned unchanged.
- Color is decoration only. It is decided once per stream from the TTY state,
  `NO_COLOR`, `FORCE_COLOR`, `TERM` and `--no-color`/`--color`; `--json` output is
  never colored.
- Cancellation propagates as an `AbortSignal` to Git, HTTP, and child processes;
  interrupted commands exit `130`.
