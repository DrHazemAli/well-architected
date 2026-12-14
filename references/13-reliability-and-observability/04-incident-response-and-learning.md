---
title: Incident Response and Learning
folder: 13-reliability-and-observability
order: 4
sources_verified: 2026-12-14
---

# Incident Response and Learning

An incident is a coordination problem first and a technical problem second: assign roles, communicate on a cadence, mitigate before diagnosing, and write a blameless record that changes something.

> **The principle I use here.** Recovery is a rehearsed capability, not an improvisation. The incident ends when the system is stable and the evidence is written. See [Incident command, recovery and learning](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/reliability-and-operations/05-incident-command-recovery-and-learning.md).

## Severity and roles

Define severities before you need them, tied to user impact and to the SLO:

| Severity | Definition | Response |
|---|---|---|
| SEV1 | Customer-facing outage or data loss | Page immediately, incident commander, executive comms |
| SEV2 | Significant degradation or a single large tenant affected | Page, incident commander for complex cases |
| SEV3 | Minor degradation, workaround exists | Ticket, business hours |
| SEV4 | Internal only, no customer impact | Ticket |

The roles Google's SRE book describes are the ones that keep the response calm:

- **Incident commander**: holds the high-level state of the incident and decides; does not do the operational work. Any role not delegated stays with the commander.
- **Operations lead (operational work)**: applies the operational tools, and the operations team should be the only group modifying the system during an incident.
- **Communications lead**: the public face of the response, issuing periodic updates to the team and to stakeholders.
- **Planning lead**: tracks outstanding work, staffing and the timeline, and asks for more people when the load on a role becomes excessive. The timeline this role keeps is what the postmortem is written from.

The single most useful rule: the person coordinating must not be the person with their hands in the system. If one person does both, nobody is watching the clock or the communications.

## Mitigate, then diagnose

Order of operations during an incident:

1. **Stop the bleeding**: roll back, disable the feature flag, shed load, fail over. Restoring service beats understanding the cause.
2. **Stabilise**: confirm the mitigation worked using the SLI, not a hunch.
3. **Preserve evidence**: capture logs, traces, the deployed version, the configuration diff, before cleanup destroys it.
4. **Diagnose** with the pressure off.

Rollback being slow is a reliability defect. If a rollback takes an hour, the team will hesitate to roll back, and hesitation extends every incident.

## Communication

- A status page update at a fixed cadence (every 30 minutes for SEV1), even when the update is "still investigating".
- One channel, one commander, one source of truth for the timeline.
- Customer-facing wording that states impact and next update time, without speculation about cause.

Silence is read badly, and readers fill the gap with their worst assumption. That is a working judgement from incident practice rather than a documented finding; the sources here cover the mechanics of response, not how customers interpret an update. A short accurate update beats waiting for a complete explanation.

## The blameless postmortem

Google's SRE book chapter on postmortem culture sets the standard: the postmortem is blameless, focuses on the conditions that made the error likely, and produces action items with owners and dates. The premise is practical rather than moral: people hide information when they expect punishment, and hidden information is what makes the next incident worse.

A postmortem that changes behaviour contains:

- **Impact**, quantified: users, tenants, duration, error budget consumed.
- **Timeline**, from detection to resolution, with timestamps and who did what.
- **Contributing factors**, plural, because single-cause incidents are rare.
- **What went well**, which is how you learn what to keep.
- **Action items** with owner, date and type: prevent, detect, mitigate, or respond.
- **Detection analysis**: would the alert have fired sooner with a different SLI?

Two tests of quality: at least one action item must change detection or prevention (not just documentation), and every action item must have a date. Action items that never close are the clearest sign the learning loop is broken.

## Feeding it back

- Review the error budget policy when a postmortem shows the budget was exhausted but no freeze happened.
- Add the failure to the chaos or fault-injection suite so the system is tested against it.
- Add the missing SLI if detection was late.
- Update the runbook with the mitigation that worked.

## On-call health

Sustainable on-call is a reliability control, not a welfare perk. Track pages per shift, after-hours pages, and the proportion of pages that led to action. A rotation with frequent non-actionable pages trains people to ignore alerts, which is the same as having none.

## Sources

- [Postmortem Culture: Learning from Failure](https://sre.google/sre-book/postmortem-culture/), Google SRE book. Supports: blameless postmortem practice.
- [Managing Incidents](https://sre.google/sre-book/managing-incidents/), Google SRE book. Supports: incident roles and communication.
- [Embracing Risk](https://sre.google/sre-book/embracing-risk/), Google SRE book. Supports: error budget policy.
- [Principles of Chaos Engineering](https://principlesofchaos.org/). Supports: turning incidents into repeatable experiments.
- [NIST SP 800-61](https://csrc.nist.gov/pubs/sp/800/61/r3/final), NIST. Supports: incident handling lifecycle for security incidents.

## Related

- [01-slos-error-budgets-and-alerting.md](01-slos-error-budgets-and-alerting.md)
- [03-observability-and-telemetry.md](03-observability-and-telemetry.md)
- [../12-security-and-zero-trust/01-threat-modeling-and-secure-design.md](../12-security-and-zero-trust/01-threat-modeling-and-secure-design.md)

## Related skills

- [`reliability-engineering`](../../skills/software-engineering/reliability-engineering/SKILL.md)
- [`mission-critical-operations`](../../skills/mission-critical/mission-critical-operations/SKILL.md)
- [`devops-delivery-metrics`](../../skills/operations/devops-delivery-metrics/SKILL.md)
- [`live-db-deleted-rows-recovery`](../../skills/data-recovery/live-db-deleted-rows-recovery/SKILL.md)
