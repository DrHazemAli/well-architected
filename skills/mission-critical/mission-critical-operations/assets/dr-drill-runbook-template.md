# DR drill: <scenario>

| Field | Value |
|-------|-------|
| Drill ID / date (UTC) | |
| Environment (dedicated DR test environment preferred) | |
| Scenario | Region loss / stamp loss / data store failover / restore from backup |
| Workload tier and targets | RTO: ; RPO: |
| Drill lead / incident manager | |
| Participants | Operations, database, application owner, communications |
| Fault injection (if any) | Link to experiment (see resilience-testing) |
| Load during drill | Link to load test |

## Pre-drill checks

- [ ] Runbook version: <commit>; offline copy available
- [ ] Secondary capacity and quota confirmed
- [ ] Just-in-time access for participants tested
- [ ] Stakeholders informed; abort criteria agreed
- [ ] Baseline captured (health states, data markers for RPO measurement)

## Failover

| # | Action | Owner | Criteria | Start | End | Notes |
|---|--------|-------|----------|-------|-----|-------|
| 1 | Detect incident | Monitoring / operations | Alert or report received | | | |
| 2 | Assess severity | Incident manager | Classified with severity table | | | |
| 3 | Declare outage (if needed) | Senior ops / BCDR lead | High or Critical only | | | |
| 4 | Notify stakeholders | Communications lead | Communication plan followed | | | |
| 5 | Start runbook execution | Operations | Automated and manual steps started | | | |
| 6 | Prepare secondary infrastructure | Operations | Deployed or scaled, configuration validated | | | |
| 7 | Ensure data integrity | Operations / database | Data restored or failed over; integrity and RPO checked | | | |
| 8 | Recover applications | Operations / QA | Applications active; dependencies validated | | | |
| 9 | Traffic cutover | Operations | Users on secondary; DNS or router updated | | | |
| 10 | Close and document | Incident manager | Records updated | | | |

## Failback (controlled, approved change)

| # | Action | Owner | Criteria | Start | End |
|---|--------|-------|----------|-------|-----|
| 1 | Monitor primary health | Operations | All health checks pass | | |
| 2 | Assess business impact | Application owner | Low-traffic window, approvals | | |
| 3 | Review data synchronisation | Database / infra | Replication caught up; reconciliation plan | | |
| 4 | Communicate failback plan | Incident manager | Timeline and impact shared | | |
| 5 | Prepare primary | Infra / cloud | Pre-failback checklist complete | | |
| 6 | Initiate failback | Operations | Approved change, criteria met | | |
| 7 | Monitor progress | Operations | Errors, latency, data loss watched | | |
| 8 | Validate functionality | Application owner / QA | Smoke and regression tests pass | | |
| 9 | Finalise and close | Incident manager | Stable, informed, documented | | |

## Results

| Measure | Target | Measured |
|---------|--------|----------|
| Time to detect | | |
| Time to declare / decide | | |
| Time to recover (RTO) | | |
| Data loss (RPO) | | |
| Failback duration | | |
| Data reconciliation issues | | |

## Findings and actions

| Finding | Action | Owner | Due | Updates (runbook / FMA / health model / alerts) |
|---------|--------|-------|-----|------------------------------------------------|
| | | | | |

The step tables follow the example failover and failback runbooks in Microsoft's disaster recovery
design guide; adapt owners to your organisation.
