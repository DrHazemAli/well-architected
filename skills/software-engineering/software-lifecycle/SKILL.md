---
name: software-lifecycle
description: >-
  Defines and checks a consistent software lifecycle: discover, define, architect, build, verify,
  release, operate and retire, with owners, entry and exit artifacts, gates, traceability and
  architecture, performance and consistency evidence at each stage, plus a deterministic checker
  for a lifecycle.yaml manifest. Use when the user asks where a piece of work sits in the lifecycle,
  what artifact or gate is missing, how architecture, performance and consistency stay aligned from
  design to operation, when a service may be released or retired, or how to keep one lifecycle
  vocabulary across teams.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  author_github: "DrHazemAli"
  tags: "software lifecycle, SDLC, stage gates, traceability, architecture lifecycle, performance lifecycle, consistency, configuration management, release, operations, retirement, disposal"
---

# Software Lifecycle

A lifecycle is consistent when every stage has the same vocabulary, an owner, an entry condition,
an exit artifact and evidence, and when every artifact can be traced to the requirement or decision
it serves. That is not a waterfall. ISO/IEC/IEEE 12207 defines concurrent, iterative technical
processes; SEBoK describes the software product lifecycle as analysis and design, construction,
testing, operation, maintenance, and retirement or replacement. The stages are a map, not a queue.

This skill is the hub. It does not replace the stage skills; it tells you which stage you are in,
what must exist to leave it, and which skill owns the work.

## When to use

- A team cannot agree on what "done" means for discovery, design, verification or release.
- A design decision, performance target or consistency model has no trace to a test or a metric.
- A service is about to be released without rollback, performance evidence or a consistency check.
- A service is operating without an owner, SLO, runbook or retirement plan.
- A legacy system needs a retire/retain decision with data-retention evidence.
- An audit asks for the artifacts behind a release or an architecture decision.
- A lifecycle needs one manifest that a CI job can check.

## When not to use

- The work is a model release gate: use `mlops-lifecycle`.
- The work is a Claude Code session checkpoint or usage hook: use `wa lifecycle` (CLI), not this skill.
- The work is pure project scheduling, staffing or budget: use project management, not this skill.
- The work is a detailed architecture, performance or consistency decision: use the stage skill and
  return here for the gate.
- The lifecycle is being used as a ceremony that blocks delivery; remove the stage, not the evidence.

## Core principles

1. **One vocabulary.** Use the same eight stages everywhere: discover, define, architect, build,
   verify, release, operate, retire. A local alias is fine only if it maps to one of these.
2. **Every stage has an owner, entry, exit and gate.** "Done" is an artifact and evidence, not a
   status meeting.
3. **Traceability is the consistency mechanism.** A requirement traces to a design decision, a
   test, a release and an operational metric. ISO 12207 calls for traceability between lifecycle
   artifacts, decisions and deliverables, and for configuration management of changes.
4. **Architecture is a process, not a phase.** ISO 12207 places architectural design among the
   technical processes; ISO 42010 notes that stakeholder concerns arise during conceptualization,
   design, construction, deployment, operation, transfer, ownership, retirement and disposal.
5. **Performance starts early and continues in operation.** Microsoft's performance guidance
   covers realistic targets, capacity planning, testing, monitoring and continuous optimization.
   A performance target that appears only at release is already late.
6. **Consistency is chosen, then verified and monitored.** Name the model at architecture, test the
   invariant before release, and measure staleness in operation. Use `consistency-models`.
7. **Verification and validation are different.** Verification confirms the work product meets its
   specified requirements; validation confirms the product meets the intended use. Both need
   evidence.
8. **Retirement is a stage.** ISO 12207 defines a disposal process: plan the cessation of support,
   archive, transfer to a replacement, keep data accessible, and leave the environment acceptable.
   Gates are evidence, not a waterfall: stages can overlap and repeat.

## Workflow

1. **Scope the system.** Name the product or service, its owner and the boundary of the lifecycle.
2. **List the requirements and inputs.** Write the business goal and the requirements that must be
   traced through the lifecycle.
3. **Name the artifacts.** For each stage, decide the exit artifact and the evidence that proves it.
4. **Assign owners.** One accountable owner per stage; contributors are separate.
5. **Write the gates.** Each gate has criteria and evidence; evidence must include a stage exit.
6. **Link architecture, performance and consistency.** At architect, verify, release, operate and
   retire, name the artifact that covers each concern.
7. **Run the checker.** Fix broken traces, missing evidence, duplicate exits and missing retirement
   data before the review.
8. **Review the manifest and operate the lifecycle.** A passing manifest is a floor; ask whether the
   artifacts are real, and re-run the checker when the system, requirement or owner changes.

## Decision guide

| Situation | Prefer | Because |
|---|---|---|
| Requirements exist but no baseline | Define | The baseline is what later stages trace to |
| Design is done but no trade-off record | Architect | An ADR and models make the choice reviewable |
| Tests pass but no one checked intended use | Verify | Verification and validation are different |
| Release has no rollback or performance gate | Release | A release without a return path is a gamble |
| Service runs with no SLO or runbook | Operate | Operation needs an owner and a measurable promise |
| Service is being removed | Retire | Data retention and notification are part of disposal |
| Model or agent release | `mlops-lifecycle` | Model evidence is a specialization |
| Session recovery | `wa lifecycle` | This is agent-session state, not the software lifecycle |

## Examples

The manifest is the contract the checker reads.

```yaml
schema_version: 1
system: shop
inputs:
  - id: business-goal
    statement: "reduce checkout time without losing orders"
requirements:
  - id: req-latency
    statement: "p95 checkout under 300 ms"
    owner: product
artifacts:
  - id: adr-architecture
    kind: adr
    path: docs/adr-001.md
stages:
  - id: architect
    owner: architecture
    entry: [requirements-baseline]
    exit: [adr-architecture, perf-model, consistency-model]
    gate:
      criteria: [architecture reviewed, models reviewed]
      evidence: [adr-architecture, perf-model, consistency-model]
    evidence:
      architecture: adr-architecture
      performance: perf-model
      consistency: consistency-model
    traces_to: [req-latency]
```

Python: stage order is a contract; skipping a stage is an error.

```python
STAGES = ["discover", "define", "architect", "build", "verify", "release", "operate", "retire"]

def advance(current: str, target: str) -> str:
    if STAGES.index(target) != STAGES.index(current) + 1:
        raise ValueError("stages cannot be skipped")
    return target

assert advance("verify", "release") == "release"
print("python lifecycle ok")
```

TypeScript: a gate carries the evidence for the three cross-cutting concerns.

```ts
type Evidence = { architecture: string; performance: string; consistency: string };
type Gate = { criteria: string[]; evidence: Evidence };

function canRelease(gate: Gate): boolean {
  return gate.criteria.length > 0 &&
    Object.values(gate.evidence).every((value) => value !== "not-applicable");
}

if (!canRelease({ criteria: ["tests pass"], evidence: { architecture: "adr-1", performance: "perf-1", consistency: "consistency-1" } })) {
  throw new Error("release blocked");
}
console.log("typescript lifecycle ok");
```

Go: a lifecycle advances one stage at a time.

```go
package main

import "fmt"

var stages = []string{"discover", "define", "architect", "build", "verify", "release", "operate", "retire"}

func index(stage string) int {
	for i, value := range stages { if value == stage { return i } }
	return -1
}

func main() {
	if index("release")-index("verify") != 1 { panic("stage skip") }
	fmt.Println("go lifecycle ok")
}
```

Rust: retirement requires a plan and a data-retention artifact.

```rust
struct Retirement { plan: Option<String>, data_retention: Option<String> }

fn can_retire(retirement: &Retirement) -> bool {
    retirement.plan.is_some() && retirement.data_retention.is_some()
}

fn main() {
    let ready = Retirement { plan: Some("retire-1".into()), data_retention: Some("retention-1".into()) };
    assert!(can_retire(&ready));
    println!("rust lifecycle ok");
}
```

## Patterns and anti-patterns

```text
✅ Do: make the gate an artifact and evidence.
  gate: { criteria: [p95 met], evidence: [perf-test, slo] }
❌ Don't: mark a stage done because the meeting ended.
  status: done

✅ Do: carry architecture, performance and consistency evidence into release.
  evidence: { architecture: adr-001, performance: perf-test, consistency: consistency-test }
❌ Don't: ship with only a design document and a green build.
  design: approved

✅ Do: trace a requirement to a test and a production metric.
  requirements: [req-latency]; traces_to: [req-latency]
❌ Don't: keep orphan artifacts that no requirement or decision uses.
  artifact: architecture-v3-final

✅ Do: plan retirement with data retention and user notification.
  retirement: { plan: retire-1, data_retention: retention-1, owner: operations }
❌ Don't: delete the service and hope the data is someone else's problem.
  action: delete-everything

✅ Do: use configuration management for the artifacts and their changes.
  artifact: adr-001; version: 3; change: ADR-004
❌ Don't: edit the architecture document in place with no history.
  file: architecture-final-final.md
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Complete lifecycle | `python3 scripts/lifecycle_check.py assets/examples/valid/lifecycle.yaml` | Eight stages, 17 artifacts, gates, traceability and retirement are declared | That the artifacts are true |
| Broken trace | `python3 scripts/lifecycle_check.py assets/examples/broken-trace/lifecycle.yaml` | A stage entry that is not an earlier exit fails | That every semantic dependency is traced |
| Missing evidence | `python3 scripts/lifecycle_check.py assets/examples/missing-evidence/lifecycle.yaml` | A missing architecture/performance/consistency artifact fails | That the chosen evidence is adequate |
| Untraced requirement | `python3 scripts/lifecycle_check.py assets/examples/untraced-requirement/lifecycle.yaml` | A requirement with no stage trace fails | That the trace is correct |
| Retirement gap | `python3 scripts/lifecycle_check.py assets/examples/retirement-incomplete/lifecycle.yaml` | A retirement plan without data retention fails | That the retention period is right |
| Gate gap | `python3 scripts/lifecycle_check.py assets/examples/gate-no-exit/lifecycle.yaml` | Gate evidence that is not a stage exit fails | That the gate is meaningful |
| Invalid manifest | `python3 scripts/lifecycle_check.py assets/examples/invalid-stage/lifecycle.yaml` | An unknown stage id is rejected | That the stage model fits every project |

## Checklist

- [ ] The eight stages are named and ordered in one vocabulary.
- [ ] Every stage has an accountable owner and an exit artifact.
- [ ] Every stage entry comes from an input or an earlier exit.
- [ ] Every requirement is traced from at least one stage.
- [ ] Architecture, performance and consistency evidence exists at architect, verify, release,
      operate and retire.
- [ ] The release gate names a rollback plan and a performance test.
- [ ] The operate stage has an SLO and a consistency metric.
- [ ] The retire stage has a plan, data retention and a notification path.
- [ ] The artifacts are under configuration management and the checker runs in CI.

## Sharp edges

- **Iteration is normal.** A stage can repeat; the gate is per increment, not per project.
- **A gate can become theatre.** If the artifact is written after the decision, the gate is a
  formality. Review the decision, not the document title.
- **Architecture evidence is not a diagram.** An ADR, fitness function or interface contract is
  stronger than a picture with no rationale.
- **Consistency evidence is not a diagram either.** Name the model, the invariant test and the
  production lag metric.
- **Retirement is not deletion.** ISO 12207 requires a disposal plan, archiving, data access and
  an acceptable final environment.
- **Tailoring is allowed; silence is not.** If a stage is genuinely not applicable, write the
  reason and the owner; do not leave a blank.

## Related skills

- `requirements-clarification` — discovery and definition.
- `architecture-governance` — ADRs, principles and review forums.
- `clean-architecture` — layer and dependency decisions.
- `performance-engineering` — targets, load tests and performance evidence.
- `consistency-models` — the consistency model, invariant tests and lag metrics.
- `test-architecture` — verification evidence and release gates.
- `release-versioning` — version, changelog, deprecation and removal.
- `observability-engineering` — SLOs, metrics and production feedback.
- `api-evolution` — deprecation and sunset.
- `legacy-modernization` — retire, retain, replace and migrate decisions.

## Reference files

| File | Read it when |
|---|---|
| [references/lifecycle-model.md](references/lifecycle-model.md) | You need the stage table, artifact kinds, gate rules and tailoring |
| [references/source-notes.md](references/source-notes.md) | You need the exact standard and framework claims behind the model |

## Sources

- [ISO/IEC/IEEE 12207:2008, Software life cycle processes](https://wildart.github.io/MISG5020/standards/IEEE-12207-2008.pdf) — the full public standard: agreement, organizational project-enabling, project and technical processes; traceability, configuration management and software disposal.
- [ISO/IEC/IEEE 12207:2017 summary, arc42 Quality Model](https://quality.arc42.org/standards/iso12207) — the process categories, technical processes and quality attributes including traceability, consistency, verification and validation.
- [ISO/IEC/IEEE 42010:2022 sample, Architecture description](https://cdn.standards.iteh.ai/samples/74393/fc7b7f103d8446a4b87a3261e31370d3/ISO-IEC-IEEE-42010-2022.pdf) — stakeholder concerns arise during conceptualization, design, construction, deployment, operation, transfer, retirement and disposal.
- [SEBoK: Software Engineering in the Systems Engineering Life Cycle](https://sebokwiki.org/wiki/Software_Engineering_in_the_Systems_Engineering_Life_Cycle) — SWEBOK's product lifecycle and the concurrent, iterative and recursive relationship between systems and software processes.
- [AWS Well-Architected Framework](https://docs.aws.amazon.com/wellarchitected/latest/framework/welcome.html) — reviews at key workload-lifecycle milestones; evolutionary architecture; reversible decisions; data-informed architecture.
- [Microsoft Azure Well-Architected: Performance efficiency](https://learn.microsoft.com/en-us/azure/well-architected/performance-efficiency/) — realistic targets, capacity planning, performance testing, monitoring and continuous optimization.
- [Thoughtworks: Fitness function-driven development](https://www.thoughtworks.com/en-us/insights/articles/fitness-function-driven-development) — fitness functions give continuous feedback for architectural conformance and help avoid architectural drift.
- [Jepsen: Consistency models](https://jepsen.io/consistency/models) — consistency models are safety properties; strict serializable, linearizable and eventual consistency are not synonyms.
- [microservices.io: Saga](https://microservices.io/patterns/data/saga.html) and [Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html) — cross-service consistency without distributed transactions; outbox and idempotent consumers.
