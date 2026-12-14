# ADR practice

How to write, store, review and evolve Architecture Decision Records.

## Vocabulary

| Term | Meaning |
|------|---------|
| Architectural decision (AD) | A justified design choice that addresses an architecturally significant requirement. |
| Architecturally significant requirement (ASR) | A requirement with a measurable effect on the architecture and quality of a system. |
| Architecture decision record (ADR) | A document that captures one AD with its rationale, trade-offs and consequences. |
| Decision log | The collection of ADRs for a project, system or organisation. |

## What deserves an ADR

Record a decision when it:

- changes the system's structure (new service, new data store, new integration style);
- affects a key quality attribute (availability target, latency budget, security model, cost);
- is hard or expensive to reverse (vendor, protocol, data model shared with others);
- contradicts an architecture principle or the technology radar (record why);
- was debated, so the next person does not reopen it without new information.

Do not write ADRs for routine choices covered by a paved road or an existing standard. Link to
the standard instead.

## Anatomy of a good ADR

The [template](../assets/adr-template.md) follows the MADR structure with two additions from
practice (confidence and advice received).

| Section | Write | Avoid |
|---------|-------|-------|
| Title | Short imperative phrase: "Use PostgreSQL for the order service" | "Database discussion" |
| Status | proposed, accepted, rejected, deprecated, superseded by NNNN | Leaving status empty |
| Context and problem statement | The forces: requirements, constraints, deadlines, current pain | Solution language in the problem |
| Decision drivers | The 3–6 criteria that decide it, ideally linked to principles or quality attributes | A list of every possible quality |
| Considered options | At least two real options, including "do nothing" when relevant | Straw-man options nobody would pick |
| Decision outcome | Chosen option and the reason in one or two sentences | Hedging |
| Consequences | Good, bad and neutral; what becomes easier and harder; follow-up work | Hiding the downsides |
| Confidence | High / medium / low, and what would make you revisit | Implying certainty you do not have |
| Confirmation | How compliance will be checked (fitness function, review, test) | "Teams will follow it" |
| Advice received | Who was consulted, when, and what they said, including dissent | Omitting advice you did not follow |

Write pithy, factual records. If more design material exists, link to it, but the ADR must stand
on its own.

### Y-statement shortcut

For small decisions, a one-sentence Y-statement can replace the full template:

> In the context of *the order service needing durable storage*, facing *multi-row transactional
> updates and a team skilled in SQL*, we decided for *PostgreSQL* and neglected *a document
> store*, to achieve *transactional integrity and familiar tooling*, accepting *schema migrations
> on every model change*.

## Lifecycle

```text
proposed ──(advice sought, forum discussion)──> accepted ──> deprecated
    │                                              │
    └──> rejected (kept in the log)                └──> superseded by NNNN (new ADR links back)
```

Rules:

1. The log is **append-only**. Do not edit an accepted ADR's decision or rationale. Typos and
   broken links are fine to fix.
2. When a decision changes, write a new ADR that states what it supersedes; update the old ADR's
   status line to "Superseded by NNNN" and nothing else.
3. Split multi-phase decisions (short-term, mid-term, long-term) into separate ADRs.
4. Keep rejected proposals. They stop the same idea being re-proposed without new facts.
5. Revisit low-confidence ADRs on a date you set in the record.

## Where to store ADRs

| Scope | Location | Why |
|-------|----------|-----|
| One service or repo | `docs/decisions/NNNN-title.md` in that repo | Reviewed in the same pull requests as the code |
| Cross-cutting (platform, enterprise) | A dedicated `architecture-decisions` repository | One place for enterprise-wide choices; still PR-reviewed |
| Regulated evidence | Same as above, with PR approvals as the audit trail | Git history gives who, when and what |

Use pull requests as the review mechanism: the ADR is opened as `proposed`, comments carry the
advice, merging marks it `accepted`. Link the ADR from the code it affects (a README or a
comment at the module boundary).

## Back-filling a brownfield system

1. List the ten decisions that most shape the system today (platform, data stores, integration
   style, identity provider, deployment model).
2. For each, write a short ADR with status `accepted`, the real or best-known context, and
   confidence `low` where you are reconstructing.
3. Mark each as back-filled in the context section and date it today.
4. Add a revisit date for anything that looks wrong now.

## Review checklist for an ADR

- [ ] The problem is stated without presupposing the answer.
- [ ] At least two real options with pros and cons.
- [ ] Decision drivers link to principles, quality attributes or requirements.
- [ ] Consequences include costs and risks, not only benefits.
- [ ] Confidence stated; revisit trigger or date for low confidence.
- [ ] Advice recorded, including from affected teams and relevant experts.
- [ ] Confirmation says how compliance will be checked.
- [ ] Radar entries and principles affected are named.
- [ ] Supersedes / superseded-by links are correct in both files.
