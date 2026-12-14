# Azure Storage redundancy and Azure Managed Redis

Paraphrased from the Microsoft Learn pages listed at the end.

## Azure Storage redundancy

| Option | Copies | Durability (per year, as stated by Microsoft) | Protects against |
|--------|--------|-----------------------------------------------|------------------|
| LRS | 3 in one datacenter | At least 11 nines | Disk and node failure |
| ZRS | 3 across zones in the primary region | At least 12 nines | Datacenter or zone failure |
| GRS | LRS in primary + LRS in secondary region | At least 16 nines | Regional disaster (after failover) |
| GZRS | ZRS in primary + LRS in secondary region | At least 16 nines | Zone and regional failure |
| RA-GRS / RA-GZRS | As GRS / GZRS, plus read access to the secondary | At least 16 nines; 99.99% read availability SLA | Lets the app read during a primary outage |

Guidance from the docs, summarized:

- Use ZRS in the primary region for high availability, and add geo-replication where you need DR.
- GZRS is Microsoft's recommendation for maximum durability and availability with DR.
- Azure Files and Data Lake Storage workloads: ZRS is recommended where available.
- Redundancy is a setting of the whole storage account; put data with different needs in
  different accounts.
- Replication to the secondary is asynchronous. Customer-managed account failover promotes the
  secondary. Geo priority replication for block blobs targets an RPO of 15 minutes or less.
- Use the RA-* variants only if the application is written to read from the secondary endpoint
  and can tolerate stale data.

Redundancy is not backup: deletes and overwrites replicate too. Pair redundancy with soft delete,
versioning or point-in-time restore for blobs where accidental change is a risk (see the Azure
Storage data protection docs).

## Azure Managed Redis (replaces Azure Cache for Redis)

### Retirement of Azure Cache for Redis

| Tier | Retirement date |
|------|-----------------|
| Basic, Standard, Premium | 30 September 2028 |
| Enterprise, Enterprise Flash | 31 March 2027 |

Microsoft recommends moving to Azure Managed Redis now rather than near the deadlines. New designs
should start on Azure Managed Redis.

### Tiers

| Tier | Memory : vCPU | Use for |
|------|---------------|---------|
| Memory Optimized | 8:1 | Memory-heavy workloads that do not need top throughput; dev/test |
| Balanced | 4:1 | Most standard workloads |
| Compute Optimized | 2:1 | Maximum throughput |
| Flash Optimized | Memory + NVMe | Large datasets where cold keys can move to disk |

### Design notes

- In regions with availability zones, nodes are distributed across zones by default.
- Active geo-replication links caches in several regions; it is not available on Flash Optimized
  or on the smallest Balanced sizes (B0, B1).
- Microsoft Entra ID authentication is supported; prefer it over access keys.
- Non-clustered instances are available on the in-memory tiers but not on Flash Optimized. If the
  cache uses a clustered policy, confirm your client library supports Redis cluster mode.
- Treat the cache as rebuildable: the app must work (slower) if the cache is empty or unavailable.

## Sources

- https://learn.microsoft.com/azure/storage/common/storage-redundancy
- https://learn.microsoft.com/azure/redis/overview
- https://learn.microsoft.com/azure/azure-cache-for-redis/retirement-faq
