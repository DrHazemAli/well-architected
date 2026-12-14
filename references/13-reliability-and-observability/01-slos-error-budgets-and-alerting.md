---
title: SLOs, Error Budgets and Alerting
folder: 13-reliability-and-observability
order: 1
sources_verified: 2026-12-14
---

# SLOs, Error Budgets and Alerting

An SLO is a measurable promise about user-visible behaviour, the error budget is how much failure that promise allows, and alerting fires when the budget is being spent too fast.

> **The principle I use here.** An SLO is a promise about a consequence, not a dashboard. If nobody can name the user-visible outcome, it is not an SLO. See [Consequence-oriented SLOs](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/reliability-and-operations/01-consequence-oriented-slos.md).

## The vocabulary

Google's SRE book defines the chain precisely:

- **SLI** (service level indicator): a quantitative measure of service behaviour, for example the proportion of requests served successfully within 300 ms.
- **SLO** (service level objective): a target value or range of values for a service level measured by an SLI, for example 99.9 percent over a rolling 28 days.
- **SLA** (service level agreement): an explicit or implicit contract with users that includes consequences of meeting or missing the SLOs it contains, most easily recognised when the consequence is financial, such as a rebate or penalty.

The distinction matters commercially: an SLA is a business document, an SLO is an engineering target, and in practice the SLO is set stricter than the SLA so internal action happens before the contract is breached. That ordering is practice guidance from the SRE material, not a clause in it.

## Choosing SLIs users would recognise

| Service shape | Good SLI |
|---|---|
| Request-driven API | Proportion of requests served successfully within a latency threshold |
| Data pipeline | Proportion of records processed within the freshness target |
| Storage | Proportion of reads and writes that succeed, plus durability of acknowledged writes |
| Batch or scheduled | Proportion of runs completed by the promised time |

The test: if the SLI is bad, would a user notice? If not, it is a diagnostic metric, not an SLI. That is the same test the SRE book applies when it derives SLIs from what users experience rather than from internal counters.

## Error budgets

If the SLO is 99.9 percent over 28 days, the budget is 0.1 percent of requests, roughly 40 minutes of full downtime equivalent. The budget turns reliability into a decision:

- Budget healthy: ship faster, take more risk.
- Budget exhausted: freeze risky changes and spend the effort on reliability.

This is the mechanism that ends the argument between product and operations, because both sides agreed to the number in advance.

## Alerting on burn rate

Alerting on a static threshold produces either noise or blindness. The documented approach in the SRE workbook is multi-window, multi-burn-rate alerting: alert when the error budget is being consumed much faster than the SLO allows, measured over both a short and a long window so fast burns page immediately and slow burns still get caught.

A workable starter set:

| Severity | Condition | Response |
|---|---|---|
| Page | 2 percent of the 28-day budget consumed in 1 hour, confirmed over 5 minutes | Human investigates now |
| Ticket | 5 percent of budget consumed in 6 hours | Investigate in business hours |
| Review | 10 percent consumed in 3 days | Reliability work enters the next sprint |

Every page must be actionable. A page that says CPU is high without a user-visible symptom is a symptom of an unfinished alerting design.

## The four golden signals

Google's SRE book names latency, traffic, errors and saturation as the signals to watch for any request-serving system. They are the minimum instrumentation set and they map onto the SLO above:

- Latency: measure successful and failed requests separately, since a fast error is not a good experience.
- Traffic: requests per second, by endpoint class.
- Errors: explicit failures, wrong content, and implicit failures such as a 200 with an empty body.
- Saturation: the constrained resource closest to its limit, which is the leading indicator.

## Writing the SLO down

```
Service: checkout API
SLI: proportion of POST /checkout requests returning 2xx within 800 ms
SLO: 99.9% over rolling 28 days
Budget: 0.1% (~40 min equivalent)
Alerting: page at 2%/1h burn, ticket at 5%/6h
Owner: payments team
Review: monthly, and after any page
Consequence of exhaustion: feature freeze on checkout changes until budget recovers
```

An SLO without an owner and a consequence is a dashboard, not an objective.

## Sources

- [Site Reliability Engineering, table of contents](https://sre.google/sre-book/table-of-contents/), Google. Supports: SLI, SLO and SLA definitions, and the four golden signals.
- [Embracing Risk](https://sre.google/sre-book/embracing-risk/), Google SRE book. Supports: error budgets.
- [Implementing SLOs](https://sre.google/workbook/implementing-slos/), Google SRE workbook. Supports: user-centric SLI selection.
- [Alerting on SLOs](https://sre.google/workbook/alerting-on-slos/), Google SRE workbook. Supports: multi-window burn-rate alerting.
- [Monitoring Distributed Systems](https://sre.google/sre-book/monitoring-distributed-systems/), Google SRE book. Supports: the four golden signals.

## Related

- [03-observability-and-telemetry.md](03-observability-and-telemetry.md)
- [04-incident-response-and-learning.md](04-incident-response-and-learning.md)
- [../01-well-architected-foundations/02-quality-attributes-and-tradeoffs.md](../01-well-architected-foundations/02-quality-attributes-and-tradeoffs.md)

## Related skills

- [`reliability-engineering`](../../skills/software-engineering/reliability-engineering/SKILL.md)
- [`observability-engineering`](../../skills/software-engineering/observability-engineering/SKILL.md)
- [`mission-critical-architecture`](../../skills/mission-critical/mission-critical-architecture/SKILL.md)
- [`health-modeling`](../../skills/mission-critical/health-modeling/SKILL.md)
