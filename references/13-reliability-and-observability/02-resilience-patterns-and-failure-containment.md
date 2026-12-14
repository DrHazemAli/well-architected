---
title: Resilience Patterns and Failure Containment
folder: 13-reliability-and-observability
order: 2
sources_verified: 2026-12-14
---

# Resilience Patterns and Failure Containment

Assume every dependency will be slow, every network call will eventually fail, and every instance will restart; resilience is the set of bounded behaviours that keep a partial failure from becoming an outage.

> **The principle I use here.** Bound the failure before it becomes an outage. A fallback, a breaker and a deadline are containment, not optimism. See [Safe state and failure containment](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/mission-critical-systems/01-safe-state-and-failure-containment.md). The operating model is in [AI didn't break your production, your architecture did](https://techcommunity.microsoft.com/blog/educatordeveloperblog/ai-didn%E2%80%99t-break-your-production-%E2%80%94-your-architecture-did/4482848).

## The patterns, and the failure each one bounds

| Pattern | Bounds | Documented reference |
|---|---|---|
| Timeout | How long a caller waits for a dependency | [Azure retry and timeout guidance](https://learn.microsoft.com/en-us/azure/architecture/patterns/retry) |
| Retry with backoff and jitter | Transient failures, without synchronised retry storms | [Retry pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/retry) |
| Circuit breaker | Repeated calls to a failing dependency | [Circuit Breaker](https://martinfowler.com/bliki/CircuitBreaker.html), [Azure](https://learn.microsoft.com/en-us/azure/architecture/patterns/circuit-breaker) |
| Bulkhead | One workload consuming all shared resources | [Bulkhead](https://learn.microsoft.com/en-us/azure/architecture/patterns/bulkhead) |
| Queue-based load leveling | Bursts overwhelming a backend | [Queue-Based Load Leveling](https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling) |
| Throttling and load shedding | Demand exceeding capacity | [Throttling](https://learn.microsoft.com/en-us/azure/architecture/patterns/throttling) |
| Health endpoint monitoring | Routing traffic to unhealthy instances | [Health Endpoint Monitoring](https://learn.microsoft.com/en-us/azure/architecture/patterns/health-endpoint-monitoring) |

## Timeouts and budgets

A timeout without a budget is a guess. Define the user-facing latency target, then divide it among the hops: if the edge promises 800 ms, the BFF gets 600, each downstream service 400, and each of their dependencies less. Every call needs a deadline that is shorter than its caller's remaining budget, and cancellation must propagate so work stops when nobody is waiting for it.

Two rules that prevent most timeout incidents:

1. **Never retry without a deadline.** A retry loop with no total budget turns one slow dependency into a pile-up.
2. **Never use an infinite timeout**, including on "internal" calls. Internal networks fail too.

## Retries, done properly

Retry only failures that are likely to succeed on the second attempt: connection resets, 503s, throttling responses. Do not retry a 400, an authorization failure, or a non-idempotent write without an idempotency key.

Backoff with jitter is the documented way to avoid synchronised retry storms: exponential delay plus a random component, with a cap and a maximum attempt count. Microsoft's Retry pattern gives the mechanics; AWS's Builders' Library explains why full jitter beats fixed backoff and why retries belong at one layer only. Retries at three layers multiply into 27 attempts for one user request.

## Circuit breakers and fallbacks

A circuit breaker stops calling a dependency that is failing, fails fast, and probes for recovery. It converts a slow dependency into an immediate, cheap error, which protects the caller's threads and latency.

Fallbacks are tempting and dangerous. The case against them is made well in AWS's "Avoiding fallback in distributed systems": a fallback often adds more risk than it removes, because the path is rarely exercised and may return a wrong answer without saying so. Use one only when all three are true: it is tested regularly, it produces a clearly degraded but correct result, and the user can tell it is degraded. Otherwise, fail fast and let the caller retry or the user see an honest error.

## Load shedding

When demand exceeds capacity, something must give. Prefer the deliberate option: reject a proportion of requests early with a 429 or 503 and a retry hint, protecting the requests you do accept. Google's SRE book chapter on handling overload describes the mechanisms, including per-customer limits and criticality-based admission.

Load shedding needs a definition of criticality. Without it, the system sheds at random, which usually means shedding the requests that were most expensive to produce.

## Disaster recovery

Two numbers define the requirement. Azure defines the recovery time objective (RTO) as the maximum acceptable time to restore business operations after a disaster, and the recovery point objective (RPO) as the maximum acceptable data loss measured in time. AWS's whitepaper uses the same two numbers and gives the four strategy names many teams still use: Backup and Restore, Pilot Light, Warm Standby and Multi-Site Active/Active. The table below keeps the whitepaper's comparisons and states no numbers, because the page gives none:

| Strategy | Recovery time, as the whitepaper describes it | Cost, as the whitepaper describes it |
|---|---|---|
| Backup and restore | The slowest of the four: data is restored and infrastructure, configuration and code are redeployed, so without infrastructure as code recovery may exceed the RTO | The cheapest: no standby environment is running |
| Pilot light | Faster than backup and restore, because the core infrastructure is already provisioned and only has to be switched on | Low: data replication and backup resources stay on, application servers do not |
| Warm standby | Faster than pilot light, because a scaled-down but fully functional copy of production is always running in the second Region | Medium: a scaled-down copy runs continuously |
| Multi-site active/active | Can approach near zero recovery time with the right technology choices, though data corruption still relies on backups and leaves a non-zero recovery point | The whitepaper calls this the most complex and costly approach |

The ordering above is the whitepaper's own comparison, not a set of figures: it describes each strategy relative to the one before and gives no RTO or RPO numbers.

Test the restore, not the backup. A backup that has never been restored is a hope. Azure's guidance says the same thing at more length: run drills, test recovery at component and workload level, and treat the result as input to the plan. The definitions above come from Azure's page; the strategy names and comparisons come from the AWS whitepaper.

## Proving it

- **Game days**: run a dependency failure in production-like conditions and watch what happens.
- **Chaos experiments**: automated fault injection with a stated hypothesis, following the [Principles of Chaos Engineering](https://principlesofchaos.org/).
- **Fault injection tooling**: managed services exist, for example [Azure Chaos Studio](https://learn.microsoft.com/en-us/azure/chaos-studio/chaos-studio-overview).
- **Failure-path tests**: assert the timeout, the breaker state and the error shape, not only the happy path.

## Sources

- [Circuit Breaker](https://martinfowler.com/bliki/CircuitBreaker.html), Martin Fowler; [Circuit Breaker pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/circuit-breaker), Microsoft. Supports: failure threshold opens the breaker; reset returns it to closed.
- [Retry pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/retry), [Bulkhead pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/bulkhead), [Throttling pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/throttling), [Queue-Based Load Leveling](https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling), [Health Endpoint Monitoring](https://learn.microsoft.com/en-us/azure/architecture/patterns/health-endpoint-monitoring), Microsoft. Supports: retry handles transient failures when connecting to a service or network resource.
- [Timeouts, retries, and backoff with jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/) and [Avoiding fallback in distributed systems](https://aws.amazon.com/builders-library/avoiding-fallback-in-distributed-systems/), AWS Builders' Library. Supports: timeouts, retries and backoff with jitter for transient failures.
- [Handling Overload](https://sre.google/sre-book/handling-overload/), Google SRE book. Supports: load shedding and criticality.
- [Disaster Recovery Options in the Cloud](https://docs.aws.amazon.com/whitepapers/latest/disaster-recovery-workloads-on-aws/disaster-recovery-options-in-the-cloud.html), AWS whitepaper chapter, read 2026-12-14. Supports: the four strategy names and choosing between them by RTO and RPO.
- [Architecture strategies for disaster recovery](https://learn.microsoft.com/en-us/azure/well-architected/reliability/disaster-recovery), Microsoft Azure Well-Architected Framework. Supports: RTO and RPO definitions, drills and restore testing.
- [Principles of Chaos Engineering](https://principlesofchaos.org/) and [Azure Chaos Studio](https://learn.microsoft.com/en-us/azure/chaos-studio/chaos-studio-overview), Microsoft. Supports: experiments with a stated hypothesis against a steady state.

## Related

- [01-slos-error-budgets-and-alerting.md](01-slos-error-budgets-and-alerting.md)
- [03-observability-and-telemetry.md](03-observability-and-telemetry.md)
- [../14-scale-and-performance/04-queues-backpressure-and-rate-limiting.md](../14-scale-and-performance/04-queues-backpressure-and-rate-limiting.md)

## Related skills

- [`resilience-patterns`](../../skills/software-engineering/resilience-patterns/SKILL.md)
- [`reliability-engineering`](../../skills/software-engineering/reliability-engineering/SKILL.md)
- [`concurrency`](../../skills/software-engineering/concurrency/SKILL.md)
- [`kubernetes-workloads`](../../skills/development-stacks/kubernetes-workloads/SKILL.md)
