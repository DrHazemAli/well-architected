# Runbooks, automation and operator access

## Automation first

Microsoft's mission-critical operational guidance: operations rest on automation wherever possible
and configuration as code. Manage configuration settings and updates as code; enforce change
management through code even for routine operations such as key or secret rotation and permission
management; avoid manual changes except in emergencies, and reconcile any manual change back into
the source repository to avoid drift.

| Operation | Automate with | Notes |
|-----------|---------------|-------|
| Scale | Platform-native autoscale; scheduled pipeline jobs where autoscale is unavailable | Scale units group several services |
| Stamp add/remove | Stamp pipeline (IaC) | Same pipeline as releases |
| Failover (active-active) | Health model + global router + autoscale | No human step |
| Failover (active-passive component) | Pipeline job or script, triggered by health signal or decision | Codified, tested |
| Secret, key, certificate rotation | Key Vault rotation, pipeline jobs | Expiry alerts as safety net |
| Platform upgrades (for example AKS and add-ons such as cert-manager, Key Vault CSI) | Scheduled upgrade pipeline through environments | Older versions lose support |
| Image cleanup | Scheduled registry purge | Keep images of deployed releases |
| Configuration baseline | Azure Policy | Diagnostics, required settings |
| Backups | Platform-native, aligned with RTO/RPO and retention | Long-term retention strategy |

## Runbook structure

Every runbook answers the same questions in the same order:

1. **Purpose and trigger** — which alert, health state or decision starts it.
2. **Preconditions** — what must be true; what to check first (capacity, related incidents).
3. **Access** — which just-in-time role is needed and how to get it quickly.
4. **Steps** — each step names an owner, a command or pipeline job, the expected result and how to
   verify it. Prefer "run job X" over typed commands.
5. **Abort and rollback** — how to undo each step.
6. **Communication** — who is told what, when.
7. **Completion criteria** — how you know it worked; what to record.
8. **Follow-up** — reconciliation into source, backlog items.

Keep runbooks in version control next to the code, review them like code, and keep an offline or
printable copy reachable when the normal tooling is down. Scripts must run without the cloud
portal.

## Operator access

- Zero trust in production: operations happen through CI/CD or automated procedures; Microsoft
  Entra Privileged Identity Management (or equivalent) for just-in-time elevation.
- No standing write access to any environment (development may be an exception).
- Emergency just-in-time process for production, pre-approved roles for on-call.
- Break-glass accounts for identity provider failures: excluded from conditional access only as
  far as needed, credentials protected offline, use alerted and reviewed, tested on a schedule.
- Resource locks: use them on long-lived global resources to prevent deletion; avoid them on
  ephemeral stamp resources, where RBAC and pipelines control change.

## Alerts that lead somewhere

- Identify critical alerts, their audiences and channels.
- Send only actionable alerts; continuously remove noise.
- Prefer alerts on health-state changes (see `health-modeling`) over raw resource metrics.
- Every alert links to a runbook; an alert without a runbook is a backlog item.
- Measure: alerts per week, share that led to action, time to acknowledge.

## Unified data

Collect application and infrastructure telemetry into a unified sink (Log Analytics workspaces,
with a global workspace for global resources) so operators correlate across the whole
environment. See `azure-observability`.
