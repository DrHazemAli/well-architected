# Decision rights, advisory forums and the technology radar

## Decision rights

Start from this table and adjust it with the teams. "Decides" means accountable for the decision
and its ADR. "Must consult" means the decision-taker must seek and record their advice, not
obtain their approval, unless the row says "approves".

| Decision type | Decides | Must consult | Informed |
|---------------|---------|--------------|----------|
| Internal design of one service (modules, libraries on the radar's Adopt/Trial rings) | Owning team | — | Forum (via ADR log) |
| New library or tool on Assess/Hold, or not on the radar | Owning team | Radar maintainers, security | Forum |
| Change to a published API or event contract | Owning team | Leads of consuming teams | All consumers |
| New data store or change to data classification | Owning team | Data/privacy lead, security | Forum |
| Personal or regulated data processing | Owning team | Privacy/legal, security | Data protection officer |
| Cross-team integration style or shared platform component | Platform or domain architect | Affected teams | Forum |
| New cloud provider, identity provider or core platform | Named authority **approves** (for example CTO or design authority) | All engineering leads, security, finance | Organisation |
| Exemption from a guardrail | Guardrail owner **approves** (time-bound) | Security if security-related | Forum |

Rules that keep this fast:

- Publish a "who to consult for what" checklist with named people or groups.
- Advice is time-boxed: if consultees do not respond within an agreed period (for example five
  working days), the decision-taker may proceed and records the silence.
- Decision-takers are not obliged to follow advice, but must record it and why they differed.
- Only the rows marked "approves" are gates.

## The advice process

The rule: anyone can make an architectural decision, provided that before deciding they consult
everyone meaningfully affected and people with relevant expertise. The aim is a broad range of
input, not consensus.

Four supporting elements make it work:

1. **Decision records** — ADRs with an "advice received" section.
2. **Architecture advisory forum** — an open, regular meeting for advice, not approval.
3. **Team-sourced principles** — 8–15 specific, testable principles; ADRs say which apply and
   flag conflicts.
4. **Your own technology radar** — ADRs note relevant radar entries and proposed changes.

### Running the architecture advisory forum

- Cadence: weekly, one hour, open to anyone; team representatives attend.
- Standing agenda:
  1. New spikes or experiments (5 min each).
  2. Proposed ADRs: owner presents context and options; attendees advise.
  3. Time-boxed review of an existing decision (is it still right?).
  4. Key metrics: guardrail violations, exemptions, cloud spend trends.
  5. Any other business.
- The decision owner keeps the decision. Attendees can advise or suggest other people to consult.
- Publish notes and link them from the ADRs discussed.

### Failure modes to watch

| Failure mode | Signal | Response |
|--------------|--------|----------|
| Narrow participation | Same few voices every week | Invite affected teams by name; rotate presenters; ask quieter people directly |
| Off-the-grid decisions | Significant change shipped without an ADR | Treat as a learning moment; write the ADR together afterwards |
| Shadow architecture | Architects override or remake team decisions | Stop it; it destroys trust and the benefits of the process |
| Mistakes by less experienced deciders | A decision proves wrong | Share the lesson; supersede the ADR; do not punish |

## When a formal review board is still right

Keep a formal design authority only for the "approves" rows above, and for regulated contexts
where an approval record is required. Make it fast:

- A published intake template (the ADR itself) and a service level for a response.
- Decisions recorded in the ADR, not in meeting minutes.
- Reviewers check the ADR against principles, guardrails and the radar; they do not redesign.

## Technology radar

A radar places technologies in four rings:

| Ring | Meaning |
|------|---------|
| Adopt | Default choice; use it where it fits. |
| Trial | Worth pursuing; use on a low-risk project to learn strengths and weaknesses. |
| Assess | Worth exploring through spikes and research; not for production yet. |
| Hold | Do not start new work with it; existing use may continue (with a plan if needed). |

Quadrants are typically Techniques; Tools; Platforms; Languages & Frameworks. An enterprise may
change them, for example adding a quadrant for packaged software.

### Building the radar

1. Invite senior practitioners from the teams (not only architects). Above roughly 30 people, or
   across many locations, run several sessions and merge the results.
2. Each participant writes nominations on sticky notes and places them in a ring, one quadrant
   at a time.
3. The facilitator groups duplicates; the group discusses each item and agrees its ring.
4. A volunteer writes a short description of each placement and the reason.
5. Review existing entries: move, keep, or let them fade.
6. Publish (a spreadsheet or a generated radar page) with the date and the owners.

Refresh at least once a year; twice is better. Link ADRs to radar entries in both directions.

### Using the radar in governance

- Adopt and Trial items are pre-approved for teams; no extra consultation needed.
- Assess items need a spike ADR before production use.
- Hold items in new work need an ADR with explicit approval or an exemption.
- A fitness function can flag dependencies on Hold items in CI (warn first, then fail).
