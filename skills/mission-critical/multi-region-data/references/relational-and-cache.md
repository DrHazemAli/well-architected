# Relational stores and caches across regions

## Azure SQL Database failover groups

| Aspect | Behaviour |
|--------|-----------|
| Endpoints | Read-write listener `<fog-name>.database.windows.net`; read-only listener `<fog-name>.secondary.database.windows.net`; names do not change after failover |
| Replication | Asynchronous to the secondary |
| Failover (planned) | Full synchronisation before switching roles; no data loss; only possible when the primary is reachable |
| Forced failover | Immediate switch; recent changes may be lost |
| Failover policy | Customer managed (`manual`) is highly recommended. Microsoft managed (`automatic`) fails over all groups in the region, only after a grace period of at least one hour, and may be executed only in extreme circumstances |
| DNS | Listener records have a 30-second TTL; clients follow only after their DNS cache refreshes |
| Lag monitoring | `sys.dm_geo_replication_link_status` |
| Multiple secondaries | Preview, not recommended for production at the time of writing |

Mission-critical guidance adds: Business Critical tier offers a 99.995% SLA; geo-replication
across up to four regions; zone redundancy; consider automated failover triggers tied to the
health model. For more than four regions, consider application-level sharding or a multi-write
store.

Application guidance:

- Connection string server name: the read-write listener for read-write traffic; the read-only
  listener with `ApplicationIntent=ReadOnly` for reporting traffic that tolerates lag.
- Use connection retry logic for transient errors during failover; connections drop when roles
  switch.
- Make authentication (logins, Entra ID principals) and network access work on the secondary
  before you need it.
- Keep the number of databases per failover group small; watch for growing lag in small elastic
  pools with many databases.

Failover automation (shape only):

```bash
# Customer-managed failover of a failover group.
# Planned first; falls back to forced failover (possible data loss) if planned fails.
az sql failover-group set-primary \
  --name <fog-name> --resource-group <rg> --server <server-name> \
  --try-planned-before-forced-failover

# Forced failover only (primary unreachable; unreplicated changes may be lost):
#   add --allow-data-loss instead
```

The Azure CLI reference does not spell out which server `--server` must name in every case; test
the exact invocation in a drill environment before it goes into a runbook.

## Azure Database for PostgreSQL Flexible Server

Microsoft's mission-critical guidance lists it for workloads needing zone support and its 99.95%
SLA, and Elastic Clusters (Citus) for sharding. It has a single write primary; treat cross-region
designs like the single-write-region topology and test failover and data loss explicitly.

## Caching

Azure Cache for Redis is retiring; Microsoft recommends Azure Managed Redis for new designs.

| Option | Behaviour | Use when |
|--------|-----------|----------|
| Regional cache per stamp or region | Independent; cold after failover | Cache is purely an accelerator and the store can absorb warm-up load |
| Active geo-replication (Azure Managed Redis) | Up to five instances in a group; CRDT-based; eventual consistency; no SLA on sync time | Shared session-like or reference data across regions |

Active geo-replication constraints:

- All caches in the group need the same configuration (SKU, capacity, eviction policy,
  clustering policy, modules, TLS).
- High availability configuration required; data persistence not supported with it; some SKUs
  are excluded. Check the current list.
- `FLUSHALL` and `FLUSHDB` are blocked; use the flush operation.
- The application decides which instance it reads and writes; on regional failure it must switch
  to another instance (decide the target in advance; a circuit breaker helps).
- A cache that is down can be force-unlinked from the group; it must then be deleted and recreated
  to rejoin.
- Alert when the Geo Replication Healthy metric reports unhealthy for more than 60 minutes; shorter
  unhealthy periods can occur during maintenance or scaling.

General cache rules:

- A cache is another point of failure; the application must work, more slowly, without it.
- Expire or invalidate entries when the source data changes; version keys when the cached shape
  changes.
- Monitor CPU, memory, server load and evictions to decide when to scale.
- Model the database load if every cache is cold at once after a failover.
