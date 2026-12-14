# Cutover runbook

Workload / dependency group: ______  Wave or phase: ______  Planned window: ______

## Roles

| Role | Name | Contact |
|------|------|---------|
| Cutover lead | | |
| Go / no-go and rollback decision owner | | |
| Business verifier | | |
| Database lead | | |
| Application lead | | |
| Network / platform lead | | |
| Communications | | |

## Go / no-go criteria (all must be true)

- [ ] Reconciliation green for ______ consecutive days
- [ ] Performance test at ______ × peak passed
- [ ] Runbook and rollback rehearsed in a production-like environment on ______
- [ ] Monitoring dashboards and alerts for the new system live
- [ ] Support and hypercare staffing confirmed
- [ ] Stakeholders and users notified

## Rollback criteria (any one triggers the decision)

- Critical business process ______ fails verification
- Error rate above ______ for ______ minutes
- Reconciliation difference above ______
- Data path cannot complete within the window

Rollback is feasible until: ______ (for example, before legacy objects are removed).
Data loss accepted on rollback after go-live: ______ (agreed by ______).

## Steps

| # | Step | Owner | Start | Duration | Verification | Done |
|---|------|-------|-------|----------|--------------|------|
| 1 | Announce start, enable maintenance mode or freeze writes | | | | | |
| 2 | Drain queues and in-flight work | | | | | |
| 3 | Final sync | | | | Sync lag = 0 | |
| 4 | Reconcile (counts, checksums, business totals) | | | | Within tolerance | |
| 5 | Switch system of record and routing (progressive if possible: 5% → 50% → 100%) | | | | | |
| 6 | Business verification of critical journeys | | | | Signed off by business verifier | |
| 7 | Lift freeze, announce completion | | | | | |

## Rollback steps

| # | Step | Owner | Duration | Verification |
|---|------|-------|----------|--------------|
| R1 | Route traffic back to legacy (0%) | | | |
| R2 | Reverse-sync or replay transactions made since switch (if applicable) | | | |
| R3 | Reconcile legacy | | | |
| R4 | Announce rollback and next steps | | | |

## After cutover

- Hypercare period: ______ (monitoring, war room hours, escalation path)
- Fallback period (legacy kept available): until ______
- Decommission tasks and owners:
- Transitional components to remove and dates:
- Lessons learned review date:
