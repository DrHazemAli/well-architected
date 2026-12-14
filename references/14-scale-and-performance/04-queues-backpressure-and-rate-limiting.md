---
title: Queues, Backpressure and Rate Limiting
folder: 14-scale-and-performance
order: 4
sources_verified: 2026-12-14
---

# Queues, Backpressure and Rate Limiting

A queue absorbs a burst only if something downstream controls the drain rate; without backpressure and limits, a queue just moves the failure later and makes it bigger.

> **The principle I use here.** A queue buys time; it does not buy capacity. If the drain rate is fixed, the backlog is a future outage. See [Admission control and backpressure](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/mission-critical-systems/03-admission-control-and-backpressure.md).

## What a queue buys and costs

Buys: temporal decoupling, burst absorption, retry and replay, and a natural place to apply load leveling ([pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling)).

Costs: added latency, eventual consistency, duplicate delivery, ordering constraints, and a new failure mode called the growing backlog.

A queue with no bound on its length and no visibility into its age is an outage in slow motion. Two metrics make it visible: queue depth and the age of the oldest message. Depth alone is misleading when throughput changes; age is the honest signal.

## Backpressure

Backpressure is the mechanism by which a downstream system tells an upstream one to slow down. Three implementations:

1. **Bounded queues with rejection**: when the queue is full, reject new work with a clear error. The caller decides whether to retry, queue elsewhere, or fail.
2. **Consumer-driven flow control**: the consumer pulls at its own rate (the log model in [../09-event-driven-messaging/01-messaging-models-and-delivery-guarantees.md](../09-event-driven-messaging/01-messaging-models-and-delivery-guarantees.md)), so the broker does not push faster than the consumer can commit.
3. **Adaptive concurrency limits**: measure latency and reduce concurrency when it degrades, rather than running at a fixed thread count until everything times out.

The alternative, an unbounded queue with fast producers, converts a capacity problem into a memory problem and then into a data-loss problem when the broker evicts.

## Rate limiting

| Algorithm | Behaviour | Fits |
|---|---|---|
| Fixed window | Count per window, reset at boundary | Simple, bursty at boundaries |
| Sliding window | Count over a moving interval | Smoother, more state |
| Token bucket | Steady refill plus burst capacity | API quotas with burst tolerance |
| Leaky bucket | Constant drain rate | Smoothing downstream load |
| Concurrency limit | Cap in-flight requests | Protecting a slow dependency |

Azure API Management's rate-limit policy is a concrete implementation: a call count per subscription per time window, with a 429 once the count is exhausted. Most API platforms settle on the same shape, a small burst allowance plus a sustained rate, and clients need both documented.

Where to enforce: at the edge for clients, at the tenant boundary for fairness ([../11-saas-architecture/03-noisy-neighbour-fairness-and-scale.md](../11-saas-architecture/03-noisy-neighbour-fairness-and-scale.md)), and in front of any dependency that cannot protect itself.

## Load shedding and criticality

When the system is over capacity, the only choice is which requests to refuse. Google's SRE book chapter on handling overload describes per-customer limits and criticality-based admission: serve the requests that matter, shed the ones that do not, and shed early enough that accepted requests still meet their latency target.

Practical ordering for shedding: background and batch work first, then non-critical reads, then writes that can be retried by the client, and only then user-facing reads. Write the order down before the incident.

## Retry storms

Retries are load. A retry policy without jitter and without a cap turns a partial outage into a total one, because every client retries at once. The documented combination is exponential backoff with jitter, a maximum attempt count, a total deadline, and a circuit breaker so a failing dependency stops receiving traffic. Microsoft's [Retry](https://learn.microsoft.com/en-us/azure/architecture/patterns/retry) and [Circuit Breaker](https://learn.microsoft.com/en-us/azure/architecture/patterns/circuit-breaker) patterns cover the mechanics; AWS's Builders' Library explains why full jitter matters.

Also decide which layer retries. Retries at the client, the gateway, the service and the driver multiply; pick one place per failure mode and disable the rest.

## A checklist for any queue

- Bounded length, with a documented behaviour when full.
- Depth and oldest-message-age metrics, alerted on age.
- Consumer concurrency tied to a measured capacity, not to a guess.
- Idempotent consumers and a dead letter path ([../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md](../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md)).
- A documented drain plan for a backlog, including whether to scale consumers or shed load.
- Priority separation so batch work cannot starve interactive work.

## Sources

- [Queue-Based Load Leveling pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling), Microsoft. Supports: a queue smoothing load between producer and consumer.
- [Throttling pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/throttling), Microsoft. Supports: rate limiting approaches.
- [Handling Overload](https://sre.google/sre-book/handling-overload/), Google SRE book. Supports: load shedding and criticality.
- [Timeouts, retries, and backoff with jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/) and [Exponential Backoff and Jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/), AWS. Supports: timeouts, retries and backoff with jitter for transient failures.
- [Rate limit policy](https://learn.microsoft.com/en-us/azure/api-management/rate-limit-policy), Azure API Management. Supports: call counts per subscription and time window, with a 429 when exhausted.
- [Apache Kafka documentation](https://kafka.apache.org/documentation/). Supports: pull-based consumption and consumer lag.
## Related

- [01-capacity-estimation-and-latency-numbers.md](01-capacity-estimation-and-latency-numbers.md)
- [../09-event-driven-messaging/01-messaging-models-and-delivery-guarantees.md](../09-event-driven-messaging/01-messaging-models-and-delivery-guarantees.md)
- [../11-saas-architecture/03-noisy-neighbour-fairness-and-scale.md](../11-saas-architecture/03-noisy-neighbour-fairness-and-scale.md)

## Related skills

- [`background-jobs-scheduling`](../../skills/software-engineering/background-jobs-scheduling/SKILL.md)
- [`concurrency`](../../skills/software-engineering/concurrency/SKILL.md)
- [`resilience-patterns`](../../skills/software-engineering/resilience-patterns/SKILL.md)
- [`reliable-messaging`](../../skills/software-design/reliable-messaging/SKILL.md)
