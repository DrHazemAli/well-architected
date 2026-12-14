# Capacity, quotas and reservations

## Quota versus capacity

| Concept | Meaning | Implication |
|---------|---------|-------------|
| Quota | Your subscription's permission to deploy a resource amount in a region | Request increases ahead of need; some quotas are not adjustable without support |
| Capacity | Physical infrastructure available in a region or zone at the time you deploy | Not guaranteed by quota; may not be available when you ask |
| Capacity reservation | Compute capacity set aside for you in a region or zone | Billed at the VM rate even when unused; covered by an SLA; limited VM series and deployment types |

Microsoft states that an assigned quota does not reserve or guarantee capacity.

## Planning for failover

Size each region for its normal share plus the share it inherits when another region or stamp
fails (see `mission-critical-architecture` for headroom by number of regions). Then check:

| Check | How |
|-------|-----|
| Quota for peak plus failover in every region and subscription | My quotas / Quotas + usage; Quota REST API (Compute, Machine Learning) for automation |
| Non-compute limits (IP addresses, load balancer rules, throughput units, request units) | Per-service limits documentation; include in the capacity model |
| Quota headroom for blue/green releases | Blue and green stamps coexist during releases |
| Capacity certainty for critical compute | Capacity reservation per region or zone, or accept the risk explicitly |
| Ongoing usage | Quota alerts at thresholds; review in the operational review |

## Capacity reservations

Use when the workload cannot tolerate a failed scale-out during a regional event, for example
business continuity, disaster recovery and scale-out of mission-critical applications (Microsoft's
listed scenarios). Constraints to design around:

- One reservation per region, optionally pinned to a zone.
- Billed at the VM size's rate whether used or not; savings plan and reserved instance discounts
  can apply.
- The reservation consumes quota; VMs deployed into it skip quota checks up to the reserved amount.
- VMs must reference the reservation to use it.
- Not supported for some VM series and for spot VMs, dedicated hosts, availability sets, proximity
  placement groups, Ultra Disk and some scale set configurations; check the current list.
- Size or location of a reservation cannot be changed; create a new one.

## Capacity model template

| Region | Normal share | Failover share | Compute units needed | Quota | Reserved | Gap | Action |
|--------|-------------|----------------|----------------------|-------|----------|-----|--------|
| | | | | | | | |

Review it when traffic forecasts change, before peak events, and after adding stamps or regions.
