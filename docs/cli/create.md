# `wa create` — project scaffolding

`wa create [name]` scaffolds a new project or adds well-architected docs, configuration and hooks
to an existing project. It detects the stack before asking questions or applying defaults, renders
bundled template assets, validates every instruction before writing anything, and reports each file
action. It never commits, installs Git hooks or overwrites existing files unless you pass `--force`.

## Quick start

Interactive in a terminal:

```text
$ wa create my-app
Project name [my-app]:
Description [my-app project]:
Team size [2]: 8
Language [typescript] (typescript, javascript, python, dotnet, go):
Framework [plain] (next, vite, express, nest, plain): next
Independent scaling, release or data ownership? (y/N) y
Event-driven core? (y/N) n
Regulatory or blast-radius isolation? (y/N) n
Operational maturity for tracing, contract tests and on-call? (y/N) y
Architecture [microservices] (modular-monolith|layered|microservices|event-driven|web-queue-worker|auto):
Compliance [none] (none|regulated):
Hooks [secret,risky,format,leak,gate,plan] (comma-separated or none):
AGENTS.md [create] (create|append|none):
Create my-app in my-app (20 files). Write files? [y/N] y
Created my-app in my-app (20 files written).
```

Non-interactive scripting:

```bash
wa create my-app --yes --json
wa create my-app --language typescript --framework next --architecture modular-monolith \
  --compliance regulated --team-size 8 --hooks secret,risky,format,leak,gate,plan --yes --json
wa create --dir . --agents-md append --yes --json
wa create my-app --config wa-create.yaml --yes
```

`--json` prints only the versioned JSON report on stdout and never prompts. `--yes` uses defaults
and skips prompts and confirmation. When stdin/stdout are not a TTY, `wa create` is non-interactive
even without `--yes`/`--json`: omitted values resolve deterministically from config, detection and
defaults, and it never waits on stdin. Interactive prompts run only on a real TTY or through the
interactive `wa` shell, which supplies its own readline-backed prompt port; `create` is a streaming
command so the shell spinner does not interleave with output.

Ctrl+C during prompts exits `130`; EOF or declining confirmation cancels with exit `2`. Neither
writes any file.

## Flags and config

| Flag | Meaning |
|---|---|
| `[name]` | Optional project name; when `--dir .` is used the name is derived from the detected package/project name, then the directory basename. |
| `--description TEXT` | Project description for README and metadata. |
| `--team-size N` | Team size (integer ≥ 1) used by architecture fit. Default `2`. |
| `--language NAME` | `typescript`, `javascript`, `python`, `dotnet` or `go`. |
| `--framework NAME` | Framework compatible with the language. A framework flag implies its language when `--language` is omitted. |
| `--architecture NAME` | `modular-monolith`, `layered`, `microservices`, `event-driven`, `web-queue-worker` or `auto`. Explicit choices record `Selected by the user.` |
| `--compliance MODE` | `none` or `regulated`. Default `none`. |
| `--hooks LIST` | Comma-separated and/or repeatable: `secret`, `risky`, `format`, `leak`, `gate`, `plan` or `none`. Default all six. `none` cannot be combined with other hooks. |
| `--agents-md MODE` | `create`, `append` or `none`. Default `append` when `AGENTS.md` exists, otherwise `create`. |
| `--dir PATH` | Target directory. Defaults to `name`, or the current directory when no name is given. |
| `--services` | Fit: independent scaling, release or data ownership. |
| `--events` | Fit: event-driven core. |
| `--isolation` | Fit: regulatory or blast-radius isolation. |
| `--ops` | Fit: operational maturity for tracing, contract tests and on-call. |
| `--config FILE` | Read defaults from JSON/YAML (flags override config). |
| `--force` | Update planned existing non-AGENTS/settings files; allows `--agents-md create` to replace AGENTS.md. |
| `--yes` | Skip prompts and confirmation. |
| `--json` | Print only the versioned JSON report on stdout; never prompt. |

### Config file schema (recommended and included)

`--config FILE` is a flat JSON or YAML mapping. Flags override config; config overrides detection
and defaults. Boolean fit flags accept explicit false forms such as `--services=false` and
`--ops=false`, and those override `true` values from config. Unknown keys fail with exit `2` before
any inspection writes. Allowed keys:

`name`, `dir`, `description`, `team_size`, `language`, `framework`, `architecture`,
`compliance`, `hooks`, `agents_md`, `services`, `events`, `isolation`, `ops`.

```yaml
# wa-create.yaml
description: Billing API
team_size: 8
language: python
framework: fastapi
architecture: auto
compliance: regulated
hooks: [secret, risky, format, leak, gate, plan]
agents_md: append
ops: true
```

`force`, `yes`, `json` and `config` are not config keys.

## Detection and evidence

Detection runs before defaults and questions, reads manifests, and records evidence. It never walks
`node_modules`, `.git`, `dist`, `build`, `.venv`, `venv`, `__pycache__`, `.next`, `coverage`,
`target`, `bin`, `obj` or `out`, and ignores hidden directories such as `.claude` as source signals.

| Language | Signals | Framework rules |
|---|---|---|
| TypeScript / JavaScript | `package.json` dependencies/devDependencies, `tsconfig.json`, `typescript` dependency, `.ts/.tsx/.mts/.cts` vs `.js/.jsx/.mjs/.cjs` source | Priority `next > @nestjs/core > vite > express > plain`. TypeScript when `tsconfig.json`, `typescript` dependency or TS source exists; otherwise JavaScript. |
| Python | `pyproject.toml`, `requirements*.txt`, `manage.py`, `.py` source | `manage.py` or dependency token → `django`; otherwise priority `django > fastapi > flask > plain`. |
| .NET / C# | `*.csproj`, `*.sln`, `*.razor`, `.cs` source | `Microsoft.NET.Sdk.Web` → `aspnet-core`; `Microsoft.NET.Sdk.Razor`/`BlazorWebAssembly` or `*.razor` → `blazor`; otherwise `console`. |
| Go | `go.mod`, `.go` source | `standard`. |

Fallbacks from source extensions apply when no manifest exists. If multiple languages are present,
manifest signals win over source-only signals and ties break deterministically by language name.
Evidence is returned as strings such as `package.json: dependency next` and `tsconfig.json:
TypeScript config`. Project/package name comes from `package.json name`, `pyproject.toml name`,
`.csproj` `<AssemblyName>`/filename, `go.mod` module basename, then the directory basename.

Existing detected projects keep detected defaults (unless flags/config override them). New empty
projects use the default framework for the selected language (`plain`, `plain`, `plain`, `console`,
`standard`), or the flags you pass. `framework_source` records `detected`, `flag`, `selected`
(interactive override) or `default`. Existing detected projects never get framework or architecture
skeleton files added or patched.

## Architecture fit decision table

`auto` or an omitted architecture uses this exact first-match precedence. Explicit non-`auto`
architecture from a flag, config file or interactive choice records exactly `Selected by the user.`

| Precedence | Condition | Architecture | Reason |
|---:|---|---|---|
| 1 | `(services || isolation) && ops && team_size >= 8` | `microservices` | `Selected automatically: independent scaling, release or data ownership, or isolation needs, with a team of at least 8 and operational maturity for tracing, contract tests and on-call.` |
| 2 | `events && ops` | `event-driven` | `Selected automatically: an event-driven core plus operational maturity for tracing, contract tests and on-call.` |
| 3 | `events && !ops` | `web-queue-worker` | `Selected automatically: event/queue needs without operational maturity, so a queue and workers are used instead of an event-driven platform.` |
| 4 | `isolation` | `modular-monolith` | `Selected automatically: isolation needs enforced module and data boundaries now, with extraction only when team size and operational maturity justify it.` |
| 5 | `team_size <= 5 && !services && !events && !isolation` | `layered` | `Selected automatically: a small team and no distributed or isolation constraints fit a layered application.` |
| 6 | default | `modular-monolith` | `Selected automatically: multiple capabilities fit one deployable with module boundaries; extract services when ownership and operational maturity justify it.` |

Precedence examples: all fit flags with `ops` and team 8 → `microservices`; services + ops + team 7
→ `modular-monolith` (precedence 1 false because team < 8; precedence 5 false because services);
events without ops → `web-queue-worker`; isolation without ops (or team < 8) →
`modular-monolith`; team ≤ 5 with no fit flags → `layered`; team > 5 with no fit flags →
`modular-monolith`.

## Generated files and preservation

Document, policy, note and skeleton text lives under [`templates/project/`](../../templates/project/).
TypeScript holds catalogs, deterministic architecture selection and reasons, and rendering; template
and manifest content is not embedded as source blobs in TypeScript.

For a new project:

- `README.md`, `AGENTS.md`, `docs/cookbook.md`, `docs/adr/0001-architecture-choice.md`,
  `.gitignore`
- `.well-architected/project.yaml`, `.well-architected/policies.yaml`
- a minimal framework entry point from `templates/project/frameworks/<language>/<framework>/`
- architecture directories with tiny README notes from
  `templates/project/architectures/<architecture>/`
- selected hook scripts under `.claude/hooks/`, merged `.claude/settings.json`
- when leak is selected: `.well-architected/internal-leaks.yaml`
- when gate is selected: `.well-architected/gate.yaml` and executable `.githooks/pre-commit` (0755)

For an existing detected project, only documents, configs, hooks and `AGENTS.md` are planned.
Framework and architecture skeleton files are omitted entirely; existing source is untouched.

Collision rules are uniform for new and existing target directories:

- Planned files that already exist are `skipped` unless `--force`.
- `--force` updates planned existing non-AGENTS/settings files.
- `AGENTS.md`: `create` on an existing file without `--force` fails with exit `2` before any write
  (with `--force` it updates); `append` inserts a marker-bounded block and a second append skips
  idempotently; `none` skips `AGENTS.md`.
- `.claude/settings.json` always merges and deduplicates (never replaces); merged unchanged files
  report `skipped`, new report `created`, changed report `updated`.
- Any preflight failure (invalid flags/config, unsafe paths, malformed template/manifest, malformed
  settings, AGENTS conflict, invalid rendered gate/leak YAML) exits `2` with zero writes.

Preflight runs before any write and checks answers, template manifest and placeholders, rendered
gate config against `parseGateConfig`, rendered leak manifest rules, path safety, settings JSON and
collisions. All files use async writes; `.githooks/pre-commit` is created but `git config
core.hooksPath .githooks` is never run for you—the report lists it in `next_steps`.

## Hooks and settings

Selected hooks copy only their scripts:

| Hook | Scripts copied to `.claude/hooks/` | Settings source |
|---|---|---|
| `secret` | `secret_scan.py` | `hooks/guardrails.json` |
| `risky` | `block_risky_commands.py` | `hooks/guardrails.json` |
| `format` | `format_on_edit.py` | `hooks/guardrails.json` |
| `leak` | `internal_leak_guard.py` and sibling `internal_leak_scan.py` | `hooks/internal-leaks.json` |
| `gate` | none | none (generates gate config and pre-commit script) |
| `plan` | `plan_guard.py` | `hooks/plan-guard.json` (requires the `wa` CLI; inert until a checked plan exists) |

Settings entries keep the events, matchers and timeouts from those JSON files, with commands rewritten
to `$CLAUDE_PROJECT_DIR/.claude/hooks/<script>`. Merge preserves every existing top-level key and
hook entry and never duplicates an already present generated command. The copied leak guard imports
its sibling `internal_leak_scan.py` first, falling back to the repository skill script only when
running from the repo itself. The copied `plan_guard.py` forwards hook input to the `wa` CLI and is
inert until `wa plan init <id>` writes `.well-architected/plans/<id>.yaml` and the starter
`.well-architected/plan-guard.yaml`.

The generated `.well-architected/internal-leaks.yaml` is `version: 1`, has starter paths/keys/
values/patterns (values at least four characters, at least one rule), and allows its own manifest
file and generated `.claude/hooks/**` scripts so a scan of the generated project is clean. The
generated `.well-architected/gate.yaml` includes `injection-scan` with the language source globs and,
when leak is selected, `internal-leak-scan` with paths `dist/**`/`build/**`, args
`scan --manifest .well-architected/internal-leaks.yaml`, `files: true` and modes `[branch, scope]`.
It also includes `checked-plan/plan-contract` with `--root . --all` over `**/*`, so commits,
branches and scopes validate every checked plan in `.well-architected/plans/`. The generated
`AGENTS.md` and policies point multi-step work at `wa plan init`, `wa plan verify` and
`wa plan check`.

## JSON report

`--json` writes one object to stdout (diagnostics go to stderr) with relative POSIX paths:

```json
{
  "schema_version": 1,
  "tool": "create",
  "ok": true,
  "name": "my-app",
  "dir": "my-app",
  "answers": {
    "description": "my-app project",
    "team_size": 4,
    "language": "typescript",
    "framework": "next",
    "framework_source": "detected",
    "detected": true,
    "detection_evidence": ["package.json: dependency next", "tsconfig.json: TypeScript config"],
    "architecture": "modular-monolith",
    "architecture_reason": "Selected by the user.",
    "compliance": "regulated",
    "hooks": ["secret", "risky", "format", "leak", "gate", "plan"],
    "agents_md": "append"
  },
  "next_steps": ["git config core.hooksPath .githooks", "wa leaks scan . --manifest .well-architected/internal-leaks.yaml", "wa check list"],
  "files": [{ "path": "README.md", "action": "created" }]
}
```

`files[].action` is `created`, `updated`, `appended` or `skipped`. `dir` is relative to the current
directory (`.` when the target is the current directory); `files[].path` is relative to the target.

## Exit codes and cancel behaviour

| Code | Meaning |
|---|---|
| `0` | Success, including runs whose planned files were all skipped. |
| `2` | Invalid flags/config/answers, missing config, safety/preflight failure, AGENTS create conflict, malformed settings/template, or cancelled/EOF/declined confirmation (zero writes). |
| `130` | Interrupted by Ctrl+C/SIGINT during prompts (zero writes). |

Prompts close their readline interface in `finally`, remove abort listeners, and resolve EOF as
`null`; interactive test coverage includes scripted prompts, decline, EOF, abort and the shell prompt
pass-through.
