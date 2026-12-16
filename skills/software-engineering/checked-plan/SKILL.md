---
name: checked-plan
description: >-
  Turns a task plan into an executable change contract bound to the project's architecture,
  lifecycle stage, hard constraints, verifications and proof artifacts, with a deterministic
  plan-contract checker and a configurable plan-drift guard for hooks. Use when planning or
  implementing a multi-step change, when an agent drifts from an approved plan, when a plan needs
  architecture/lifecycle/constraint traceability, or when completion claims need evidence.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  author_github: "DrHazemAli"
  tags: "checked plan, plan contract, plan drift, architecture drift, lifecycle, hard constraints, verification, proof, hooks, AI coding agent"
---

# Checked Plan

A plan that lives only in chat is a suggestion. A checked plan is a repository artifact that binds
the work to the project's architecture, lifecycle stage, hard constraints, verifications and
proofs. The deterministic checker validates the contract; hooks use the same contract to prevent
and detect drift while an agent implements it.

## When to use

- Starting a multi-step change that must stay aligned with architecture decisions and constraints.
- An implementation session is drifting, expanding scope, adding instead of replacing, or declaring completion without evidence.
- A lifecycle gate, ADR, architecture boundary or compliance constraint needs traceable verification and proof.
- You want a hook that injects the plan, blocks out-of-plan edits and checks drift per batch or per turn.
- A review needs to compare a plan with the actual diff and evidence, not with the implementer's summary.

## When not to use

- A one-line, low-risk fix with no design decision: do the work and run the normal checks.
- Designing requirements from an ambiguous request: use `requirements-clarification` first.
- Choosing architecture style or recording a decision: use `architecture-patterns` and `architecture-governance`.
- Checking lifecycle completeness of a whole system: use `software-lifecycle`; this contract binds one change to the lifecycle.
- Architecture boundary enforcement itself: use `modular-architecture`, `clean-architecture`, `modular-monolith-blueprint` and `wa gate`.

## Core principles

1. **A plan is a contract, not notes.** Objective, definition of done, out-of-scope, decisions, boundaries, constraints, verifications and proofs have stable ids and trace links.
2. **Follow the project, not a generic template.** Architecture style, ADR paths, manifests, lifecycle stage and hard constraints reference real project artifacts.
3. **Every requirement and constraint has a verification.** Verification and validation are different; name the mode, stage, owner and method.
4. **Proof is evidence, not a sentence.** Command proofs are captured by `wa plan verify` into artifacts with a fingerprint over declared files and verification specs. A clean check is evidence about the declared inputs, not a proof of intent.
5. **Deterministic before semantic.** Scope, declared files, lifecycle gates, stale proofs and hard constraints are checked by the deterministic `plan-contract` check. Semantic drift is judged only when configured and then treated as advisory or policy-controlled, never as proof.
6. **Drifted work gets said out loud.** Hooks prevent out-of-plan edits where possible, warn/stop on drift, preserve the plan through compaction and block task completion until evidence is current.

## Workflow

1. **Start the contract.** `wa plan init <id> --objective "..."` writes `.well-architected/plans/<id>.yaml` and a default `.well-architected/plan-guard.yaml`. Fill every `TBD`.
2. **Bind the project.** Set the matching architecture style and project config, cite accepted ADR paths, add architecture manifests when present, and describe each boundary with object, contract, authority, scope, evidence and recovery.
3. **Declare constraints and lifecycle.** Add hard constraints with source, owner, enforcement and proof ids. Name the lifecycle stage, gates, architecture/performance/consistency evidence and retirement decision.
4. **Declare files and verifications.** Mark each file `add`, `replace`, `remove` or `keep` with a reason. Every requirement and constraint must be targeted by at least one verification; command verifications include an exact argv and expected exit/output.
5. **Implement inside the plan.** Run the plan guard hook if enabled. An out-of-plan edit must lead to a plan/decision update or a user decision, not a silent expansion.
6. **Capture proof.** Run `wa plan verify <id>`. Command proofs are captured with output hashes, artifact hashes and the plan fingerprint; the plan moves to `verifying`.
7. **Check and gate.** Run `wa plan check <id>` (or `wa plan check --all`). Git changed files must be declared; stale proofs, missing constraints, broken lifecycle evidence and architecture mismatches fail. Add the check to `wa gate`.
8. **Close with review.** A fresh reviewer validates the plan against the diff and proof artifacts, including manual validation evidence. `wa plan brief <id>` produces the task-scoped brief for that review.

## Decision guide

| Situation | Do this |
|---|---|
| A changed file is not in the plan | Stop: update the plan with a reason and decision evidence, or ask the user |
| A locked decision must change | Add/supersede the ADR and update the plan; do not silently edit around it |
| A requirement has no proof | Add a verification and capture proof with `wa plan verify`; do not mark done |
| A file is declared `remove` but still exists | Finish the removal; `plan-contract` fails with `unremoved-file` |
| A proof exists but files changed | Re-run `wa plan verify`; the old fingerprint is stale |
| Lifecycle stage is `architect`, `verify`, `release`, `operate` or `retire` | Architecture, performance and consistency evidence must point to proofs; `not-applicable` needs a note and is rejected at strict stages |
| Removing a file or feature | Provide a retirement proof; `not-applicable` fails when a plan declares a removal |
| Adding a dependency or replacing a test | Declare the manifest/test removal in `files`; the hook flags undeclared dependency/test-deletion commands |
| A subagent is spawned | `SubagentStart` injects the active plan brief; check its stop with `SubagentStop` |
| Context is about to compact | `PreCompact` preserves the plan contract in the compaction instructions; `SessionStart(compact)` re-injects it |
| The task is claimed done | `Stop`/`TaskCompleted` blocks while the plan is `implementing` or proofs are stale |

## Examples

Starter contract shape:

```yaml
schema_version: 1
id: orders-idempotency
status: implementing
objective: Make order creation idempotent for duplicate checkout submissions.
architecture:
  style: modular-monolith
  decisions:
    - id: adr-0001
      path: docs/adr/0001-architecture-choice.md
      status: accepted
      rule: Orders own their data through the module API.
      reason: Keep ownership and behavior inside the module.
      revisit_when: A second team needs independent deployment.
  boundaries:
    - id: b1
      object: Checkout request
      contract: OrderService.createOrder
      authority: Creates one order keyed by idempotency key
      scope: tenant checkout
      evidence: P1
      recovery: Return the existing order for a repeated key
lifecycle:
  stage: verify
  gates:
    - stage: verify
      criteria: [Duplicate checkout returns one order]
      evidence: [P1]
  evidence: {architecture: P1, performance: P1, consistency: P1}
  retirement: {plan: not-applicable, owner: orders, reason: No code or data is retired}
hard_constraints:
  - id: hc-01
    kind: architecture
    statement: Order persistence stays behind the orders module boundary.
    source: docs/adr/0001-architecture-choice.md
    owner: orders
    enforcement: review
    proofs: [P1]
requirements:
  - id: r1
    statement: Repeated checkout returns the same order id.
    source: objective
    owner: product
verifications:
  - id: v1
    targets: [r1, hc-01, "gate:verify"]
    mode: verification
    kind: unit
    stage: verify
    owner: engineering
    method: command
    command: [python3, "-c", "print('orders-ok')"]
    expect: {exit_code: 0, stdout_contains: [orders-ok]}
    proof: P1
files:
  - path: src/orders.py
    module: orders
    change: replace
    reason: Implement idempotent order creation.
proofs:
  - id: P1
    kind: command
    result: pending
```

Commands:

```bash
wa plan init orders-idempotency --objective "Make orders idempotent"
wa plan brief orders-idempotency
wa plan verify orders-idempotency
wa plan check orders-idempotency
wa plan check --all
```

Hook configuration in `.well-architected/plan-guard.yaml` (defaults shown):

```yaml
schema_version: 1
enabled: true
plan: auto
mode: enforce
pre_tool:
  out_of_scope: deny
  protected_paths: []
  dependency_change: deny
  test_deletion: deny
post_tool_batch: {check: true, action: warn}
stop:
  check: true
  action: block
  require_verified: true
  max_blocks_per_prompt: 1
  semantic: on_signal
  every_n_turns: 1
task_completed: {require_verified: true, action: block}
pre_compact: {preserve: true, block_on_drift: false}
semantic_judge:
  enabled: false
  timeout_seconds: 30
  on_drift: warn
  post_tool_batch: off
  every_n_batches: 1
  stop: off
  every_n_turns: 1
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Plan contract | `python3 tools/repo/run_checks.py --only checked-plan` | Fixtures pass/fail with rules and locators; JSON contract v2; deterministic output | That the plan's claims are true |
| Seeded defect | `python3 tools/repo/seed_benchmark.py --only stale-plan-proof` | A stale proof is detected and located while the clean fixture passes | That the proof was reviewed by a human |
| CLI verify | `wa plan verify <plan>` then `wa plan check <plan>` | Command proofs are captured with hashes, files match, and stale changes fail | That a command fully proves semantic intent |
| Hook events | `node --test packages/cli/tests/plan.test.mjs` | PreToolUse blocks out-of-plan edits; Stop/TaskCompleted block drift; compaction preserves the plan; semantic judge cadence works | That a user cannot disable hooks |
| Gate | `wa gate check --mode scope` | The repository gate runs `plan-contract` and fails on drift | That the checker catches arbitrary code contradictions |

Limits: deterministic checks compare declarations, files, artifacts and fingerprints; they do not execute proofs or prove that the plan's architecture is good. A semantic judge is a model judgment with the same limits as any model review. A passing plan contract is a floor, not a substitute for independent plan-vs-diff review and real validation.

## Checklist

- [ ] Architecture style, config, ADR paths and boundaries match the real project.
- [ ] Lifecycle stage, gates, cross-cutting evidence and retirement are declared.
- [ ] Every hard constraint has source, owner, enforcement and proof.
- [ ] Every requirement and constraint is targeted by a verification.
- [ ] Changed files match the plan; removed paths are gone; no undeclared file changed.
- [ ] Every proof passes, is fresh, and its artifact hash matches.
- [ ] `wa plan check` passes and the gate/hook is enabled.
- [ ] A fresh reviewer compares the plan, diff and proof artifacts.

## Sharp edges

- **A placeholder plan is not a plan.** `TBD` values and placeholder tokens fail `plan-contract`.
- **Stale proof is silent drift.** Changing a declared file or verification spec invalidates the fingerprint; re-run `wa plan verify`.
- **A command can exit zero and still miss intent.** Command proof shows what ran; validation and independent review show whether it was enough.
- **Hook errors fail open.** Claude Code hook timeouts/crashes do not block unless `onFailure: "block"` is set; the pre-commit/CI `wa plan check --all` remains the durable gate.
- **`Stop` can be blocked at most the configured times.** The hook respects `stop_hook_active` and `max_blocks_per_prompt`; a drifting agent cannot loop forever.
- **Semantic judge is not evidence.** Keep deterministic checks authoritative for scope, constraints and proof freshness.

## Related skills

- `software-lifecycle` — lifecycle stages, artifacts, gates and traceability.
- `architecture-governance` — ADRs, principles, fitness functions and Exemptions.
- `modular-monolith-blueprint`, `modular-architecture`, `clean-architecture` — architecture manifests and boundary checkers.
- `requirements-clarification` — short requirements brief before the contract.
- `test-architecture` — test levels, contract tests, diff coverage and flaky-test evidence.
- `internal-leak-scan` — an example of project-scoped deterministic evidence and masked findings.
- `commit-standards` — conventional commit shape for plan/closeout commits.

## Reference files

- [assets/examples/valid/plan.yaml](assets/examples/valid/plan.yaml) — complete valid plan + proof
- [checks.json](checks.json) — deterministic check cases
- [scripts/plan_contract.py](scripts/plan_contract.py) — contract checker

## Sources

- [Claude Code hooks reference](https://code.claude.com/docs/en/hooks) — events, matchers, JSON input/output, decision control, Stop continuation cap, prompt/agent hooks and `onFailure`.
- [Claude Code hooks guide](https://code.claude.com/docs/en/hooks-guide) — hook lifecycle and examples.
- [LivePlan: Online Monitoring and Corrective Steering of Programming Agents](https://arxiv.org/html/2608.06701v1) — deterministic drift monitor before an advisor model.
- [DeepEval: Plan Adherence](https://deepeval.com/docs/metrics-plan-adherence) — LLM-as-judge plan adherence and its limits.
