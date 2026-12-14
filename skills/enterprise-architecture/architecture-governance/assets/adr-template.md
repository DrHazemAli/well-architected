---
# Copy this file to docs/decisions/NNNN-short-title.md and fill it in.
# Structure follows MADR (https://adr.github.io/madr) plus "Confidence" and "Advice received".
status: proposed            # proposed | accepted | rejected | deprecated | superseded by NNNN
date: YYYY-MM-DD            # date of the last status change
decision-makers: []         # who is accountable for this decision
consulted: []               # people whose advice was sought (two-way)
informed: []                # people kept up to date (one-way)
supersedes: null            # e.g. 0007, or null
revisit-by: null            # date to re-examine, required when confidence is low
---

# NNNN. {Short imperative title, e.g. "Use PostgreSQL for the order service"}

## Context and problem statement

{Two to six sentences: the situation, the forces at play, the constraints and why a decision is
needed now. State the problem without presupposing the answer.}

## Decision drivers

- {Driver 1, linked to a principle or quality attribute, e.g. "P3 Services own their data"}
- {Driver 2, e.g. "p95 write latency under 50 ms at 2x current peak"}
- {Driver 3, e.g. "Team already operates this technology"}

## Considered options

1. {Option A}
2. {Option B}
3. {Option C, or "Do nothing / keep current approach"}

## Decision outcome

Chosen option: **{Option X}**, because {one or two sentences that tie it to the drivers}.

### Consequences

- Good: {what becomes easier or better}
- Bad: {what becomes harder, costlier or riskier, and how we will live with it}
- Neutral: {follow-up work, migrations, new skills needed}

### Confidence

{High | Medium | Low}. {What would make us revisit: a metric, a date, a vendor change.}

### Confirmation

{How compliance will be checked: fitness function name, policy, review step, test.}

## Pros and cons of the options

### {Option A}

- Good, because {…}
- Bad, because {…}

### {Option B}

- Good, because {…}
- Bad, because {…}

## Advice received

| Who (role) | Date | Advice | Followed? Why / why not |
|------------|------|--------|-------------------------|
| {Name, security lead} | YYYY-MM-DD | {summary} | {yes / partly / no, reason} |

## Related

- Principles: {P1, P3}
- Radar entries: {technology and ring, and any change proposed}
- Related ADRs: {NNNN}
- Supporting material: {links to spikes, benchmarks, diagrams}
