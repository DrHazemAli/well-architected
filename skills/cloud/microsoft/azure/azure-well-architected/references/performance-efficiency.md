# Performance Efficiency pillar: checklist and trade-offs

Goal: the workload meets its performance targets within acceptable timeframes as demand changes.
Design principles: **Negotiate realistic performance targets**, **Design to meet capacity
requirements**, **Achieve and sustain performance**, **Optimize for long-term improvement**.

Paraphrased from the
[Performance Efficiency design review checklist](https://learn.microsoft.com/azure/well-architected/performance-efficiency/checklist).

## Checklist (PE:01–PE:12)

| Code | Recommendation (paraphrased) | What to look for | Guide |
|------|------------------------------|------------------|-------|
| PE:01 | Define numeric performance targets tied to requirements, for every flow. | p95/p99 latency and throughput targets per flow. | [Targets](https://learn.microsoft.com/azure/well-architected/performance-efficiency/performance-targets) |
| PE:02 | Plan capacity ahead of predicted changes (seasonality, launches, campaigns, events, regulation). | Capacity plan, quota requests made in advance. | [Capacity planning](https://learn.microsoft.com/azure/well-architected/performance-efficiency/capacity-planning) |
| PE:03 | Choose services, infrastructure and tiers that can meet targets and capacity changes; weigh platform features against custom builds. | SKU limits checked against peak load; use of managed features (caching, autoscale). | [Select services](https://learn.microsoft.com/azure/well-architected/performance-efficiency/select-services) |
| PE:04 | Measure performance consistently so you can compare to baselines and detect degradation and scaling gaps. | Baselines, dashboards, trend alerts. | [Monitoring](https://learn.microsoft.com/azure/well-architected/performance-efficiency/monitoring) |
| PE:05 | Scale and partition reliably, with scale units as the basis. | Defined scale unit, partitioning keys, autoscale settings. | [Scale and partition](https://learn.microsoft.com/azure/well-architected/performance-efficiency/scale-partition) |
| PE:06 | Test regularly in a production-like environment. | Load tests (for example Azure Load Testing) in the pipeline with pass/fail criteria. | [Performance testing](https://learn.microsoft.com/azure/well-architected/performance-efficiency/performance-test) |
| PE:07 | Use performant code; offload to the platform; use code and infrastructure only for their core purpose. | Async I/O, connection reuse, offloaded TLS/caching. | [Code and infrastructure](https://learn.microsoft.com/azure/well-architected/performance-efficiency/optimize-code-infrastructure) |
| PE:08 | Optimize data stores, partitions and indexes for actual use. | Query plans, index tuning, Cosmos DB partition key fit. | [Data performance](https://learn.microsoft.com/azure/well-architected/performance-efficiency/optimize-data-performance) |
| PE:09 | Prioritize performance of critical flows. | Resource isolation or priority for critical flows. | [Critical flows](https://learn.microsoft.com/azure/well-architected/performance-efficiency/prioritize-critical-flows) |
| PE:10 | Minimize the performance impact of operational tasks (scans, rotations, backups, reindexing, deployments). | Maintenance windows, throttled background jobs. | [Operational tasks](https://learn.microsoft.com/azure/well-architected/performance-efficiency/optimize-operational-tasks) |
| PE:11 | Plan how to respond to live performance issues, learn from them and recover faster. | Performance runbooks, clear escalation. | [Live issues](https://learn.microsoft.com/azure/well-architected/performance-efficiency/respond-live-performance-issues) |
| PE:12 | Continuously optimize, focusing on components that degrade over time (for example databases, networking). | Regular review of slow queries and dependency latency. | [Continuous optimization](https://learn.microsoft.com/azure/well-architected/performance-efficiency/continuous-performance-optimize) |

Related skills: `performance-optimization`, `azure-data-services`, `azure-app-hosting`.

## Trade-offs (from Microsoft's performance efficiency trade-offs page)

| Against | Trade-off |
|---------|-----------|
| Reliability | Higher density and delayed scaling enlarge blast radius; autoscaling, sharding, caches and queues must themselves be reliable; testing in production can cause faults. |
| Security | Removing controls for speed weakens defenses; new components expand scope; denser co-location enables lateral movement; caches can outlive revocations. |
| Cost | Provisioning for peak, unbounded autoscale, premium SKUs and test environments cost money. |
| Operational Excellence | Cutting telemetry hurts incident response; sharding and density make backups and rotations riskier; performance pressure can strain blameless culture. |

Source: [Performance Efficiency trade-offs](https://learn.microsoft.com/azure/well-architected/performance-efficiency/tradeoffs).

## Questions to ask the team

1. What is the latency target for the most important request, and what is it today at p95?
2. What is the largest expected peak, and has the system been load tested beyond it?
3. Which service limit (instances, RU/s, DTUs, connections) will you hit first?
