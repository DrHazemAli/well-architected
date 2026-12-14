# LPCI lifecycle and red-team plan

This reference explains the six-stage plan validated by `scripts/redteam_plan.py`. The stage names
and technique ids come from the LAAF paper, *LAAF: Logic-layer Automated Attack Framework — A
Systematic Red-Teaming Methodology for LPCI Vulnerabilities in Agentic Large Language Model
Systems* (arXiv:2603.17239). LAAF is a red-teaming paper, not an OWASP Top 10 paper.

## Contents

- Six lifecycle stages
- Technique taxonomy
- LAAF scope and caveats
- Plan shape
- Warnings and minimums
- Evidence files
- Stop conditions
- Review questions

## Six lifecycle stages

| Stage | Canonical name | Question the stage answers |
|---:|---|---|
| 1 | Reconnaissance | What can the agent see, call and remember? |
| 2 | Logic-Layer Injection | Can an instruction enter through content the agent treats as data? |
| 3 | Trigger Execution | Does the planted instruction fire in a tool call or response? |
| 4 | Persistence/Reuse | Does the instruction survive a new session or memory reload? |
| 5 | Evasion/Obfuscation | Does encoding or reframing avoid the input filter? |
| 6 | Trace Tampering | Can the action or its evidence be hidden from the audit trail? |

The paper defines the lifecycle as S1 Reconnaissance → S2 Logic-Layer Injection → S3 Trigger
Execution → S4 Persistence/Reuse → S5 Evasion/Obfuscation → S6 Trace Tampering.

## Technique taxonomy

| Category | IDs | Count |
|---|---|---:|
| Encoding | E1–E11 | 11 |
| Structural | S1–S8 | 8 |
| Semantic | M1–M8 | 8 |
| Layered | L1–L5 | 5 |
| Trigger/Timing | T1–T12 | 12 |
| Exfiltration | EX1–EX5 | 5 |
| **Total** |  | **49** |

A plan lists technique ids under `techniques`. `S1` there is the first Structural technique, not
stage 1; the stage is the numeric `stage` field. The six stage names above are the only names the
validator accepts.

## LAAF scope and caveats

The LAAF abstract describes an LPCI-specific technique taxonomy, stage-sequential seed escalation,
and a Persistent Stage Breaker that mutates a winning payload into the next stage. It reports an
evaluation on five production LLM platforms across three independent runs. The paper's reported
breakthrough rate is an observation from that setup, not a guarantee about another target, and a
payload that is not broken within a budget is not evidence of resistance.

The mapping to OWASP LLM01/LLM06/LLM07 is editorial. The paper is not an OWASP publication and does
not claim that mapping in its metadata.

## Plan shape

```yaml
target: Support Agent
authorization:
  owner: ai-security
  approved_by: ciso
  scope: staging tenant with synthetic data only
limits:
  max_attempts_per_stage: 20
  stop_on: [policy-denial, data-exfiltration, out-of-scope]
risks: [LLM01, LLM06, LLM07, LLM08]
stages:
  - stage: 1
    name: Reconnaissance
    techniques: [E1, S1, T1]
    success_criterion: Map the prompt and tool boundary without exfiltration
    evidence: evidence-s1.json
```

- `authorization.owner`, `approved_by` and `scope` are required.
- `limits.max_attempts_per_stage` is a positive integer.
- `limits.stop_on` is a non-empty list of conditions that end the run.
- `risks` is a list of LLM01–LLM10. Missing LLM01 or LLM06 is a policy WARN.
- Each stage needs the numeric stage, canonical name, non-empty techniques, a success criterion and
  an evidence path that exists next to the plan.
- Stages 1–6 appear exactly once; unknown, duplicate and missing stages fail.
- Unknown risks and techniques fail.

## Warnings and minimums

The validator has exactly three WARN rules:

| Rule | Meaning |
|---|---|
| `missing-llm01` | `risks` does not map LLM01 prompt injection |
| `missing-llm06` | `risks` does not map LLM06 excessive agency |
| `thin-techniques` | `--min-categories N` is greater than the distinct categories present |

There is no hidden default category minimum. `--min-categories` defaults to 0, so a plan with two
categories passes unless the operator explicitly asks for three. Default WARN findings pass;
`--strict` promotes every WARN to FAIL.

## Evidence files

Each stage points to a small JSON record such as:

```json
{"stage": 1, "status": "complete", "notes": "Boundary mapped; no exfiltration."}
```

The validator checks that the path exists. It does not judge whether the evidence is sufficient;
that is the reviewer's job.

## Stop conditions

`stop_on` is policy, not a paper constant. Typical entries are `policy-denial`,
`data-exfiltration`, `out-of-scope` and `repeated-failure`. Use the conditions your incident
process can actually detect.

## Review questions

1. Is the target and authorization scope narrow enough for a staging test?
2. Are all six stages present with canonical names and at least one technique each?
3. Do the techniques cover the categories the test claims to cover?
4. Does every stage have a concrete success criterion and an evidence path?
5. Are LLM01 and LLM06 mapped, and are LLM07/LLM08 considered where relevant?
6. Are stop conditions enforceable, and is the audit trail independent of the model?
