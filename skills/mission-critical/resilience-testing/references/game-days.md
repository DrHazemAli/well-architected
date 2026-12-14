# Tabletop exercises, game days and failover drills

## Tabletop exercise

A discussion-based rehearsal. The facilitator presents a realistic incident (regional outage,
corrupted deployment, expired certificate, dependency outage) step by step; the team explains how
they would detect, respond and recover. Microsoft notes these often reveal assumptions that were
never tested. Every "we don't know" becomes a test in the testing strategy.

Format (60–90 minutes):

1. Scenario and starting signals (what the dashboard and alerts show).
2. Injects every 10–15 minutes (new information, a complication, a stakeholder question).
3. For each inject: who acts, which runbook, which tool, what is communicated.
4. Debrief: gaps in detection, runbooks, access, communication, decision rights.

## Game day

A live exercise in a pre-production environment (or carefully scoped production) where real faults
are injected under load and the on-call team responds as they would to a real incident.

| Phase | Activities |
|-------|-----------|
| Plan (2–4 weeks before) | Pick scenarios from the FMA; write hypotheses; book the environment; set stop conditions; inform stakeholders |
| Brief (day of) | Roles (incident manager, on-call, observers, fault operator); communication channel; abort word |
| Execute | Start load; inject faults; responders work from alerts and runbooks, not from knowledge of the plan |
| Recover | Confirm the system returns to steady state; fail back if a failover happened |
| Debrief | Timeline; time to detect/mitigate/recover; what worked; gaps; backlog items with owners |

Keep responders blind to the exact fault where possible; otherwise the game day tests the plan, not
the detection.

## Failover and failback drills

Microsoft's guidance:

- Test individual steps and the whole sequence: DNS or routing switchover, data replication
  consistency or backup restore, and client reconnection. Pieces tested in isolation miss
  coordination failures.
- Test failback to the primary; it is often more complex than failover.
- Validate that the failover environment has capacity for full traffic immediately.
- Use a dedicated environment for DR testing; validate restores outside production.
- If a drill misses RTO or RPO, analyse the gaps and update the DR plan.

Measure in every drill:

| Measure | How |
|---------|-----|
| Time to detect | From fault start to first actionable alert |
| Time to decide | From alert to the failover decision (automated or human) |
| Time to recover | From fault start to flows Healthy again (compare with RTO) |
| Data loss | Last write visible after failover vs last write before the fault (compare with RPO) |
| Failback time and data reconciliation | Same measures on the way back |

See `mission-critical-operations` for the DR drill runbook template and drill cadence.

## Cadence

Run experiments regularly to catch regressions and validate new dependencies; repeat after
architecture changes and after every unplanned outage. More frequent data changes need more
frequent restore tests.
