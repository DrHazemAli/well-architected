# Reliability pillar: checklist and trade-offs

Goal: the workload stays resilient, available and recoverable at the level the business needs.
Design principles: **Design for business requirements**, **Design for resilience**, **Design for
recovery**, **Design for operations**, **Keep it simple**.

Checklist items are paraphrased from the
[Reliability design review checklist](https://learn.microsoft.com/azure/well-architected/reliability/checklist).
Always quote codes from the live page; Microsoft revises them.

## Checklist (RE:01–RE:10)

| Code | Recommendation (paraphrased) | What to look for during a review | Guide |
|------|------------------------------|----------------------------------|-------|
| RE:01 | Keep the design simple and efficient; avoid complexity that the business goals do not require. | Components with no clear purpose, custom code replacing a platform feature, multi-region with no target that needs it. | [Simplicity](https://learn.microsoft.com/azure/well-architected/reliability/simplify) |
| RE:02 | Identify user and system flows and rate them on a criticality scale. | A written list of flows with criticality (for example high/medium/low) agreed with the business. | [Flows](https://learn.microsoft.com/azure/well-architected/reliability/identify-flows) |
| RE:03 | Run failure mode analysis: find dependencies and failure points and plan mitigations. | An FMA table per critical flow: component, failure mode, effect, detection, mitigation. | [FMA](https://learn.microsoft.com/azure/well-architected/reliability/failure-mode-analysis) |
| RE:04 | Define reliability and recovery targets; use them to drive design and the health model. | SLO per flow, RTO and RPO, composite SLA calculation. | [Targets](https://learn.microsoft.com/azure/well-architected/reliability/metrics) |
| RE:05 | Add redundancy at several levels, especially for critical flows. | Availability zones for compute and data, multiple instances, redundant network paths, secondary region if targets require it. | [Redundancy](https://learn.microsoft.com/azure/well-architected/reliability/redundancy) |
| RE:06 | Scale in a timely, reliable way at the app, data and infrastructure levels, based on real or predicted usage, with minimal manual work. | Autoscale rules and limits, data tier scaling, quota headroom. | [Scaling](https://learn.microsoft.com/azure/well-architected/reliability/scaling) |
| RE:07 | Build self-preservation and self-healing using platform features and cloud patterns. | Retries with backoff, circuit breakers, queue-based load leveling, health probes, graceful degradation. | [Self-preservation](https://learn.microsoft.com/azure/well-architected/reliability/self-preservation) |
| RE:08 | Test resiliency and availability with chaos engineering principles. | Fault injection (for example Azure Chaos Studio), load tests, test results against targets. | [Testing](https://learn.microsoft.com/azure/well-architected/reliability/reliability-test) |
| RE:09 | Keep structured, tested, documented DR plans aligned to recovery targets, covering every component and the system as a whole. | Runbooks, last DR drill date, measured RTO/RPO versus targets. | [DR](https://learn.microsoft.com/azure/well-architected/reliability/disaster-recovery) |
| RE:10 | Measure and track health continuously with uptime and reliability indicators across components and critical flows; retain the data for detection, response and post-incident analysis. | Health model, availability tests, alerts tied to SLOs, log retention. | [Monitoring](https://learn.microsoft.com/azure/well-architected/reliability/monitoring) |

## Common Azure evidence

- Zone settings per resource (App Service plan zone redundancy, Container Apps environment
  zone redundancy, Azure SQL zone redundancy, storage ZRS/GZRS). See `azure-app-hosting` and
  `azure-data-services`.
- The Azure reliability guide for each service (`learn.microsoft.com/azure/reliability/...`).
- Backups and their retention; results of restore tests.

## Trade-offs (from Microsoft's reliability trade-offs page)

| Against | Trade-off |
|---------|-----------|
| Security | Replicas, backups and extra components (for example message buses) increase attack surface. Incident pressure can lead to bypassed controls. Delaying patches for stability increases exposure. |
| Cost | More replicas, over-provisioned failover capacity, DR beyond targets and blue/green duplication all cost money. Observability, drills and on-call add operating cost. |
| Operational Excellence | More components mean more deployment coordination and harder tracing. Multi-region adds regional resource management and replication. More to document and train. |
| Performance Efficiency | Replication adds write latency; load balancers and cross-zone or cross-region hops add latency. Absorbing bursts that autoscale cannot react to requires spare capacity. |

Source: [Reliability trade-offs](https://learn.microsoft.com/azure/well-architected/reliability/tradeoffs).

## Questions to ask the team

1. Which flows would cost the business money or reputation within minutes if they stopped?
2. What RTO and RPO has the business agreed to? When were they last tested?
3. Which single component failure would take down a critical flow?
4. What happens when a dependency (database, identity, third-party API) is slow, not just down?
5. When was the last DR drill and what did it reveal?
