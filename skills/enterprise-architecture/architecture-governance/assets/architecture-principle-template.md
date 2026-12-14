# Architecture principle template

Copy one block per principle into `docs/architecture/principles.md`. Aim for 8–15 principles in
total, written with the teams. Each must be specific, testable, linked to strategy and
architectural (not a general engineering practice).

---

## P{n}. {Name, short and memorable}

**Statement:** {One sentence that a team can apply to a design decision.}

**Rationale:** {Why this matters to the business or the platform. Link to strategy, risks or
past incidents.}

**Implications:**

- We will {concrete consequence}.
- We will not {concrete thing this rules out}.
- Teams need {capability, platform feature or skill} to follow it.

**How we check it:** {Fitness function, policy, review question or metric.}

**Exceptions:** {When it may be broken, and how that is recorded (an ADR).}

---

## Example

## P3. Services own their data

**Statement:** Each service is the only writer and reader of its data store; other services
access that data through the owner's published API or events.

**Rationale:** Shared databases couple release schedules and hide contracts; past incidents
(INC-1234) came from schema changes breaking another team's reports.

**Implications:**

- We will publish events or APIs for data other teams need.
- We will not grant other services credentials to our database.
- Analytics needs are met through the data platform's ingestion, not direct reads.

**How we check it:** CI fails if a service's configuration references another service's
database; access reviews show one application identity per database.

**Exceptions:** Time-bound migrations from legacy systems, recorded in an ADR with an end date.
