# Global, regional and stamp layers; scale units; regions and subscriptions

## The three layers

Microsoft's mission-critical architecture pattern classifies every resource by lifetime, state,
reach, dependencies, scale limits and availability impact, then places it in one of three layers.

| Characteristic | Global resources | Regional stamp resources | Regional resources |
|----------------|------------------|--------------------------|--------------------|
| Lifetime | Long-lived; life of the system or longer; updated in place with zero-downtime operations | Replaceable; shorter than regional or global; added and removed dynamically | Life of the region; outlive stamps |
| State | Often hold global, geo-replicated state | Avoid long-lived state; as stateless as possible | Cannot outlive the region; share across regions through a global store |
| Reach | Globally distributed and replicated to the regions that use them | Talk to regional and global resources only; not to other stamps or regions | No need for global distribution; minimise cross-region calls |
| Dependencies | Avoid dependencies on regional resources | Independent; regional and global dependencies only | May depend on global resources, never on stamps |
| Scale limits | Often singletons; must scale to the whole system's throughput | Established by testing; limited by the least performant resource; must include failover demand | Sum of all stamps in the region |
| Availability/DR | Must be configured for HA and DR; failure is systemic | Recover by redeploying when no long-lived state | Plan recovery at regional scope so it stays regional |

Typical placement on Azure (adapt to the workload):

- **Global**: Azure Front Door (traffic entry), the global data store such as Azure Cosmos DB with
  multi-region replication, Azure Container Registry with geo-replication, the global Log Analytics
  workspace, a Key Vault for global resources only.
- **Regional stamp**: compute (AKS or Azure Container Apps), the stamp's Key Vault, regional
  messaging (for example Event Hubs or Service Bus), stamp networking when it can be ephemeral.
- **Regional**: regional observability that monitors the stamps in that region.

Tag groups of resources that are critical to the business; some may be shared across workloads.

## Stamp independence rules

1. A stamp never calls another stamp, in the same or another region, even during failure.
   Microsoft explicitly advises against "dog-legging" between regions; remove the whole stamp from
   rotation with global routing and end-to-end health probes instead.
2. Cross-region state synchronization happens through the data platform, not direct network paths
   between stamps.
3. A stamp can be destroyed and recreated from code. Resource locks are for long-lived global
   resources, not ephemeral stamp resources (rely on RBAC and pipelines there).
4. Each stamp has its own secrets store to limit blast radius.
5. Stamp throughput is a measured number, and the remaining stamps can absorb a failed stamp's
   traffic.

## Scale units

A scale unit is a logical unit that scales independently. Deployment stamps, service units and
cells are the same idea under different names.

Define for each scale unit:

- **Scope**: which components it contains (derived from the capacity model and performance
  requirements).
- **Thresholds**: the metrics that trigger adding or removing a unit.
- **Relationships**: how units relate (for example, one API unit per N workers).
- **Expected load**: requests per user flow, peak RPS, daily/weekly/seasonal patterns, growth.
- **Acceptable degradation**: whether higher response times are tolerable under load.
- **Measured scale-out and scale-in durations**, tracked as operational metrics.

Ways to use scale units on Azure from the guidance:

- A regional deployment stamp provisions and operates regional resources as one interdependent
  unit; add stamps in the same or other regions as load grows.
- A subscription can itself be a scale unit for very high-volume workloads, so subscription limits
  do not constrain growth.
- When a single cluster hits platform limits, deploy more units with clusters.

## Sizing for failover

Let `N` stamps share peak load `P` evenly. If one fails, each survivor carries `P / (N − 1)`.

| Stamps (N) | Normal load per stamp | Load per stamp with one failed | Required headroom over normal |
|------------|-----------------------|--------------------------------|-------------------------------|
| 2 | 50% of P | 100% of P | 100% |
| 3 | 33% of P | 50% of P | 50% |
| 4 | 25% of P | 33% of P | 33% |

Either provision that headroom or prove that autoscale reaches it faster than users notice (and
that regional capacity exists when everyone else is failing over too). Prove the stamp's capacity
with a load test (`resilience-testing`).

## How many regions

From the application platform guidance:

- Deploy in at least two regions to protect against regional outages.
- For an SLO of 99.99% or higher, use at least three regions, and calculate the composite SLO for
  all user flows.
- Constrained geography (two regions, only one with zones): use fault domain isolation so both can
  run active, and host multiple stamps in the primary.
- Single region only: deploy multiple stamps across availability zones; this "dramatically
  constrains" the attainable composite SLO.
- Within one geography, prioritise regional pairs; colocate with users; check service availability
  and roadmap in each region.
- Regional pairs matter for platform behaviour: platform updates are serialized across pairs, and
  in a multi-region outage at least one region in each pair is prioritised for recovery.

## Subscriptions

From the deployment and testing guidance:

- Deploy each regional stamp in a dedicated subscription so subscription limits apply per stamp.
- Multiple stamps in one region go in independent subscriptions.
- Place global shared resources in a dedicated subscription. Avoid a specialised deployment for the
  primary region.
- Put each environment type (development, test, production) in its own subscription so lower
  environments cannot consume production quota.
- In an Azure landing zone, dedicate the subscription to the application to avoid noisy neighbours
  (see `azure-landing-zones`).

## Compute platform

- Containers are recommended as the deployment package: immutable, replaceable, short-lived, state
  kept externally.
- AKS is described as the recommended platform for mission-critical workloads; Azure Container Apps
  fits when you do not need the Kubernetes API (it supports zone redundancy and revision-based
  blue/green). App Service is a feasible alternative.
- Use IaaS VMs only when PaaS cannot meet the need; then use Virtual Machine Scale Sets across
  zones, three or more instances, behind a load balancer.
- Container registry: Premium tier, geo-replicated to every deployment region, zone redundant,
  private endpoints, Entra authentication, admin account disabled, no mutable tags in production,
  and copies of critical public images in your own registry.

## Topology alternatives

| Option | When | Watch out for |
|--------|------|---------------|
| Fully active-active, stateless stamps, global multi-write data | Tier 0, global users | Conflict handling and per-region write cost |
| Partially active-active: stamps everywhere, some components central in the primary region | Data consistency needs a single writer | The central component is a regional single point of failure; document its failover |
| One stamp per zone, several per region | Chatty, latency-sensitive tiers | Zone mapping differs per subscription |
| Single region, multiple stamps | Sovereignty or capacity constraints | Composite SLO ceiling; regional outage is total |
