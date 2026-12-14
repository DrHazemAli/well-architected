# Incident, on-call and change management

This file covers the mission-critical specifics. For SLOs, error budgets and the postmortem format
use `reliability-engineering`.

## Roles (from Microsoft's incident management guidance)

| Role | Responsibility |
|------|---------------|
| Incident Response Manager | Owns the incident from detection through resolution and root cause analysis; makes decisions; runs the bridge |
| On-Call Engineer | Actively mitigates and resolves; brings in specialist teams |
| Engineering bridge (triage team) | Technical experts and decision-makers assembled to investigate |
| Communications lead | Internal and external updates on a fixed cadence (named in the DR runbook) |
| Retrospective Leader | Runs the post-incident review and makes sure findings are applied |

One person can hold more than one role in small teams, but the incident manager should not also be
the main hands-on debugger for a major incident.

## Severity

Example template from Microsoft's DR design guide; adapt the examples to your flows and the
health model.

| Severity | Description | Example | Declaration | Notify |
|----------|-------------|---------|-------------|--------|
| Low | Minor degradation | Brief latency spike | None | Operations |
| Medium | Partial degradation | Errors in a single service | Incident logged, observed | Operations, business leads |
| High | Major outage, wide impact | Multi-service failure | Formal outage declaration | All stakeholders, customers |
| Critical | Total loss of a business-critical capability | Complete regional failure | Immediate declaration, executive level | All stakeholders, executives |

High and Critical can trigger the DR plan when disaster thresholds are met.

## Mitigation options, fastest first

1. **Roll back** the recent change. Microsoft's guidance: when user impact starts at about the time
   of a deployment, assume the change caused it and roll back immediately. Time spent choosing a
   mitigation counts toward time to recover.
2. **Fall back** to the stable stack (shift traffic away from the new stamps), after checking its
   capacity.
3. **Bypass** the failing function with a feature flag or runtime setting; communicate the
   trade-off and get stakeholder approval.
4. **Remove a stamp or region** from rotation (see `global-traffic-routing`).
5. **Fail over** a data store or region (see `multi-region-data`).
6. **Hotfix** through the emergency deployment protocol.

## Communication

- Define who speaks, what is shared and how often; standardise cadence, channels and formats.
- Separate internal (impact, timelines, resource needs) and external (status, realistic
  restoration times) communication; prepare pre-approved templates.
- Primary and backup channels (the primary may be affected by the outage).
- Escalation triggers, chain of command with response-time expectations, backup contacts.
- At closure, notify stakeholders with a summary of actions and remaining work.

## On-call design

| Element | Guidance |
|---------|----------|
| Rotation | Primary and secondary; follow-the-sun where the team allows; handover notes each shift |
| Load | Track pages per shift; fix noisy alerts before adding people |
| Access | Pre-approved just-in-time roles; tested at shift start |
| Tooling | Runbooks, dashboards and scripts reachable without the affected region |
| Escalation | Time-bound escalation to secondary, incident manager, specialists, vendors |
| Practice | New on-call engineers shadow, then join game days (see `resilience-testing`) |

## Change management through the pipeline

- Every change (application, infrastructure, configuration, policy, access) is a pull request and a
  pipeline run. The pipeline is the change record.
- Use progressive exposure, health gates and halting rules from `zero-downtime-deployment` for all
  changes, including configuration and routing.
- Change freezes are a last resort; prefer safer pipelines. If used, define the emergency path.
- Emergency changes: accelerated, not skipped; who may approve acceleration is defined in advance;
  skipped gates run out of band.
- Failback after a regional incident is a planned change with approval, in a low-traffic window,
  never combined with a release.

## Post-incident

Follow the postmortem practice in `reliability-engineering`. Mission-critical additions:

- Did the health model change state before users noticed? If not, add signals.
- Did automation act (router removal, autoscale, failover)? If not, why?
- Was any manual change made? Reconcile it into source.
- Update the FMA (see `resilience-testing`), runbooks and alert routing.
