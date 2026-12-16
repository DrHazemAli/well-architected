# Checked plans and plan-drift guard

`wa plan` turns a multi-step task into a checked contract at
`.well-architected/plans/<id>.yaml`. The contract binds the work to the project's architecture,
lifecycle stage, hard constraints, verifications and proof artifacts. The same contract drives
`wa plan check`, `wa gate` and the optional plan-drift hook.

The contract is evidence and control, not proof of intent: deterministic checks validate
declarations, files, artifacts and freshness; an independent reviewer and real validation remain
necessary.

## Commands

```bash
wa plan init orders-idempotency --objective "Make order creation idempotent"
wa plan brief orders-idempotency
wa plan verify orders-idempotency
wa plan check orders-idempotency
wa plan check --all
wa plan check orders-idempotency --base origin/main --json
wa plan check orders-idempotency --fingerprint
```

| Command | Purpose |
|---|---|
| `wa plan init <id>` | Writes `.well-architected/plans/<id>.yaml` from the plan template and creates `.well-architected/plan-guard.yaml` when absent. Refuses to replace an existing plan without `--force`. |
| `wa plan brief <plan>` | Prints the task-scoped context packet: objective, definition of done, out-of-scope, architecture decisions, boundaries, constraints, lifecycle gates, verifications, files and proofs. |
| `wa plan verify <plan>` | Executes command verifications, writes proof artifacts under `.well-architected/proofs/<plan-id>/`, updates `proofs` and sets status to `verifying`, then runs the deterministic check. |
| `wa plan check <plan>` | Runs the deterministic `plan-contract` check. Without `--changed-file`, it uses Git status and optional `--base` branch changes. `--all` checks every plan under `.well-architected/plans`. `--fingerprint` prints the canonical fingerprint. |
| `wa plan guard` | Hook adapter. Reads one Claude Code hook event on stdin and emits the event's JSON or PreCompact text. |

Exit codes: `0` pass, `1` contract findings or failed verifications, `2` invalid input/config.
Proof and check output are deterministic for the same inputs; command proofs capture stdout/stderr
digests and an artifact hash, never a timestamp.

## Contract schema

A plan must contain:

- `schema_version: 1`, kebab-case `id`, `status` (`planned|implementing|verifying|closed`),
  non-empty `objective`, `definition_of_done` and `out_of_scope`;
- `architecture`: matching `style`, optional `project_config` (its `architecture` must match),
  optional `manifests`, accepted `decisions` with ADR path/rule/reason/revisit trigger,
  `boundaries` covering object/contract/authority/scope/evidence/recovery, and optional exemptions
  with owner/reason/scope/expiry;
- `lifecycle`: stage in `discover|define|architect|build|verify|release|operate|retire`, gates
  with criteria and proof evidence, architecture/performance/consistency evidence (strict stages
  reject `not-applicable`), and a retirement decision (`not-applicable` needs reason and owner;
  removing a file requires a retirement proof);
- `hard_constraints`: id, kind, statement, source, owner, enforcement and proof IDs;
- `requirements`: id, statement, source and owner;
- `verifications`: id, targets, mode (`verification|validation`), kind, stage, owner, method
  (`command|review`), exact command argv and expected exit/stdout for commands, proof ID; every
  requirement and hard constraint must be targeted;
- `files`: path, module, `change` (`add|replace|remove|keep`) and reason; changed files from Git
  must be declared, `verifying|closed` requires add/replace/keep files present and remove files
  absent;
- `proofs`: id, kind, result, artifact path, artifact sha256, plan fingerprint, observed result
  (owner for review/approval). `plan verify` writes command proof artifacts with exit code,
  command/expectation, stdout/stderr digests and fingerprint. Changing a declared file or
  verification invalidates the fingerprint, producing `stale-evidence`.

Placeholder values (`TBD`, `TODO`, `FIXME`, `REPLACE_ME`, `<...>`) fail the check. Findings are
contract v2 with `rule` and `locator`.

## Proof model

`wa plan verify` runs each `method: command` verification without a shell, compares exit code and
`stdout_contains`, writes one JSON proof artifact per verification, then re-runs `plan-contract`.
The fingerprint covers every declared file's content hash plus the plan document except `proofs`
and `status`. A proof artifact records the command, expectation, result, artifact fingerprint,
stdout/stderr SHA-256 and bounded excerpts.

What it proves:

- the declared files matched the plan fingerprint when proof was captured;
- the recorded command exited as expected in that workspace state;
- the artifact hash and proof fields have not changed;
- all paths, references, lifecycle gates and constraint/requirement traces are present.

What it does **not** prove: that the plan's architecture is right, that a command covers semantic
intent, that a manual review was honest, or that no other behavior regressed. Those need
independent review and validation evidence.

## Plan guard hook

`hooks/plan-guard.json` registers `hooks/scripts/plan_guard.py` for Claude Code. The wrapper
forwards stdin to `wa plan guard`, which uses the same plan parser and deterministic checker as
`wa plan check`. It finds the CLI from `WA_CLI`, `wa` on `PATH`, or the checkout's built
`packages/cli/dist/cli.js`; if none exists, it is inert with a stderr diagnostic.

Enabled by default in `wa create` via the `plan` hook (and available as the opt-in `plan-guard`
Claude Code marketplace plugin with `/plugin install plan-guard@well-architected`; the CLI must be
available).

| Event | Hook behavior |
|---|---|
| `SessionStart` (`startup|resume|clear|compact`) | Injects the active plan brief, decisions, constraints and current proof state as `additionalContext`. |
| `SubagentStart` | Injects the plan brief into the subagent so delegated work keeps the same contract. |
| `UserPromptSubmit` | Injects the plan brief before each prompt. |
| `PreToolUse` (`Edit|Write|MultiEdit|NotebookEdit|Bash`) | Blocks (`deny`/`ask`/`warn` per config) undeclared files, protected paths, edits to retired paths, undeclared dependency changes and test deletion. Does not auto-allow tool calls; emits a decision only on a finding. |
| `PostToolBatch` | Runs deterministic drift checks on the batch/working tree (or every N batches); optional semantic judge on signal/interval. Can warn or stop the agentic loop. |
| `Stop` / `SubagentStop` | Per-turn/subagent check. Blocks with a concrete reason when the plan has findings, stale proofs, or the turn claims completion while the plan is not verified. Respects `stop_hook_active` and `max_blocks_per_prompt` to avoid loops. |
| `TaskCompleted` | Blocks marking a task complete while the plan is not verified/current (configurable). |
| `PreCompact` | Prints plan-preservation instructions to stdout so they survive compaction; can block on unresolved drift when enabled. `SessionStart(compact)` re-injects the brief afterward. |

The hook is not the durable gate: users can disable or alter hooks. Keep
`checked-plan / plan-contract` in `.well-architected/gate.yaml` via the template or
`wa gate check --commit/--branch`. `onFailure: "block"` is set on the strict pre-tool and task
checks; hook failures otherwise fail open, matching Claude Code’s hook contract.

## Plan guard configuration

`.well-architected/plan-guard.yaml`:

```yaml
schema_version: 1
enabled: true
plan: auto                  # auto detects one implementing/verifying plan, or set a path/id
mode: enforce               # enforce | warn
pre_tool:
  out_of_scope: deny        # deny | ask | warn
  protected_paths: []       # globs; managed plan/proof/cache paths stay allowed
  dependency_change: deny   # deny | ask | warn | off
  test_deletion: deny       # deny | ask | warn | off
post_tool_batch:
  check: true
  action: warn              # warn | block
stop:
  check: true
  action: block             # warn | block
  require_verified: true
  max_blocks_per_prompt: 1
  semantic: on_signal       # off | on_signal | every_turn | every_n_turns
  every_n_turns: 1
task_completed:
  require_verified: true
  action: block             # block | warn
pre_compact:
  preserve: true
  block_on_drift: false
session_start: true
subagent_start: true
user_prompt: true
semantic_judge:
  enabled: false
  provider: openai-compatible
  model: judge-model
  api_base: https://your-endpoint/v1
  key_env: WA_API_KEY
  timeout_seconds: 30
  on_drift: warn            # warn | block
  post_tool_batch: off      # off | on_signal | every_n_batches
  every_n_batches: 1
  stop: off                 # off | on_signal | every_turn | every_n_turns
  every_n_turns: 1
```

Plan guard state is stored atomically under `.wa-cache/plan-guard/<session_id>.json` so turn
and batch counters, prompt block counts and loop guards survive across events. The `auto` plan
selector is inert unless exactly one active (implementing/verifying) plan is found; pass
`--plan` or set `plan` explicitly when several plans exist.

### Deterministic vs semantic decision model

The deterministic monitor always runs first: file scope, protected paths, dependency/test changes,
plan-contract findings, stale proofs, unverified completion and lifecycle/constraint gaps. The
optional semantic judge uses a separate configured model provider from `wa` (not the implementer’s
self-review) with a bounded, redacted plan/diff/transcript excerpt. It returns a structured status
and findings; cadence is configurable per event, can run only on deterministic signals, and its
`on_drift` action is policy-controlled. If the provider is unavailable, the hook logs a diagnostic
and the deterministic contract remains authoritative. The judge is advisory evidence about
semantic drift, never a proof.

## Limitations

- Hooks are a prevention and early-warning layer; the pre-commit/CI `plan check --all` is the
  durable gate.
- Deterministic checks read declarations, files and proof artifacts; they do not execute proof
  commands during checks or judge whether the plan is architecturally correct.
- The semantic judge can be wrong or unavailable; it cannot replace a fresh independent
  plan-vs-diff review.
- `PostToolUse`/`PostToolBatch` run after edits; `PreToolUse` is the point that prevents an edit.
- A passing contract is a floor, not completion. Keep manual validation evidence and review.
