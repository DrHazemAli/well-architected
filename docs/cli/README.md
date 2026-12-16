# wa CLI

`wa` is an installable TypeScript application. It runs on Node.js 22 or later from
any project directory and includes the skill library. Git is needed for handoffs,
the gate, checked-plan changed-file scope and the default internal-leak manifest lookup.
Delegation uses a supported coding agent executable and its existing sign-in.

## Install from the checkout

```bash
npm ci
npm run build
npm pack --workspace @well-architected/core --pack-destination .
npm pack --workspace well-architected-cli --pack-destination .
npm install -g ./well-architected-core-1.0.2.tgz ./well-architected-cli-1.0.2.tgz
wa --version
```

To uninstall, run `npm uninstall -g well-architected-cli`.

## Terminal and scripting

Run `wa` with no arguments in a terminal to open the interactive prompt:

```text
◆ well-architected wa 1.0.2
  143 skills · 63 checks · 14 categories
  /path/to/project

  Describe a task to find skills, or type / and press Tab for commands.
  /skills · /check · /help · Ctrl+C cancels · Ctrl+D exits

wa › retry storms between services
✓ Best match
  1  resilience-patterns  software-engineering  1 check
  ...
wa › 1                  # opens skill 1 from the last list
wa › /check             # pick a skill with checks, then type its arguments
```

| At the prompt | What it does |
|---|---|
| plain text | Ranks skills for the task and numbers them. A vague request such as "build me an app" puts `requirements-clarification` first. |
| a number | Opens that row of the last list (`wa skills show`). |
| `/skills [words]` | Picker over every skill, filtered by the words. |
| `/categories` | Picker over categories, then over the skills in the one you choose. |
| `/show <skill>` | Description, tags, file and the checks the skill ships. |
| `/check [skill] [check] [args]` | Runs a skill's check, asking for whatever you left out; ends with ✓ passed, ✗ failed or ! rejected input. |
| `/<command> ...` | Any `wa` command, for example `/handoff --output HANDOFF.md`. |
| `/help`, `/clear`, `/exit` | Help, clear the screen, leave. Plain `exit` and `quit` also leave, as does Ctrl+D. |

`wa exit` is a direct command that returns `0`, so scripts and wrappers can use
the same word as the prompt.

In a picker, type a number to choose, words to narrow the list, or press Enter to
cancel. Tab completes commands, skill names, check ids, `--category` values and
flags. Arrow keys browse session history, and Ctrl+C cancels the running command or
question without leaving the prompt. Set `WA_NO_MOTION=1` for static progress.

Output is in color when it goes to a terminal. Color is off when `NO_COLOR` is set
to any non-empty value, when `TERM=dumb`, or with `--no-color` before the command
(`wa --no-color check list`). `FORCE_COLOR=1` or `--color` turns it on for a pipe.
`--json` output is never colored. Status words (`PASS`, `FAIL`, `✓`, `✗`) are always
written as text, so nothing depends on color.

Run direct commands from a coding agent or script. Use `--help` for arguments and
`--json` for a versioned report on stdout. Diagnostics go to stderr.

| Exit code | Meaning |
|---|---|
| `0` | Success. Routing also uses zero for `ambiguous` and `no-match`. |
| `1` | A check or backend failed. Handoff can return a usable offline report. |
| `2` | Invalid command, input, or unreadable artifact. |
| `130` | Interrupted command. |

A command group without a subcommand, such as `wa memory`, prints its
subcommands and exits `2`. Use `wa memory --help` for help and exit `0`.

```bash
wa skills route "Design an OpenAPI REST contract" --json
wa skills list --category cloud/microsoft --json
wa create my-app --yes --json
wa plan check --all --json
wa backends --json
```

Open the candidate’s `local_path` to read the bundled `SKILL.md`. The `path` field
identifies the source file relative to the Well Architected repository.

## Create a project

`wa create [name]` scaffolds a new project or adds docs, config and hooks to an existing one.
The full guide is [`docs/cli/create.md`](create.md).

```bash
wa create my-app --framework next --architecture modular-monolith --yes --json
wa create --dir . --agents-md append
wa create my-app --yes --hooks secret,risky,format,leak,gate,plan --team-size 8
```

Interactive runs ask for the project choices and confirm before writing. `--yes` uses defaults
without prompts, and `--json` writes only the versioned report to stdout. Detection reads
`package.json`, `tsconfig.json`, Python manifests, `.csproj` and `go.mod` and records evidence;
existing detected projects never get new framework boilerplate. Collisions are skipped unless
`--force`; `AGENTS.md` create conflicts fail before any write, while `append` is marker-idempotent.
Selected hooks copy only their scripts, merge `.claude/settings.json` without replacing existing
entries, and generate `.well-architected/gate.yaml`, `.well-architected/internal-leaks.yaml` and
executable `.githooks/pre-commit` when requested.

## Brief a skill instead of reading all of it

A full `SKILL.md` runs to a few thousand tokens; the largest is close to nine
thousand. `wa skills brief` prints the description plus the sections that change
a decision, within a budget, so an agent gets the judgment without the examples
and tool-specific detail it does not need yet.

```bash
wa skills brief resilience-patterns                  # about 1,200 tokens
wa skills brief live-db-deleted-rows-recovery --budget 2500
wa skills brief api-design --json                    # sections, tokens and markdown
```

Sections are chosen by value: when to use it, when not to, the decision guide or
table, the checklist, verification, core principles, the workflow, then sharp
edges. Nothing is cut in half, so a checklist or a numbered workflow stays
usable. Skills written as long chapters instead of the section template are read
from the top, and when only a short overview fits, the next chapter is included
whole. The header comment records the skill, the token estimate, the number of
sections kept and the path to the full file, and `--json` returns `tokens`,
`full_tokens`, `sections` and `omitted_sections`.

## Skill checks

Skills can ship deterministic checks: Python 3.9+ scripts that read your files
as text, never run your code, never use the network or the clock, and always give
the same answer for the same input. The `reuse-scan` check reads `pyproject.toml`
with `tomllib`, so that one needs Python 3.11 or later. `wa` lists and runs them from any directory;
file arguments are read relative to where you run `wa`.

```bash
wa check list                                  # every check, with its usage line
wa check list --skill schema-migrations --json
wa check plan "retry storms between services"  # route, then the checks to run
wa skills show concurrency                     # the skill plus its checks
wa check run resilience-patterns retry-budget -- chain.yaml
wa check run schema-migrations migration-lint --json -- --dialect postgres migrations/
```

`wa check plan` routes the task and prints a ready command for every check the
best skills ship, so an agent can verify in one step instead of searching for
check ids. `--json` returns the same commands as a list.

Arguments after `--` go to the tool unchanged. `--json` asks the tool for its
report, `{"schema_version": 1, "tool": "<check id>", "ok": <bool>, ...}`, where `ok`
is true exactly when the exit code is `0`. `wa check run` passes the tool's exit
code through: `0` pass, `1` a gate failed, `2` invalid input. An unknown skill or
check also exits `2`.

The interpreter is `python3` (`python` on Windows). Set `WA_PYTHON` or pass
`--python <path>` to use another one. Checks that read YAML need PyYAML.

## Gate

`wa gate` runs the deterministic checks configured for a repository at three moments: on every commit, against a branch diff, or over an explicit scope. The full guide is [`docs/cli/gate.md`](gate.md); the check contract is [`docs/tools/checks.md`](../tools/checks.md).

```bash
wa gate init --mode scope
wa gate check --mode commit
wa gate check --mode branch --base origin/main --json
wa gate check --mode scope --path db/migrations
```

| Mode | File scope | Typical wiring |
|---|---|---|
| `commit` | Staged, unstaged and untracked files | `.husky/pre-commit` or `.git/hooks/pre-commit` |
| `branch` | `base...HEAD` plus working changes | pre-push, CI |
| `scope` | `--path`, config `paths`, or every tracked file | deliberate local run |

`wa gate init` writes `.well-architected/gate.yaml`. The config lists deterministic checks with optional `paths`, `args`, `files`, `modes` and `timeout_ms`, and optional runtime `smoke` entries with `command`, `expect_stdout`, `paths`, `modes` and `timeout_ms`. A check runs only when a scoped file matches its paths. Every check receives `--json`, and the gate normalizes each finding to `rule`, `locator`, `severity` and `message`.

| Flag | Meaning |
|---|---|
| `--mode commit\|branch\|scope` | Override the configured mode |
| `--base REF` | Base for branch mode; defaults to config `base`, then `origin/main`, then `main` |
| `--path PATH` | Scope root or glob for scope mode; repeatable |
| `--config FILE` | Use another gate config |
| `--python PATH` | Python interpreter for checks |
| `--json` | Write a versioned report on stdout |

Exit `0` passes (or no files are in scope), `1` means a check or smoke entry failed, and `2` is invalid config or input. The JSON report contains `mode`, `base`, `files`, per-check `status`, `exitCode` and `findings`, per-smoke `status` and `problems`, and a `summary` with counts.

## Leaks

`wa leaks` scans build outputs, source maps, responses and logs for project-scoped internal material. The manifest and runtime guide is [`docs/cli/leaks.md`](leaks.md).

```bash
wa leaks init
wa leaks scan dist response.json --json
wa leaks scan build --manifest ./internal-leaks.yaml --exclude '**/*.map'
```

`wa leaks init` writes `.well-architected/internal-leaks.yaml` at the Git root (or `--output FILE`). `wa leaks scan <path...>` reads that manifest by default and accepts files, directories or `-` for stdin.

| Flag | Meaning |
|---|---|
| `--manifest FILE` | Use another internal-leak manifest |
| `--max-findings N` | Fail when findings exceed `N` (default `0`) |
| `--exclude GLOB` | Skip matching paths; repeatable |
| `--python PATH` | Python interpreter for the scanner |
| `--json` | Print the versioned JSON report |

Exit `0` passes, `1` means findings exceeded the threshold, and `2` is invalid input or a missing or invalid manifest. Every finding carries a `rule`, `locator`, `severity` and masked `message`. Match values are never printed. Inline suppressions need `internal-leak-scan: allow reason=<why>`; manifest `allow` entries need a reason.

The optional edit hook `hooks/scripts/internal_leak_guard.py` blocks writes containing internal material when a manifest exists. Enable it with the opt-in `internal-leaks` Claude Code marketplace plugin (`/plugin install internal-leaks@well-architected`) or the settings entry from [`hooks/internal-leaks.json`](../../hooks/internal-leaks.json); it is inert without `.well-architected/internal-leaks.yaml`.

## Plan contracts and drift guard

`wa plan` binds a multi-step task to the project's architecture, lifecycle stage, hard constraints,
verifications and proofs. The full guide is [`docs/cli/plan.md`](plan.md).

```bash
wa plan init orders-idempotency --objective "Make order creation idempotent"
wa plan brief orders-idempotency
wa plan verify orders-idempotency
wa plan check orders-idempotency
wa plan check --all --json
```

`wa plan verify` runs command verifications and captures proof artifacts with hashes and a plan
fingerprint; `wa plan check` rejects undeclared changed files, stale proofs, missing hard-constraint
or lifecycle evidence and architecture mismatches. The optional `plan-guard` hook injects the plan
at session start/subagents/prompts, blocks out-of-plan edits before they run, preserves the plan
through compaction, judges drift at a configurable cadence (deterministic plus optional semantic
judge) and blocks unproven completion. It is enabled by `wa create` through the `plan` hook.

## Evaluate, review, and audit

```bash
wa agent evaluate results.json thresholds.yaml --json
wa agent review agent.json --json
wa agent audit agent.json trace.jsonl --json
```

**Evaluate.** Results may be a metric map, a `{"metrics": {...}}` wrapper, or an
array of metric objects. For an array, the gate averages numeric values for each
metric. Rules map metric names to `min`, `max`, or both. Metrics are required by
default.

```yaml
groundedness: {min: 4.0}
latency_p95_ms: {max: 2500, required: false}
```

**Review.** Use a JSON manifest with `schema_version: 1` and string fields
`name`, `purpose`, `owner`, `model`, `instructions`, and `runbook`.
Set `evaluation_coverage` to include `quality` and `safety`.
List allowed `tools`. Each tool needs a unique `name` and an `effect` of
`read`, `write`, or `external_write`. Set `requires_approval: true` for
write tools. Tool-using agents also need `tool-use` evaluation coverage,
`trace_tool_calls: true`, and a positive `max_tool_calls`.

**Audit.** Each line is a JSON event. Every event needs an `event`, `run_id`,
`call_id`, and `tool`. A `tool_approval` event adds a `decision` of `approved`
or `denied`. An approval must precede the corresponding `tool_call`.

```jsonl
{"event":"tool_approval","run_id":"r1","call_id":"c1","tool":"write-file","decision":"approved"}
{"event":"tool_call","run_id":"r1","call_id":"c1","tool":"write-file"}
```

## Handoff

```bash
wa handoff --note "Recheck rollback before deploying" -o HANDOFF.md
wa handoff --base main --backend codex -o HANDOFF.md
wa handoff --backend openai-compatible --api-base http://127.0.0.1:11434/v1 --model my-model --json
```

The default offline report captures recent commits, Git status, staged and unstaged
patches up to 32 KB each, and untracked paths. The default baseline is the locally
tracked upstream merge base, or `HEAD`. Override it with `--base`. Use `--repo` to
point at another checkout, `--note-file -` for piped context, and `--force` to
replace an existing output file.

Choose `codex`, `claude`, or `openai-compatible` for a model-generated summary.
The model receives the captured changes and your notes. Common credential patterns
are redacted. Use the offline backend to keep the captured content on your machine.
If the chosen backend fails, `wa` writes the offline report and exits `1`.

Use `WA_HANDOFF_BACKEND`, `WA_HANDOFF_MODEL`, or `WA_API_BASE_URL` to configure the
utility backend. Set `WA_API_KEY` for custom endpoints. The default OpenAI endpoint
also accepts `OPENAI_API_KEY`. Custom endpoints use HTTPS or loopback HTTP.

## Delegation and quota recovery

```bash
wa delegate --agent codex "Review the current changes" --json
wa delegate --agent claude --write --handoff HANDOFF.md "Continue the implementation"
wa delegate --agent claude --fallback-agent codex "Finish the migration" --json
```

Delegation is read-only by default. Pass `--write` to enable project edits.
`WA_DELEGATE_AGENT` sets your default. Use `--task-file -` or a task argument of
`-` to read from stdin. Both adapters use the installed client's command-line
interface and permissions.

`--handoff-on-limit` saves an offline checkpoint when an agent launched by `wa`
reports a usage limit. `--fallback-agent` also runs the original task with a
different agent, using the saved handoff as context. This applies to the delegated
run. Save a manual checkpoint with `wa handoff` from another terminal whenever
you need one. Checkpoints are under `$XDG_STATE_HOME/wa/recovery`, defaulting to
`~/.local/state/wa/recovery`.

- [Codex non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode)
- [Claude Code programmatic usage](https://code.claude.com/docs/en/headless)

### Checkpoint an existing Claude Code session

To use the lifecycle hooks, merge these entries into your project's Claude Code
settings. Replace `/absolute/path/to/wa` with the installed path from `command -v wa`.
If you already have a status line command, pass a copy of its input to the usage
handler from that command.

```json
{
  "hooks": {
    "StopFailure": [
      {
        "matcher": "rate_limit",
        "hooks": [
          {
            "type": "command",
            "command": "\"/absolute/path/to/wa\" lifecycle claude-stop --fallback-agent codex",
            "async": true,
            "timeout": 660
          }
        ]
      }
    ]
  },
  "statusLine": {
    "type": "command",
    "command": "\"/absolute/path/to/wa\" lifecycle claude-usage --threshold 90"
  }
}
```

The usage handler checkpoints once per session and reported five-hour reset
window. The stop handler checkpoints once per session and can continue with Codex
if it can recover a user request from the transcript. Omit `--fallback-agent` to
save only a checkpoint. Hook-based continuation is read-only unless you add
`--write` to the stop handler. When a fallback runs, its result is saved beside
the handoff as `result.json`.

- [Claude Code StopFailure events](https://code.claude.com/docs/en/hooks#stopfailure)
- [Claude Code status line inputs](https://code.claude.com/docs/en/statusline)

## Project memory

Memory is opt-in per Git checkout. PGlite is installed as a dependency of `wa`,
and `wa memory init` creates the database on first use. Commands open it for
a single operation and release it after closing. There is no background service.
Each checkout, including a separate worktree, has its own database under
`$XDG_STATE_HOME/wa/memory` or `~/.local/state/wa/memory`.

```bash
wa memory init
wa memory add "Keep the old auth path during rollout" --kind decision \
  --body docs/adr/auth-rollout.md --source docs/adr/auth-rollout.md
wa memory search "auth rollback" --json
wa memory get <id>
wa memory forget <id>
```

Once enabled, `wa handoff` records short operator notes and summary with the current
Git revision. It keeps captured patches in the handoff artifact. An explicit
`--semantic` reranks a bounded set of candidates with the selected model and
falls back to lexical search if the model fails. This mode sends the query and
short candidate excerpts to that provider. Retrieved records are evidence that
agents should check against the current project.

The project lock is shared by CLI, MCP, and hook processes. If a crash leaves a
lock behind, close all commands using the project before removing the empty lock
directory named by the error.

### Local MCP

Configure the agent's MCP client to launch `wa mcp --repo /absolute/project/path`
as a stdio server. It exposes read-only `memory_search` and `memory_get` tools
for that checkout. The server uses lexical search by default. Add `--semantic` and
provider options when you want model reranking.

### Configuring models and credentials

Use `--provider` for semantic recall and guardrails, or `--backend` for handoff.
Choose your model with `--model` or `WA_MODEL`. Set `WA_MODEL_PROVIDER` to
select a default provider for recall and guardrails. `--api-base` overrides the endpoint.
`--key-env` or `WA_MODEL_KEY_ENV` names any environment variable you manage.

| Provider | Default credential |
|---|---|
| `openai` | `OPENAI_API_KEY` |
| `openrouter` | `OPENROUTER_API_KEY` |
| `azure` | `AZURE_OPENAI_API_KEY`. Supply `AZURE_OPENAI_ENDPOINT` and use the deployment name as the model. |
| `vercel` | `AI_GATEWAY_API_KEY` for Vercel AI Gateway. |
| `anthropic` | `ANTHROPIC_API_KEY` |
| `openai-compatible` | `WA_API_KEY`. Loopback can run without a key. |
| `codex`, `claude` | The installed client's sign-in. |
| `agent` | A trusted installed executable or wrapper set with `WA_MODEL_AGENT_COMMAND`. |

The `agent` provider reads the prompt from stdin and writes its answer to stdout.
Set `WA_MODEL_AGENT_ARGS` to a JSON array of arguments. `wa` invokes the executable
without a shell from a temporary directory. Use a wrapper that configures the
installed agent's tool permissions and non-interactive mode.

```bash
wa memory search "auth rollback" --semantic --provider openrouter \
  --model <model-id> --key-env MY_OPENROUTER_KEY --json
wa handoff --backend anthropic --model <model-id> --key-env MY_ANTHROPIC_KEY
```

### Shared configuration and usage accounting

Store non-secret model and pricing settings in the user configuration at
`$XDG_CONFIG_HOME/wa/config.yaml` (or `~/.config/wa/config.yaml`) or in a
project at `.well-architected/config.yaml`. Nested project mappings override
user mappings. Literal credentials and unknown sections or keys are rejected.

```bash
wa config set models.provider openai --scope user
wa config agent --model gpt-4o-mini --api-base https://api.openai.com/v1
wa config pricing set gpt-4o-mini --input 0.15 --output 0.60 --cache-read 0.075
wa config show --scope effective --json
wa config validate
wa config pricing --json
```

Pricing rates are USD per million tokens; omitted cache rates fall back to the
input rate. Successful model calls are recorded in the central JSONL usage
ledger at `${XDG_STATE_HOME:-~/.local/state}/wa/usage/ledger.jsonl` with token
counts, matched pricing model, pricing source (`config`, `provider`, or
`unpriced`), and calculated cost. Failed model calls append no usage entry.

## Decision guardrails

`wa guard check` consumes a proposed action as JSON with `tool` and `input`.
It checks configured denied tools and known credential patterns first. Deny
tools with `--deny-tool NAME` (repeatable, trailing `*` matches a prefix) or
with the comma-separated `WA_GUARD_DENIED_TOOLS` environment variable. With a
provider configured, it can also classify scope drift, potential leaks, and
risky actions. Pin the approved PRD or plan with `--plan` and `--plan-ref`. The
guard returns the resolved Git revision and asks the model to cite the plan for
scope denials. Other model denials require review. Use `--audit-log` for a local
JSON Lines record of verdicts and revisions. The log omits raw tool input.

```bash
printf '%s\n' '{"tool":"Write","input":{"file_path":"src/auth.ts"}}' |
  wa guard check - --plan docs/approved-plan.md --plan-ref <approved-commit> \
    --provider openai --model <model-id> --json
```

Report-only mode is the default. Add `--enforce` to make a deny or review exit
with code 1. With Claude Code or Codex, configure these commands as synchronous
hooks using an absolute executable and checkout path.

| Event | Command |
|---|---|
| `UserPromptSubmit` | `wa memory prompt-hook --repo /absolute/project/path` |
| Claude Code `PreToolUse` | `wa guard pre-tool --client claude --repo /absolute/project/path --plan docs/approved-plan.md --plan-ref <approved-commit> --enforce` |
| Codex `PreToolUse` | `wa guard pre-tool --client codex --repo /absolute/project/path --plan docs/approved-plan.md --plan-ref <approved-commit> --enforce` |

Use `--semantic` on the prompt hook to enable model reranking. The hook adds
context when it finds records. Add `--stop-on-deny` to the enforcing Claude Code
hook to request ending the current turn and deny the action. Codex's current
`PreToolUse` contract supports denial of the action. In enforcement mode it
denies review-required calls for manual review, since `ask` is unsupported.
Diagnostic failures in the guard hook produce a review verdict.

- [Claude Code hook configuration](https://code.claude.com/docs/en/hooks)
- [Codex hook configuration](https://learn.chatgpt.com/docs/hooks)

## Repository Wiki

`wa wiki` builds repository-level Wiki documentation from native source
analyzers and dependency graphs. It supports Python, JavaScript/TypeScript,
Vue, Java, C#, Kotlin, C/C++, Go, Rust, Scala, Ruby, PHP, Dart, Zig and Lean;
artifact analysis for manifests, build files, CI, containers, packaging,
schemas and configuration; hierarchical or flat module layouts; deterministic
offline fallback or configured model providers; MCP workspace tooling for
IDE-driven documentation; incremental `--update` runs with change reports and
module-tree repair; Mermaid validation/repair; a static HTML viewer; and
Backstage TechDocs export.

```bash
wa wiki generate --output .well-architected/wiki --json
wa wiki generate --update --json
wa wiki generate --update --compare-to main --update-rung 3b --json
wa wiki generate --layout flat --language ja --cluster-model <cluster-model> --artifacts --github-pages --json
wa wiki analyze --json
wa wiki techdocs .well-architected/wiki techdocs --site-name "My Docs" \
  --repo-url git@github.com:acme/shop.git
wa wiki mcp
```

`wa wiki generate` writes `overview.md`, module pages, `module_tree.json`,
`first_module_tree.json`, `metadata.json`, `update_record.json` after updates,
and `temp/dependency_graphs/*_dependency_graph.json` plus
`temp/reference_index.json`. The default output directory is
`.well-architected/wiki`; project configuration may set
`wiki.output_dir`, `wiki.layout`, `wiki.language`, `wiki.cluster_model`,
`wiki.artifacts`, `wiki.include`, `wiki.exclude` and clustering/update
thresholds. Clustering model calls and their usage are recorded separately
from page-generation calls. Incremental
updates cannot switch documentation language; rerun without `--update` to
regenerate in a new language.
