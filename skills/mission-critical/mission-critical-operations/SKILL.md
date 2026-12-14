---
name: mission-critical-operations
description: >-
  Defines how mission-critical workloads are operated day to day and in a crisis: automation-first
  runbooks, incident management roles and severity, on-call design, change management through
  pipelines, disaster recovery drills with failover and failback, secret, key and certificate
  rotation, quota and capacity management, access control for operators, and recurring
  operational reviews, with Azure implementation notes. Use when the user asks for runbooks, an
  incident process, on-call setup, DR drill plan, key or certificate rotation, capacity or quota
  planning, or an operations review for a highly available workload.
license: MIT
metadata:
  category: mission-critical
  version: "1.0.0"
  tags: "mission-critical, operations, runbooks, incident management, on-call, disaster recovery, key rotation, capacity, quotas, change management"
---

# Mission-Critical Operations

A mission-critical architecture only delivers its target if it is operated the same way every
time, including at 3 a.m. during a regional outage. Microsoft's guidance rests operations on two
principles: automation wherever possible, and configuration as code. People still matter: they
decide, communicate and improve. Good looks like this: routine operations run from pipelines, not
portals; nobody holds standing write access; every alert is actionable and leads to a runbook;
failover is automated and rehearsed; secrets and certificates rotate without anyone noticing;
capacity is planned for the failover case; and each incident or drill makes the system better.

## When to use

- Writing or reviewing runbooks and operational automation.
- Designing the incident management process, severity levels and on-call rotation.
- Planning DR drills, failover and failback procedures.
- Automating secret, key and certificate rotation.
- Managing quotas and capacity for scale-out and failover.
- Running recurring operational reviews.

## When not to use

- Defining SLOs, error budgets and the postmortem format: use `reliability-engineering`.
- Building monitoring pipelines and dashboards: use `monitoring-logging` and `azure-observability`.
- Designing the health model itself: use `health-modeling`.
- Release process design: use `zero-downtime-deployment`.
- Organisation-wide governance and policy design: use `architecture-governance` and
  `azure-landing-zones`.

## Core principles

1. **Automate operations; codify configuration.** Routine changes, including rotation and
   permissions, go through code and pipelines. Manual changes only in emergencies, then reconciled
   back into source.
2. **No standing write access.** Just-in-time elevation (for example Microsoft Entra Privileged
   Identity Management), break-glass accounts for identity provider failure.
3. **Only actionable alerts.** Each alert has an audience, a channel and a runbook. Remove noise
   continuously.
4. **Mitigate first, diagnose second.** If impact starts near a change, roll the change back.
5. **Rehearse recovery.** Failover, failback and restore are practised on non-production
   resources before they are needed.
6. **Plan capacity for the bad day.** Quota is permission, not capacity; failover demand meets
   everyone else's failover demand.
7. **Continuous improvement.** Every incident, drill and review produces tracked changes to
   design, health model, alerts or runbooks.

## Workflow

### 1. Inventory operational tasks

List routine tasks (scaling, rotation, patching, upgrades, image cleanup, access reviews) and
exceptional tasks (stamp removal, regional failover, data restore, emergency release). For each:
trigger, owner, automation status, runbook link, last executed. Target: every routine task
automated; every exceptional task codified in a pipeline or script and rehearsed.

### 2. Write runbooks as code

Runbooks are version-controlled documents that call scripts or pipeline jobs, with an offline
copy available if the documentation platform is down. See
[references/runbooks-and-automation.md](references/runbooks-and-automation.md).

### 3. Set up incident management

Roles, severity levels, escalation paths, communication cadence and channels, mitigation options,
and the link to the DR plan for disaster-level incidents. See
[references/incident-and-change-management.md](references/incident-and-change-management.md).

### 4. Design on-call

Rotation, handover, escalation, tooling access (pre-approved just-in-time roles), load limits,
and the alert routing from the health model.

### 5. Plan DR drills

Schedule failover, failback and restore drills; measure RTO and RPO; feed results back. Use
[assets/dr-drill-runbook-template.md](assets/dr-drill-runbook-template.md) and coordinate fault
injection with `resilience-testing`.

### 6. Automate secrets, keys and certificates

Managed identities first; Key Vault per stamp plus one for global resources; automated rotation;
near-expiry alerts; re-read secrets on authorization failure. See
[references/secrets-and-certificates.md](references/secrets-and-certificates.md).

### 7. Manage quota and capacity

Model peak and failover demand per region; check quotas; decide on capacity reservations for
critical compute; alert on quota usage. See
[references/capacity-and-quotas.md](references/capacity-and-quotas.md).

### 8. Run operational reviews

Weekly and monthly reviews of incidents, alerts, drills, capacity, changes and the improvement
backlog. Use [assets/operational-review-template.md](assets/operational-review-template.md).

## Decision guide

| Situation | Approach |
|-----------|----------|
| Routine change (scale, rotate, permission) | Pipeline or scheduled automation from source control; no portal |
| Emergency change during an incident | Just-in-time access, change recorded in the incident timeline, reconciled into source afterwards |
| Active-active stamp failure | Health model plus global router removes the stamp; autoscale absorbs load; no human failover step |
| Active-passive component failure (for example single-write database) | Failover codified in a pipeline, triggered by health signal or incident decision |
| Impact starts close to a deployment | Roll back first (see `zero-downtime-deployment`) |
| Disaster-level incident (region loss) | Activate the DR plan; failover runbook with named owners per step |
| Failback | Controlled, planned, during low traffic, never combined with a release |
| Identity provider unavailable | Break-glass accounts with monitored use |
| Secret leaked or suspected | Rotate through the pipeline immediately; re-retrieval logic keeps apps working |
| Quota close to limit | Request increase in advance; quota alerts; capacity reservation where capacity must be certain |

## Patterns and anti-patterns

| Do | Avoid |
|----|-------|
| Runbooks that call tested scripts | Runbooks that are screenshots of the portal |
| PIM / just-in-time elevation with approval and audit | Permanent Owner or Contributor for operators |
| Alerts from health-state changes routed to owners | Hundreds of resource alerts to one shared mailbox |
| Clear incident roles and a communication cadence | Everyone debugging, nobody communicating |
| Rotation automated, with expiry alerts as a safety net | Calendar reminders to renew certificates |
| Resource locks on long-lived global resources | Locks on ephemeral stamp resources that block the pipeline |
| Drill on non-production, measure, improve | First failover attempt during a real outage |
| Capacity modelled for failover | Sizing each region for its own peak only |

## Checklist

- [ ] All routine operations automated from source control; manual changes reconciled.
- [ ] No standing write access; PIM or equivalent; break-glass accounts tested and monitored.
- [ ] Every alert actionable, routed to an owner, linked to a runbook.
- [ ] Runbooks version-controlled with offline copies; scripts independent of the portal.
- [ ] Incident roles, severity levels, escalation and communication plans documented and known.
- [ ] On-call rotation with handover, escalation and pre-approved access.
- [ ] Failover automated (active-active: no human step); failback controlled and documented.
- [ ] DR and restore drills scheduled, run on non-production, measured against RTO/RPO.
- [ ] Managed identities used where possible; Key Vault per stamp and one global; rotation
      automated; near-expiry alerts; re-retrieval on authorization failure.
- [ ] Certificates managed by the platform where possible; own certificates auto-renewed and
      monitored.
- [ ] Quotas reviewed against peak plus failover demand; quota alerts; capacity reservations
      decided for critical compute.
- [ ] Azure Policy enforces the baseline (diagnostics, configuration); locks only on global
      resources.
- [ ] Platform versions (for example AKS and its add-ons) upgraded on a schedule; old images purged.
- [ ] Operational review held on a schedule; improvement backlog tracked.

## Sharp edges

- **Quota is not capacity.** An approved quota does not reserve or guarantee capacity. During a
  regional outage many customers fail over to the same regions.
- **Capacity reservations cost money unused.** They are billed at the VM rate whether or not they
  are used; reserve only what failover truly needs.
- **Key Vault after a regional failover is read-only.** You cannot change properties, access
  policies or firewall settings, and Private Link connections can take up to 20 minutes to
  re-establish. Per-stamp vaults avoid depending on this.
- **Break-glass accounts that nobody tested** fail when the identity provider is down. Test them,
  monitor their use, protect their credentials offline.
- **Runbooks that need the portal** fail when the portal or its region is impaired.
- **Manual fixes during incidents create drift.** Reconcile them into source the same day.
- **Resource locks on stamps** block the pipeline from replacing them.
- **Failback is harder than failover** and often has data reconciliation; plan it.
- **Alert fatigue hides real incidents.** Measure alert actionability and prune.
- **Automation is code.** Test it like code; an untested failover script is a new failure mode.

## Related skills

- `reliability-engineering` — SLOs, error budgets, postmortems.
- `health-modeling` — the signals that drive alerts and automation.
- `resilience-testing` — fault injection used in drills and game days.
- `zero-downtime-deployment` — change process and rollback.
- `multi-region-data` — data failover, failback and restore details.
- `global-traffic-routing` — stamp removal and router failover runbooks.
- `azure-identity-security`, `azure-observability`, `azure-iac-bicep`, `monitoring-logging`.

## Reference files

| File | Read it when |
|------|--------------|
| [references/runbooks-and-automation.md](references/runbooks-and-automation.md) | You write runbooks, automate routine operations or design operator access |
| [references/incident-and-change-management.md](references/incident-and-change-management.md) | You set up incident roles, severity, on-call, communication and change management |
| [references/secrets-and-certificates.md](references/secrets-and-certificates.md) | You automate secret, key and certificate lifecycle |
| [references/capacity-and-quotas.md](references/capacity-and-quotas.md) | You plan capacity, quotas and reservations for failover |
| [assets/dr-drill-runbook-template.md](assets/dr-drill-runbook-template.md) | You plan and run a DR drill |
| [assets/operational-review-template.md](assets/operational-review-template.md) | You run a recurring operations review |

## Sources

- [Operational procedures for mission-critical workloads](https://learn.microsoft.com/en-us/azure/well-architected/mission-critical/mission-critical-operational-procedures) — automation, configuration as code, access, failover automation, secrets, alerts, policy, locks, upgrades.
- [Develop an incident management practice](https://learn.microsoft.com/en-us/azure/well-architected/design-guides/incident-management) — roles, severity, communication, mitigation strategies.
- [Develop a disaster recovery plan for multi-region deployments](https://learn.microsoft.com/en-us/azure/well-architected/design-guides/disaster-recovery) — tiers, failover and failback runbooks, drills.
- [Azure Key Vault reliability, failover and backup](https://learn.microsoft.com/en-us/azure/key-vault/general/disaster-recovery-guidance) — read-only after failover, Private Link reconnection, backups, soft delete and purge protection.
- [Quotas overview](https://learn.microsoft.com/en-us/azure/quotas/quotas-overview) — adjustable and non-adjustable quotas, Quota API, alerts, quota is not capacity.
- [On-demand capacity reservation](https://learn.microsoft.com/en-us/azure/virtual-machines/capacity-reservation-overview) — reserving compute per region or zone, billing, SLA, limitations.
- [Architecture strategies for safe deployment practices](https://learn.microsoft.com/en-us/azure/well-architected/operational-excellence/safe-deployments) — emergency deployment protocol, change halting.
