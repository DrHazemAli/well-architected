---
title: Reliability and Observability
folder: 13-reliability-and-observability
order: 13
audience: [engineer, SRE, architect]
sources_verified: 2026-12-14
---

# 13 - Reliability and Observability

Reliability is a target you can measure and a budget you can spend, and observability is the evidence that lets you tell whether you are meeting it without guessing.

## What is in this folder

| File | Question it answers |
|---|---|
| [01-slos-error-budgets-and-alerting.md](01-slos-error-budgets-and-alerting.md) | What do you promise, how do you measure it, and when do you get paged? |
| [02-resilience-patterns-and-failure-containment.md](02-resilience-patterns-and-failure-containment.md) | How does the system degrade instead of collapsing? |
| [03-observability-and-telemetry.md](03-observability-and-telemetry.md) | What evidence do you need to answer "is it broken and where"? |
| [04-incident-response-and-learning.md](04-incident-response-and-learning.md) | How do you run an incident and make it not recur? |

Diagram: [assets/reliability-loop.svg](assets/reliability-loop.svg) shows SLO targets feeding error budgets, alerts, incidents and postmortems back into design.

## The ordering that matters

Define the promise, instrument the promise, alert on the promise. Teams that instrument first end up with dashboards nobody trusts; teams that promise first discover which signals actually matter.

## Related folders

- The reliability pillar: [../01-well-architected-foundations/01-the-well-architected-pillars.md](../01-well-architected-foundations/01-the-well-architected-pillars.md)
- Failure handling in messaging: [../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md](../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md)
- Capacity reasoning: [../14-scale-and-performance/01-capacity-estimation-and-latency-numbers.md](../14-scale-and-performance/01-capacity-estimation-and-latency-numbers.md)

## Related skills

- [`reliability-engineering`](../../skills/software-engineering/reliability-engineering/SKILL.md)
- [`resilience-patterns`](../../skills/software-engineering/resilience-patterns/SKILL.md)
- [`observability-engineering`](../../skills/software-engineering/observability-engineering/SKILL.md)
