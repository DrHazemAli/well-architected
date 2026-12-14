# Failure mode analysis

FMA identifies potential failure points in a workload and the flows that use them, so mitigation
and detection can be planned before the failures happen. It is a design activity first and a
living document afterwards: chaos testing and real incidents refine it over time.

## Terms (from the Well-Architected Framework, RE:03)

| Term | Meaning |
|------|---------|
| Failure mode | A type of problem that can make one or more components degraded or unavailable |
| Blast radius | The scope of an outage's impact: services, customers, regions, business processes |
| Detection | Monitoring and alerting that reveals the failure |
| Mitigation | Proactive or reactive activity that addresses the failure |
| Failure vs error | A failure is unexpected and usually needs intervention; an error is expected and handled immediately while capacity is kept |
| Internal / external dependency | Inside the workload scope (an API, a key vault) / outside it (identity provider, carrier network) |
| Strong dependency | The application cannot operate without it; its targets must align with the application's |
| Weak dependency | Its absence affects only some features, not overall availability |

## The nine steps

1. **Identify and prioritise critical flows.** Rank user and system flows by business criticality.
2. **Decompose the workload.** Ingress, networking, compute, data, storage, supporting services
   (identity, messaging, secrets and keys), egress.
3. **Overlay flows on the architecture.** Which components does each flow use? Components inherit
   the criticality of the most critical flow that uses them.
4. **Identify dependencies.** Internal and external; record their reliability data (availability
   commitments, scaling limits).
5. **Evaluate failure points.** For each component and each failure mode, describe the effect on
   the flow and its users. Consider read and write failures separately.
6. **Assess likelihood and severity.** Spend effort on modes that are likely and severe. Very
   unlikely modes (multi-region outage) usually need nothing beyond redundancy.
7. **Plan mitigation.** Redundancy, or graceful degradation so the end-to-end flow still works.
8. **Implement detection.** Automate it; make sure alerts reach someone fast enough.
9. **Document and review.** Keep the FMA in source control; update it after architecture changes,
   experiments and incidents.

## Failure modes to consider for every component

- Regional outage
- Availability zone outage
- Service outage (a platform service in one region)
- DDoS or other malicious attack
- Application or component misconfiguration
- Operator error
- Planned maintenance
- Component overload

Mission-critical workloads should add, from their own architecture:

- Bad deployment (code or configuration) reaching one stamp.
- Expired or rotated certificate or secret.
- Quota or regional capacity exhausted during scale-out or failover.
- Dependency slow rather than down (latency injection finds more bugs than outage injection).
- Data corruption replicated to all regions.
- Global entry point or DNS failure.

## Example rows

Outage scope uses the scale from Microsoft's example: None, External only, Potential partial,
Potential full, Full.

| Flow | Component | Failure mode | Likelihood | Effect / mitigation / note | Outage | Detection | Test |
|------|-----------|--------------|------------|-----------------------------|--------|-----------|------|
| Place order | Front Door | Service outage | Very low | Global entry point down; no regional redundancy. Accept, or add redundant routing | Full | External synthetic probe | Tabletop only |
| Place order | Stamp compute | Zone outage | Low | Zone-redundant node pools; remaining zones absorb load | None | Node and pod readiness; flow health | Chaos: zone down during load |
| Place order | Stamp compute | Bad deployment | Medium | Blue/green with health gates; shift back | Potential partial | Health gate on green | Pipeline gate |
| Place order | Database | Region write failure | Low | Multi-region writes; client fails over to next preferred region | Potential partial | Write error rate per region | Chaos: region failover |
| Place order | Database | Throttling (overload) | Medium | Autoscale throughput; retries with backoff; queue-based load levelling | Potential partial | Throttled request count | Load test past limit |
| Place order | Message queue | Consumer crash | Medium | Messages persist; competing consumers; dead-letter handling | None (delayed completion) | Oldest message age | Kill consumers during load |
| Recommendations | Recommendation API | Service outage | Low | Weak dependency: return popular items | None | Fallback count | Block dependency |

## Common review findings

- Strong dependencies whose availability target is lower than the workload's target.
- Single-region supporting services (identity, secrets, container registry, DNS) nobody listed.
- Mitigations that exist on paper but have never been triggered.
- "Retry" listed as mitigation for a hard outage; retries help transient faults only.
- No detection column, or detection that relies on users reporting.
