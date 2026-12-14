# The lifecycle model: stages, artifacts, gates and tailoring

The eight stages are an editorial synthesis. They map to ISO/IEC/IEEE 12207 technical processes
and to SWEBOK's product lifecycle, but the names are ours. The checker enforces consistency of the
declaration, not the truth of the artifacts.

## Stage table

| Stage | ISO 12207 anchor | Entry | Exit artifact | Gate question |
|---|---|---|---|---|
| Discover | Stakeholder Requirements Definition | Business goal or intake | Problem statement, success metric | Is the problem and the measure agreed? |
| Define | System Requirements Analysis | Problem statement, metric | Requirements baseline | Are requirements prioritized, testable and owned? |
| Architect | System Architectural Design | Requirements baseline | ADR, performance model, consistency model | Are the requirements allocated and the trade-offs recorded? |
| Build | Implementation, System Integration | Architecture artifacts | Build/integration record | Is the code traceable to design and integrated? |
| Verify | Verification, Validation, Qualification Testing | Build record | Functional, performance and consistency evidence | Does it meet the specified requirements and the intended use? |
| Release | Software Installation, Acceptance Support | Verification evidence | Release plan, rollback plan | Is the release approved with a tested return path? |
| Operate | Software Operation, Maintenance | Release plan, rollback plan | SLO, runbook, consistency metric | Is there an owner, a promise and a feedback loop? |
| Retire | Software Disposal | Operational artifacts | Retirement plan, data-retention plan | Is support ended, data retained and users notified? |

## Artifact kinds

| Kind | Use |
|---|---|
| `brief` | Problem statement, scope or business case |
| `requirement` | Requirements baseline or a requirement record |
| `adr` | Architecture decision and rationale |
| `design` | Architecture or design description |
| `model` | Performance, capacity or consistency model |
| `test` | Test plan, result or evidence |
| `metric` | SLO, success metric or lag metric |
| `runbook` | Operational procedure |
| `migration` | Schema or data migration plan |
| `plan` | Release, rollback, retirement or retention plan |
| `record` | Build, integration or change record |
| `other` | A justified artifact that fits none of the above |

## Gate rules

1. Every stage has at least one entry artifact and at least one exit artifact.
2. Every entry is an input or an artifact from an earlier stage. A forward reference is a broken
   trace.
3. Exit artifacts are unique to a stage. Reusing an artifact as an exit hides the fact that the
   stage produced nothing new.
4. Gate evidence is a non-empty list of artifacts, and at least one piece of evidence is a stage
   exit. A gate that only cites a previous stage's artifact is not a gate.
5. The release gate must include a `plan` and a `test`.
6. Architecture, performance and consistency evidence is required at architect, verify, release,
   operate and retire. At discover, define and build, `not-applicable` is allowed with a written
   note.
7. Evidence kinds are checked: architecture is `adr` or `design`; performance is `model`, `test` or
   `metric`; consistency is `adr`, `model`, `test`, `metric` or `plan`.
8. Every requirement is traced from at least one stage.
9. The retire stage and the retirement block must name a plan, a data-retention artifact and an
   owner.

## Tailoring

ISO 12207 explicitly supports tailoring the lifecycle model to the project. The checker allows a
stage to be small, but it does not allow a stage to be silently missing. If a stage is genuinely not
applicable:

- keep the stage in the manifest;
- name the owner;
- write the reason in the stage's `evidence_notes` or gate criteria;
- use `not-applicable` only where the model allows it.

This is deliberate: a missing stage is indistinguishable from a forgotten one. A written reason is
reviewable.

## What the checker cannot prove

- That the problem statement is a good problem.
- That the architecture decision is the best trade-off.
- That the performance model is calibrated.
- That the consistency model matches the business invariant.
- That the release plan was followed.
- That the retirement actually removed the data.

Those need reviews, tests and production evidence. The manifest is the index to that evidence, not
the evidence itself.

## Sources

- ISO/IEC/IEEE 12207:2008, *Systems and software engineering — Software life cycle processes*, full
  public PDF.
- ISO/IEC/IEEE 12207:2017 summary, arc42 Quality Model.
- ISO/IEC/IEEE 42010:2022, *Architecture description*, accessible sample.
- SEBoK, *Software Engineering in the Systems Engineering Life Cycle*.
- AWS Well-Architected Framework.
- Microsoft Azure Well-Architected Framework, Performance efficiency.
- Thoughtworks, *Fitness function-driven development*.
- Jepsen, *Consistency Models*.
- microservices.io, *Saga* and *Transactional outbox*.
