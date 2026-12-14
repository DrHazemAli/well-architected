---
name: multi-region-data
description: >-
  Designs the data layer of multi-region, mission-critical workloads: classifying data by
  consistency and loss tolerance, choosing replication topology (single-write vs multi-write),
  consistency vs availability trade-offs, Azure Cosmos DB multi-region writes and conflict
  resolution, Azure SQL failover groups, geo-replicated caching, write buffering with queues,
  backups and point-in-time restore, and RPO/RTO per data store. Use when the user asks how to
  replicate data across regions, pick a consistency level, resolve write conflicts, set RPO/RTO,
  or fail over a database.
license: MIT
metadata:
  category: mission-critical
  version: "1.0.0"
  tags: "mission-critical, multi-region, data replication, consistency, cosmos db, azure sql, rpo, rto, backup, conflict resolution"
---

# Multi-Region Data

Stateless stamps are easy to replace; data is not. In a mission-critical design the data layer
usually decides what "active-active" really means, how much can be lost in a regional outage, and
how long recovery takes. Every replication choice is a trade-off between consistency, availability,
latency and cost, and no distributed system offers zero data loss and zero recovery time at once.
This skill makes those trade-offs explicit per data entity, then maps them onto data stores and
failover procedures.

## When to use

- Designing or reviewing data replication for a workload deployed in more than one region.
- Choosing between single-write-region and multi-write-region topologies.
- Picking a consistency level and conflict resolution policy.
- Setting and validating RPO and RTO per data store.
- Designing failover, failback and restore procedures for databases and caches.

## When not to use

- Data modelling, normalisation and query design: use `data-design` and `database`.
- Choosing Azure data services for a non-mission-critical workload: use `azure-data-services`.
- Analytics platforms and lakehouses: use `data-platform-architecture`.
- Routing users to regions: use `global-traffic-routing`.

## Core principles

1. **Classify data before choosing technology.** Different entities tolerate different staleness,
   loss and conflict behaviour. One policy for everything is usually wrong for something.
2. **Name the trade-off.** Strong consistency across regions costs availability and latency;
   multi-region writes cost consistency (and money). Write down which you chose and why.
3. **RPO and RTO per store, measured.** Targets come from the business, but the achievable values
   come from the replication mode and the failover procedure. Test them.
4. **Writes are the hard part.** Reads scale with replicas; writes need a single-writer design or
   a conflict strategy.
5. **Keep data stores outside stamps.** Stamps are replaced per release; data stores live in the
   regional or global layer and must survive many stamp generations.
6. **Prefer forced, customer-controlled failover.** Automatic provider-declared failover can take
   an hour or more. Own the decision and automate it from the health model.
7. **Replication is not backup.** Corruption and deletes replicate instantly. Keep point-in-time
   restore and test restores.
8. **Plan for the store being unavailable.** Buffer writes in a durable queue and replay them, or
   degrade gracefully.

## Workflow

### 1. Inventory and classify data

For each entity: owner, read/write ratio, size and growth, who writes it from which regions,
acceptable staleness, acceptable loss (RPO), recovery time (RTO), conflict tolerance, regulatory
location constraints. Use [assets/data-entity-classification.md](assets/data-entity-classification.md).

### 2. Choose a topology per class

Use the decision guide. Record the consistency level, write topology, conflict policy and the
resulting RPO/RTO. See [references/consistency-and-replication.md](references/consistency-and-replication.md).

### 3. Map to services

- Document data with multi-region writes: Azure Cosmos DB. See
  [references/cosmos-db-multi-region.md](references/cosmos-db-multi-region.md).
- Relational data: Azure SQL Database with failover groups; PostgreSQL Flexible Server where
  appropriate. See [references/relational-and-cache.md](references/relational-and-cache.md).
- Cache: Azure Managed Redis with active geo-replication, or a regional cache per region.
- Write buffering and decoupling: Azure Service Bus or Event Hubs (see
  `azure-messaging-integration`).

### 4. Design client behaviour

Preferred-region lists, retry and timeout policies, idempotent writes, conflict handling code, and
what the application does when the store is read-only or unreachable.

### 5. Design failover, failback and restore

Who or what triggers failover, what the health model signal is, the forced-failover steps,
expected data loss, failback steps, reconciliation of unreplicated writes, and restore from backup.
See [references/backup-and-recovery.md](references/backup-and-recovery.md).

### 6. Validate

Run failover and restore drills under load and measure actual RPO and RTO (see
`resilience-testing`). Update targets or design when measurements miss.

## Decision guide

| Requirement | Topology | Azure option | Trade-off |
|-------------|----------|--------------|-----------|
| Writes must continue in every region during a regional outage | Multi-region writes | Cosmos DB with a write region per deployment region | Conflicts; no strong consistency; cost per write region |
| No data loss acceptable, single writer acceptable | Single write region, strong consistency, synchronous replication | Cosmos DB strong consistency (single write region) | Higher write latency; write outage until failover |
| Relational model with transactions | Single primary, async geo-replicas | Azure SQL failover groups | Forced failover may lose recent writes; one write region |
| Reads must be local everywhere, writes can be central | Single write region, read replicas per region | Cosmos DB single-write multi-read; SQL readable secondaries | Writes cross regions; stale reads |
| Data must stay in one geography | Region pair or regions within the geography | Any of the above, restricted | Fewer failover options |
| Data loss of minutes acceptable, cost sensitive | Backup and restore or single region with zones | Zone-redundant deployment plus geo-backup | RTO in hours |
| Shared cache across regions | Active geo-replicated cache | Azure Managed Redis active geo-replication | Eventual consistency, no sync-time SLA |
| Cache can be cold after failover | Independent regional caches | Azure Managed Redis per region | Cache warm-up load on database |
| Store may be briefly unavailable for writes | Queue-based write buffer with replay | Service Bus / Event Hubs | Read-after-write latency |

## Patterns and anti-patterns

| Do | Avoid |
|----|-------|
| Classify entities and choose per class | One consistency setting for all data |
| Partition by tenant or region so most writes have one home | Random multi-region writes to the same item |
| Idempotent writes with client-generated IDs | Retries that create duplicates after failover |
| Read-your-writes via session tokens or routing | Assuming replicas are instantly consistent |
| Customer-controlled, health-model-triggered failover | Waiting for the provider to declare an outage |
| Point-in-time restore plus restore drills | Treating geo-replication as backup |
| Separate analytics from transactional stores | Running heavy analytical queries on the primary |
| Version documents and tolerate old shapes | Schema changes that assume all regions upgraded together |

## Checklist

- [ ] Every entity has a classification with RPO, RTO, staleness and conflict tolerance.
- [ ] Topology, consistency and conflict policy are recorded per store with the reason.
- [ ] Data stores sit outside stamps and survive stamp replacement.
- [ ] Clients have preferred-region lists, timeouts, retries and idempotent writes.
- [ ] Conflict resolution is defined and tested; conflict feeds are monitored where used.
- [ ] Failover is customer-controlled, triggered from the health model, and automated.
- [ ] Failback and write-region restoration are documented; recovered regions are not assumed to
      be promoted back automatically.
- [ ] Point-in-time restore is enabled and restore drills run on a schedule.
- [ ] A write-buffer or degraded mode exists for write unavailability.
- [ ] Replication lag and geo-replication health are monitored and alerted.
- [ ] Analytical workloads are isolated from transactional throughput.
- [ ] Measured RPO and RTO from drills meet targets.

## Sharp edges

- **Strong consistency and multi-region writes do not mix.** Cosmos DB does not allow strong
  consistency with multiple write regions.
- **Bounded staleness with multi-region writes is an anti-pattern** per Microsoft, and its minimum
  bounds for multi-region accounts are large (100,000 writes or 300 seconds).
- **Provider-managed failover is slow.** Cosmos DB service-managed failover can take an hour or
  more; Azure SQL Microsoft-managed failover has a grace period of at least one hour and fails
  over all groups in the region. Prefer customer-controlled forced failover.
- **Control-plane changes during an outage hurt.** Changing write regions, consistency, network
  or throughput settings on a Cosmos DB account during a regional outage can cause inconsistency
  and delay recovery.
- **Recovered write regions come back as read regions.** Moving the write region back is your job.
- **Delete wins.** In Cosmos DB conflict resolution, a delete beats a concurrent insert or replace
  regardless of the resolution path.
- **Custom conflict resolution is decided at creation.** The merge stored procedure policy exists
  only for the NoSQL API and cannot be added to an existing container.
- **SLA math is not error-budget math.** The Cosmos DB SLA averages failed requests, which may not
  match a request-level error budget.
- **Geo-replicated caches have no sync-time SLA.** Do not use the cache as a source of truth.
- **Cost scales with write regions.** Throughput is provisioned in every region; multi-write
  multiplies it.

## Related skills

- `mission-critical-architecture` — where data stores sit relative to stamps.
- `health-modeling` — signals that trigger data failover.
- `resilience-testing` — failover and restore drills.
- `mission-critical-operations` — runbooks for data failover and restore.
- `zero-downtime-deployment` — expand/contract schema changes across regions.
- `azure-data-services`, `database`, `data-design`, `azure-messaging-integration`.

## Reference files

| File | Read it when |
|------|--------------|
| [references/consistency-and-replication.md](references/consistency-and-replication.md) | You choose consistency, topology and conflict strategy |
| [references/cosmos-db-multi-region.md](references/cosmos-db-multi-region.md) | You configure Cosmos DB across regions, clients and failover |
| [references/relational-and-cache.md](references/relational-and-cache.md) | You use Azure SQL failover groups, PostgreSQL or geo-replicated Redis |
| [references/backup-and-recovery.md](references/backup-and-recovery.md) | You set RPO/RTO, backups, restore and failback procedures |
| [assets/data-entity-classification.md](assets/data-entity-classification.md) | You classify data entities |

## Sources

- [Data platform considerations for mission-critical workloads](https://learn.microsoft.com/en-us/azure/well-architected/mission-critical/mission-critical-data-platform) — Cosmos DB multi-region writes, SQL and PostgreSQL options, caching, CQRS, analytics separation.
- [Consistency levels in Azure Cosmos DB](https://learn.microsoft.com/en-us/azure/cosmos-db/consistency-levels) — five levels, multi-write restrictions, RPO table.
- [Conflict types and resolution policies](https://learn.microsoft.com/en-us/azure/cosmos-db/conflict-resolution-policies) — last writer wins, custom merge, conflicts feed.
- [Azure Cosmos DB for NoSQL region outage behaviour](https://learn.microsoft.com/en-us/azure/reliability/reliability-cosmos-db-nosql) — service-managed vs forced failover, per-partition automatic failover, recovery, SDK preferred regions.
- [Continuous backup with point-in-time restore in Azure Cosmos DB](https://learn.microsoft.com/en-us/azure/cosmos-db/continuous-backup-restore-introduction) — tiers, restore behaviour, what is not restored.
- [Failover groups overview and best practices (Azure SQL Database)](https://learn.microsoft.com/azure/azure-sql/database/failover-group-sql-db) — listeners, failover policies, data loss, DNS TTL, lag monitoring.
- [az sql failover-group (Azure CLI reference)](https://learn.microsoft.com/en-us/cli/azure/sql/failover-group) — set-primary with planned and forced options.
- [Active geo-replication for Azure Managed Redis](https://learn.microsoft.com/en-us/azure/redis/how-to-active-geo-replication) — group size, CRDTs, eventual consistency, failover responsibility.
- [Develop a disaster recovery plan for multi-region deployments](https://learn.microsoft.com/en-us/azure/well-architected/design-guides/disaster-recovery) — criticality tiers and RPO/RTO.
