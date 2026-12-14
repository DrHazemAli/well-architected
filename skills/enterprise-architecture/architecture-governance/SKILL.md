---
name: architecture-governance
description: >-
  Sets up lightweight, fast architecture governance: architecture principles, Architecture
  Decision Records (ADRs), advice-process review forums, C4 diagrams, a technology radar,
  automated fitness functions and policy guardrails. Use when the user asks to write an ADR,
  set up an architecture review board, define architecture principles or standards, draw C4
  diagrams, build a tech radar, add fitness functions, or make governance less of a bottleneck.
license: MIT
metadata:
  category: enterprise-architecture
  version: "1.0.0"
  tags: "enterprise, architecture governance, adr, c4 model, tech radar, fitness functions, guardrails, review board"
---

# Architecture Governance

Governance exists so that many teams can make good, consistent decisions quickly, and so the
organisation remembers why it made them. Good governance is mostly *decentralised and
automated*: teams decide, a small set of principles and guardrails keeps them aligned, decisions
are written down, and machines check the rules that matter. Bad governance is a queue in front of
a committee.

## When to use

- Writing, reviewing or restructuring an ADR or decision log.
- Designing or reforming an architecture review board, design authority or advisory forum.
- Defining architecture principles, standards or guardrails for several teams.
- Drawing or reviewing C4 diagrams (system context, container, component).
- Building or refreshing a technology radar.
- Turning architecture rules into automated checks (fitness functions, policy as code).

## When not to use

- Choosing an architecture style for one system: use `architecture-patterns` or `system-design`.
- Azure-specific policy, management group and subscription design: use `azure-landing-zones`.
- Compliance controls and threat models: use `threat-modeling-compliance`.
- General developer documentation (READMEs, API docs): use `documentation`.
- Internal developer platform and golden paths: use `platform-engineering`.

## Core principles

1. **Architecture is the accumulation of decisions.** Record the significant ones (structure,
   key quality attributes, hard to reverse) with their context, options and trade-offs.
2. **Decide close to the work, advise from the edges.** Anyone can make an architectural
   decision if they first seek advice from the people affected and the relevant experts
   (the *advice process*). Architects coach and connect; they do not hold a veto by default.
3. **Principles before rules, guardrails before gates.** A short list of testable principles
   explains *why*. Guardrails (defaults, templates, policies) make the right thing the easy
   thing. Manual approval gates are the last resort for irreversible, high-blast-radius choices.
4. **Automate what you can verify.** If a rule matters, encode it as a fitness function or
   policy that runs in the pipeline or platform. Unverified standards decay into folklore.
5. **Monitor first, then restrict.** Start a new control in audit mode, learn its real impact,
   then enforce. Do not block what you do not yet understand.
6. **Make it visible.** Decision logs, diagrams, radar and principles live in the open, next to
   the code or in one shared place, so people can find them without asking.

## Workflow

### 1. Diagnose the current state (ask before producing anything)

Ask or check:

- How many teams and systems are in scope? Who decides architecture today, and how long does a
  decision take from proposal to answer?
- Is there an existing review board, standards document, ADR log or radar? Is it used?
- What went wrong recently that governance should have caught (outage, security finding,
  duplicated platform, vendor lock-in)?
- Which regulatory or contractual obligations need evidence (audit trails, approvals)?
- Where do the teams keep code and docs (one repo per service, monorepo, wiki)?

Output a one-paragraph diagnosis: what is slow, what is unsafe, what is missing.

### 2. Define the decision rights

Produce a small table of decision types and who decides, who must be consulted, and who is
informed. Use the [decision rights table](references/review-forums-and-radar.md#decision-rights)
as a starting point. Default to *team decides with advice*. Reserve central approval for a short
list such as new cloud providers, new data stores holding regulated data, identity providers,
and anything that changes the organisation's risk posture.

### 3. Write or refine the architecture principles

- Aim for 8–15 principles, written with the teams, not for them.
- Each principle has a statement, a rationale and implications (what you will and will not do).
- Make each one specific and testable; drop platitudes such as "use best practices".
- Use [assets/architecture-principle-template.md](assets/architecture-principle-template.md).

### 4. Set up the decision log (ADRs)

- Create `docs/decisions/` (or `docs/adr/`) in each repository, plus one cross-cutting log for
  enterprise-wide decisions.
- Copy [assets/adr-template.md](assets/adr-template.md). Number files `NNNN-kebab-title.md`.
- Write ADR 0001 "Record architecture decisions" so the practice is itself recorded.
- For brownfield systems, back-fill ADRs for the known big past decisions.
- Treat the log as append-only: never rewrite an accepted ADR; supersede it with a new one and
  link both ways.
- Detail: [references/adr-practice.md](references/adr-practice.md).

### 5. Stand up a lightweight advisory forum

Replace a gatekeeping review board with a regular, open architecture advisory forum (for
example weekly, one hour) whose job is to give advice on proposed ADRs, review spikes and
revisit old decisions. Decision owners keep the decision. Keep a small, explicit list of
"must consult" topics (security, personal data, shared APIs, cost above a threshold).
Detail: [references/review-forums-and-radar.md](references/review-forums-and-radar.md).

### 6. Draw the C4 views that add value

- For each system: a **system context** diagram and a **container** diagram are enough for most
  teams. Add component diagrams only for complex containers; skip code diagrams unless generated.
- For the enterprise: a **system landscape** diagram showing systems, people and ownership.
- Keep diagrams as code next to the system so they are reviewed with changes.
- Detail and examples: [references/c4-diagrams.md](references/c4-diagrams.md).

### 7. Build the technology radar

Run a workshop to place technologies, tools, platforms and techniques in Adopt / Trial / Assess /
Hold rings. Publish it, link ADRs to radar entries, and refresh it at least yearly (twice is
better). Detail: [references/review-forums-and-radar.md](references/review-forums-and-radar.md#technology-radar).

### 8. Encode guardrails and fitness functions

- Turn each testable principle into one or more fitness functions: dependency rules, latency
  budgets, "no PII in logs", required pipeline stages, allowed regions.
- Put them in the delivery pipeline and the platform (policy as code). Start in audit mode.
- Detail and examples: [references/fitness-functions.md](references/fitness-functions.md).

### 9. Review the governance itself

Every quarter, measure decision lead time, number of ADRs written per team, guardrail
violations, exemptions granted, and forum attendance. Remove rules nobody needs.

## Decision guide

| If… | Prefer… | Because… |
|-----|---------|----------|
| A decision is reversible and local to one team | Team decides, writes a short ADR, informs the forum | Speed matters more than central consistency |
| A decision affects other teams' APIs or data | Advice process with named consultees; ADR records advice received | Affected parties are heard without a committee queue |
| A decision is irreversible or changes enterprise risk (new IdP, new cloud, regulated data store) | Explicit approval by a named authority, recorded in the ADR | The blast radius justifies a gate |
| A rule can be checked by a machine | Fitness function or policy in audit mode, then enforce | Automation scales; reviewers do not |
| A rule cannot be checked automatically | Checklist in the PR or ADR template | Cheap reminder without a meeting |
| Many teams pick the same technology independently | Add to radar as Trial/Adopt and offer a paved road | Guidance beats prohibition |
| A technology causes repeated incidents | Move to Hold; write an ADR with the migration path | Stops new use without breaking existing systems |
| Diagrams drift from reality | Diagrams as code in the repo, reviewed in PRs | Changes and diagrams travel together |
| You need an enterprise-wide view | C4 system landscape plus a service catalogue | One picture of systems, owners and dependencies |
| Teams bypass governance | Treat it as a signal the process is too slow; fix the process, then the behaviour | Punishment drives decisions underground |

## Patterns and anti-patterns

```text
✅ ADR states context, options considered (including rejected ones), decision, consequences,
   confidence level and advice received; status moves Proposed -> Accepted -> Superseded by 0042.
❌ ADR says "We chose Kafka." No context, no alternatives, no trade-offs. In a year nobody can
   tell whether the decision still holds.

✅ Principle: "Services own their data. Other services read it through published APIs or events,
   never through direct database access." Implication: no shared schemas across teams.
❌ Principle: "We value quality and scalability." Not testable, implies nothing.

✅ Guardrail: deployment pipeline fails when a container depends on a library on the Hold ring
   (after a month in warn-only mode).
❌ Gate: every change needs a slot at the monthly architecture board.

✅ Forum: open weekly session; decision owner presents a proposed ADR; attendees advise;
   the owner decides and records the advice.
❌ Shadow architecture: senior architects quietly overturn team decisions after the fact.
```

## Checklist

- [ ] Decision rights table exists and names who decides, who is consulted, who is informed.
- [ ] 8–15 architecture principles, each with rationale and implications, published.
- [ ] Every repository has a decision log with ADR 0001 and a template.
- [ ] Accepted ADRs are never edited in substance; changes are new superseding ADRs linked both ways.
- [ ] Each ADR lists options considered, trade-offs, confidence and advice received.
- [ ] Each system has a current system context and container diagram stored as code.
- [ ] An enterprise system landscape view exists with owners.
- [ ] Technology radar published with a refresh date no older than 12 months.
- [ ] Each testable principle maps to at least one automated fitness function or policy.
- [ ] New policies start in audit mode with a date to switch to enforce.
- [ ] Exemption process exists, is time-bound and is recorded as an ADR.
- [ ] Governance metrics (decision lead time, exemptions, violations) are reviewed quarterly.

## Sharp edges

- **The board becomes the bottleneck** — symptom: weeks of waiting for a review slot, teams
  pre-deciding and "presenting for approval". Cause: central approval for every change. Fix:
  advice process, explicit must-consult list, approval only for the short irreversible list.
- **ADRs written after the fact as paperwork** — symptom: ADRs all dated on audit week, no
  rejected options. Cause: ADRs treated as compliance artefacts. Fix: make the ADR the proposal
  that the forum reviews; no ADR, no agenda slot.
- **Editing accepted ADRs** — symptom: history lost, contradictory decisions. Fix: append-only;
  supersede and link.
- **Principles nobody can test** — symptom: every design "complies". Fix: rewrite each principle
  with implications and at least one check.
- **Guardrails switched straight to deny** — symptom: blocked deployments, mass exemptions. Fix:
  audit first, communicate, then enforce; keep a fast exemption path.
- **Radar as a ban list** — symptom: Hold ring is long, Adopt ring is stale. Fix: rebuild it with
  practitioners, refresh on a schedule, explain each move.
- **Diagram sprawl** — symptom: dozens of boxes-and-lines drawings with no legend, none current.
  Fix: C4 levels, a key on every diagram, diagrams as code, delete stale ones.
- **Only the loudest voices take part** — symptom: the same five people at every forum. Fix:
  rotate presenters, invite affected teams by name, ask quieter attendees directly.

## Related skills

- `architecture-patterns`, `system-design` — the content of the decisions being governed.
- `strategic-ddd` — boundaries and ownership that decision rights should follow.
- `azure-landing-zones`, `azure-well-architected` — Azure policy, management groups and review.
- `platform-engineering` — paved roads that make guardrails the default.
- `threat-modeling-compliance` — security and regulatory evidence.
- `documentation` — docs-as-code tooling for decision logs and diagrams.
- `devops-cicd` — wiring fitness functions into pipelines.
- `software-lifecycle` — stage gates, evidence and decision traceability.

## Reference files

| File | Read it when |
|------|--------------|
| [references/adr-practice.md](references/adr-practice.md) | Writing, reviewing or organising ADRs and decision logs |
| [references/c4-diagrams.md](references/c4-diagrams.md) | Drawing or reviewing C4 diagrams, or choosing diagram tooling |
| [references/fitness-functions.md](references/fitness-functions.md) | Turning principles into automated checks and policy guardrails |
| [references/review-forums-and-radar.md](references/review-forums-and-radar.md) | Designing decision rights, an advisory forum or a technology radar |
| [assets/adr-template.md](assets/adr-template.md) | Starting a new ADR |
| [assets/architecture-principle-template.md](assets/architecture-principle-template.md) | Writing an architecture principle |

## Sources

- [Maintain an architecture decision record (Azure Well-Architected Framework)](https://learn.microsoft.com/en-us/azure/well-architected/architect-role/architecture-decision-record) — ADR contents, append-only log, superseding, confidence level.
- [Architectural Decision Records (adr.github.io)](https://adr.github.io) — AD, ASR, ADR and decision log definitions.
- [MADR template (adr.github.io/madr)](https://adr.github.io/madr) — section structure used in the ADR template.
- [Scaling the Practice of Architecture, Conversationally (Andrew Harmel-Law, martinfowler.com)](https://martinfowler.com/articles/scaling-architecture-conversationally.html) — advice process, advisory forum, team-sourced principles, own tech radar, failure modes.
- [Software Architecture Guide (martinfowler.com)](https://martinfowler.com/architecture) — architecture as "the important stuff"; architect role.
- [C4 model](https://c4model.com) and [C4 diagrams](https://c4model.com/diagrams) — levels of diagram; context and container diagrams suffice for most teams.
- [Mermaid C4 diagrams](https://mermaid.js.org/syntax/c4.html) — C4 diagram types and syntax used in the diagrams-as-code example.
- [Build your own technology radar (Thoughtworks)](https://www.thoughtworks.com/insights/blog/build-your-own-technology-radar) — rings, quadrants, build session, refresh frequency.
- [Fitness function-driven development (Thoughtworks)](https://www.thoughtworks.com/en-us/insights/articles/fitness-function-driven-development) — definition and examples of fitness functions in pipelines.
- [Enforce cloud governance policies (Cloud Adoption Framework)](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/govern/enforce-cloud-governance-policies) — automate enforcement, monitor first then restrict, policy as code, scope inheritance.
