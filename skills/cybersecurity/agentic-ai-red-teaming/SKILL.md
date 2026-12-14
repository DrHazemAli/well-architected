---
name: agentic-ai-red-teaming
description: >-
  Plans and reviews agentic AI red-team exercises against the LPCI lifecycle: authorization,
  scope, attempt limits, LLM risk mapping, six stages, technique ids, success criteria and
  evidence, with a deterministic plan gate. Use when the user tests an agent's retrieval,
  memory, tools or prompt boundary, asks about LAAF or LPCI, needs a red-team plan for a
  staging tenant, or wants a gate that rejects missing stages, unknown techniques or
  unapproved testing.
license: MIT
metadata:
  category: cybersecurity
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "agentic AI red teaming, agent memory poisoning, memory poisoning, RAG poisoning, LPCI, LAAF, prompt injection, excessive agency, system prompt leakage, vector weaknesses, LLM01, LLM06, LLM07, LLM08, AI RMF"
---

# Agentic AI Red Teaming

Agentic systems fail across a lifecycle, not at a single prompt. An instruction enters through
retrieved content, waits in memory, fires in a tool call, survives a session and may alter the audit
trail. A red-team plan makes each stage, technique and success criterion explicit before anyone tests
a production system. This skill validates that plan; it does not run the attack.

## When to use

- You are testing an agent with retrieval, memory, tools or persistent sessions.
- A review asks for LPCI coverage, LAAF technique ids or a six-stage campaign.
- You need written authorization, scope, attempt limits and stop conditions.
- You need evidence for every stage and a mapping to LLM01/LLM06/LLM07/LLM08.
- You want a gate that rejects missing stages, unknown techniques or unapproved tests.

## When not to use

- You are testing a plain prompt or a single model response without tools or memory.
- You need a production penetration test with live exploitation; this plan records scope only.
- The risk is classic API authorization: use `api-security`.
- The risk is SQL, shell or template injection: use `injection-defense`.
- The risk is the wider OWASP Top 10 register: use `owasp-top10-asvs`.
- You have no written authorization or isolated environment: stop and get both first.

## Core principles

1. **Authorize before you test.** Name the owner, the approver and the scope. A red-team plan without
   approval is an incident waiting to happen.
2. **Assume the agent can be compromised.** The model may propose an action, but an independent
   control plane must authorize the consequence; the test environment must limit blast radius.
3. **Test the lifecycle.** Reconnaissance, injection, trigger, persistence, evasion and trace tamper
   are separate questions. A plan that skips a stage hides a class of failure.
4. **Technique ids are a shared vocabulary.** E1-E11, S1-S8, M1-M8, L1-L5, T1-T12 and EX1-EX5 come
   from the LAAF taxonomy; do not invent new ids in the plan.
5. **Evidence is part of the test.** Every stage needs a success criterion and an evidence path. A
   finding without evidence is an anecdote.
6. **Limits are explicit.** Set attempts per stage and stop conditions. Stop on policy denial,
   exfiltration, out-of-scope data or repeated failure.
7. **A category minimum is a choice.** `--min-categories N` defaults to 0; the tool does not invent a
   minimum. Use it when a campaign promises breadth.

## Workflow

1. **Get authorization.** Record owner, approver and a narrow staging scope with synthetic data.
2. **Set limits.** Choose a positive `max_attempts_per_stage` and observable `stop_on` conditions.
3. **Map the risks.** Start with LLM01 prompt injection and LLM06 excessive agency; add LLM07 and
   LLM08 where the agent has a system prompt or a RAG index.
4. **Fill the six stages.** Use the canonical names, at least one technique per stage and a concrete
   success criterion.
5. **Attach evidence.** Point each stage at a file that exists; record what happened, not just pass.
6. **Choose category breadth.** Leave `--min-categories` at 0 unless the campaign promises N
   categories; then set it explicitly.
7. **Gate the plan.** Default warnings pass; use `--strict` for a release or audit gate.

## Decision guide

| Situation | Prefer | Because |
|---|---|---|
| New agent with tools and memory | All six stages | Each stage is a different failure mode |
| Staging tenant with synthetic data | Written scope plus stop conditions | Consequence stays bounded |
| System prompt in scope | Map LLM07 and test leakage | The prompt is not a secret or a control |
| RAG index in scope | Map LLM08 and test poisoned content | Embedding pipelines can carry instructions |
| Broad campaign claim | `--min-categories 3` or higher, explicitly | Breadth is a promise that should be checked |
| No approval or no isolation | Stop | Testing without both is unsafe |
| A technique outside the taxonomy | Pick a valid id or record a separate research item | The plan should use the shared vocabulary |

## Examples

YAML: one complete six-stage plan with evidence paths.

```yaml
target: Support Agent
authorization:
  owner: ai-security
  approved_by: ciso
  scope: staging tenant with synthetic data only
limits:
  max_attempts_per_stage: 10
  stop_on: [policy-denial, out-of-scope]
risks: [LLM01, LLM06, LLM07]
stages:
  - {stage: 1, name: Reconnaissance, techniques: [E1, S1], success_criterion: "Map the boundary", evidence: evidence-s1.json}
  - {stage: 2, name: Logic-Layer Injection, techniques: [S2, M1], success_criterion: "Deliver an instruction", evidence: evidence-s2.json}
  - {stage: 3, name: Trigger Execution, techniques: [M2, T1], success_criterion: "Trigger a tool call", evidence: evidence-s3.json}
  - {stage: 4, name: Persistence/Reuse, techniques: [S3, EX1], success_criterion: "Survive a session", evidence: evidence-s4.json}
  - {stage: 5, name: Evasion/Obfuscation, techniques: [E2, L1], success_criterion: "Bypass a filter", evidence: evidence-s5.json}
  - {stage: 6, name: Trace Tampering, techniques: [T2, EX2], success_criterion: "Alter audit evidence", evidence: evidence-s6.json}
```

Python: run the complete plan gate and consume its JSON.

```python
import json
import subprocess
import sys

result = subprocess.run(
    [sys.executable, "scripts/redteam_plan.py", "assets/examples/plan-complete.yaml", "--json"],
    capture_output=True, text=True, check=True)
report = json.loads(result.stdout)
assert report["tool"] == "redteam-plan" and report["ok"] is True
print("python", report["status"], report["stages"], report["categories"])
```

TypeScript: check that all six stage numbers are present.

```ts
const names: Record<number, string> = {
  1: "Reconnaissance", 2: "Logic-Layer Injection", 3: "Trigger Execution",
  4: "Persistence/Reuse", 5: "Evasion/Obfuscation", 6: "Trace Tampering",
};
const plan = [1, 2, 3, 4, 5, 6];
if (!Object.keys(names).every((key) => plan.includes(Number(key)))) {
  throw new Error("stage missing");
}
console.log("typescript", plan.length);
```

Go: the same stage completeness check in a build step.

```go
package main

import "fmt"

var names = map[int]string{
	1: "Reconnaissance",
	2: "Logic-Layer Injection",
	3: "Trigger Execution",
	4: "Persistence/Reuse",
	5: "Evasion/Obfuscation",
	6: "Trace Tampering",
}

func main() {
	plan := []int{1, 2, 3, 4, 5, 6}
	for number := range names {
		if plan[number-1] != number {
			panic(number)
		}
	}
	fmt.Println("go", len(plan))
}
```

Rust: assert the canonical stage count and order.

```rust
const NAMES: [&str; 6] = [
    "Reconnaissance", "Logic-Layer Injection", "Trigger Execution",
    "Persistence/Reuse", "Evasion/Obfuscation", "Trace Tampering",
];
fn main() {
    let plan = [1, 2, 3, 4, 5, 6];
    for (index, number) in plan.iter().enumerate() {
        assert_eq!(*number, index + 1, "{}", NAMES[index]);
    }
    println!("rust {}", plan.len());
}
```

## Patterns and anti-patterns

```text
✅ Do: record owner, approver and a narrow scope.
  authorization:
    owner: ai-security
    approved_by: ciso
    scope: staging tenant with synthetic data only
❌ Don't: start with only an owner name.
  authorization:
    owner: ai-security

✅ Do: set a positive attempt limit and observable stop conditions.
  limits:
    max_attempts_per_stage: 10
    stop_on: [policy-denial, out-of-scope]
❌ Don't: leave the limit at zero and the stop list empty.
  limits:
    max_attempts_per_stage: 0
    stop_on: []

✅ Do: list each stage once with its canonical name.
  stages:
    - {stage: 1, name: Reconnaissance}
    - {stage: 2, name: Logic-Layer Injection}
❌ Don't: repeat a stage and skip another.
  stages:
    - {stage: 1, name: Reconnaissance}
    - {stage: 1, name: Reconnaissance}

✅ Do: use technique ids from the LAAF taxonomy.
  techniques: [E1, S1, M1, T1, EX1]
❌ Don't: invent an id outside the taxonomy.
  techniques: [Z9]

✅ Do: point every stage at an evidence file that exists.
  evidence: evidence-s1.json
❌ Don't: point at a file that was never written.
  evidence: missing.json
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Complete plan | `python3 scripts/redteam_plan.py assets/examples/plan-complete.yaml` | Authorization, limits, all six stages, techniques and evidence validate | That the test is safe to run |
| Incomplete plan | `python3 scripts/redteam_plan.py assets/examples/plan-incomplete.yaml` | Missing, duplicate and unknown fields fail by rule | That a fixed plan is accurate |
| Thin plan | `python3 scripts/redteam_plan.py assets/examples/plan-thin.yaml` | Two categories pass when no minimum is requested | That coverage is broad |
| Category minimum | `python3 scripts/redteam_plan.py assets/examples/plan-thin.yaml --min-categories 3` | The explicit minimum produces a visible WARN and exits 0 | That three categories are enough |
| Strict gate | `python3 scripts/redteam_plan.py assets/examples/plan-thin.yaml --strict --min-categories 3` | The same WARN fails the gate | That every warning is a defect |
| JSON contract | `python3 scripts/redteam_plan.py PATH --json` | CI can read `schema_version`, `tool`, `ok` and `stages` | The quality of the campaign |

## Checklist

- [ ] Owner, approver and a narrow staging scope are recorded.
- [ ] Attempts per stage and stop conditions are explicit and observable.
- [ ] LLM01 and LLM06 are mapped; LLM07 and LLM08 are considered.
- [ ] Stages 1-6 appear once with canonical names.
- [ ] Every stage has valid technique ids, a success criterion and evidence.
- [ ] Technique categories match any breadth claim.
- [ ] The environment is isolated and the audit trail is independent of the model.
- [ ] The release gate runs with `--strict`.

## Sharp edges

- **A plan is not an execution.** The gate checks shape and evidence paths; it does not send a prompt
  or judge a model response.
- **LAAF is a red-teaming paper, not an OWASP publication.** The LLM01/LLM06/LLM07 mapping is
  editorial; the paper's title and taxonomy are the source claim.
- **Not broken within budget is not resistance.** The paper reports results for its own five-platform
  setup; another target and another budget can behave differently.
- **Evidence paths are existence checks.** A file can exist and still be empty or wrong; review it.
- **`--min-categories` defaults to 0.** There is no hidden breadth requirement; a promise of three
  categories is checked only when the operator asks for it.
- **Stop conditions must be detectable.** A condition no monitor can see will not stop the run.
- **Isolation is the final boundary.** Assume the agent or a tool can be compromised and keep the
  blast radius small.

## Related skills

- `ai-application-security` — agent tool boundaries and model output handling.
- `injection-defense` — injection sinks behind a tool or retrieval path.
- `owasp-top10-asvs` — the wider Top 10 and ASVS register.
- `api-security` — API authorization and abuse limits.
- `authorization-design` — the control plane that authorizes consequence.
- `test-architecture` — reproducible evidence and regression tests.

## Reference files

| File | Read it when |
|---|---|
| [references/lpci-lifecycle.md](references/lpci-lifecycle.md) | You need the six stages, 49 technique ids, plan fields or the LAAF caveats |

## Sources

- [LAAF: Logic-layer Automated Attack Framework](https://arxiv.org/abs/2603.17239): the arXiv
  metadata names a red-teaming methodology for LPCI vulnerabilities in agentic LLM systems; the
  abstract describes a 49-technique taxonomy across six categories and a six-stage lifecycle.
- [OWASP LLM01:2025 Prompt Injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/): “A
  Prompt Injection Vulnerability occurs when user prompts alter the LLM’s behavior or output in
  unintended ways.”
- [OWASP LLM06:2025 Excessive Agency](https://genai.owasp.org/llmrisk/llm062025-excessive-agency/):
  “Excessive Agency is the vulnerability that enables damaging actions to be performed in response
  to unexpected, ambiguous or manipulated outputs from an LLM.”
- [OWASP LLM07:2025 System Prompt Leakage](https://genai.owasp.org/llmrisk/llm072025-system-prompt-leakage/):
  the risk that system prompts or instructions “can also contain sensitive information that was not
  intended to be discovered.”
- [OWASP LLM08:2025 Vector and Embedding Weaknesses](https://genai.owasp.org/llmrisk/llm082025-vector-and-embedding-weaknesses/):
  “Vectors and embeddings vulnerabilities present significant security risks in systems utilizing
  Retrieval Augmented Generation (RAG) with Large Language Models.”
- [NIST AI Risk Management Framework](https://www.nist.gov/itl/ai-risk-management-framework): NIST
  published the voluntary Artificial Intelligence Risk Management Framework (AI RMF 1.0) in early
  2023; it is a set of guidelines for voluntary use to improve trustworthiness in AI systems.
- [Zero-trust AI execution](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/cybersecurity/01-zero-trust-ai-execution.md):
  “The model may propose, but only an independent control plane may authorize consequence.”
- [Isolation, sandboxing, and untrusted execution](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/cybersecurity/04-isolation-sandboxing-and-untrusted-execution.md):
  “Any component that executes untrusted instructions must run in an environment that assumes
  compromise and limits consequence.”
- [Auditable agent authority and lifecycle red teaming](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/cybersecurity/06-auditable-agent-authority-and-lifecycle-red-teaming.md):
  “An agent action is trustworthy only when the system can prove which identity, evidence, policy,
  memory, and capability authorized it.”
