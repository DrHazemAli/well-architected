---
name: azure-data-services
description: >-
  Chooses and configures Azure operational data services: Azure SQL Database, Azure Cosmos DB
  (partition keys, consistency levels, RU/s planning, multi-region), Azure Database for
  PostgreSQL flexible server, Azure Storage redundancy, and Azure Managed Redis (the successor to
  Azure Cache for Redis), including backup, HA and DR options and passwordless access. Use when
  the user asks which Azure database to use, Cosmos DB partition key or RU questions, SQL
  failover groups, Postgres HA, storage LRS/ZRS/GZRS or Redis on Azure.
license: MIT
metadata:
  category: azure
  version: "1.0.0"
  tags: "azure, azure-sql, cosmos-db, postgresql, azure-storage, redis, azure-managed-redis, partitioning, backup, disaster-recovery"
---

# Azure Data Services

Choosing an Azure data store starts with the data model and access pattern, then the
non-functional needs: consistency, latency, scale, availability, recovery targets and cost. Each
Azure data service has its own HA (zones), DR (geo-replication or geo-backup) and backup model,
and the details differ enough that "turn on geo-redundancy" is never a complete answer. A good
design names the service and tier, the partitioning or sharding key, the zone and region
configuration, the backup retention, the measured RTO/RPO, and passwordless (Microsoft Entra ID)
access for the application.

## When to use

- Picking a database, cache or storage service for an Azure workload.
- Designing a Cosmos DB container: partition key, consistency level, throughput mode, regions.
- Planning HA/DR for Azure SQL Database or Azure Database for PostgreSQL.
- Choosing Azure Storage redundancy (LRS, ZRS, GRS, GZRS and read-access variants).
- Moving from Azure Cache for Redis to Azure Managed Redis.
- Switching an app from connection-string secrets to managed identity access.

## When not to use

- Analytics platforms, lakehouses and data warehousing: use `data-platform-architecture`.
- Schema and data modeling in general: use `data-design` and `database`.
- SQL query writing and tuning: use `sql`.
- Active-active multi-region data design for mission-critical systems: use `multi-region-data`.
- Network isolation and identity details: use `azure-identity-security`.

## Core principles

1. **Choose by data model and access pattern first.** Relational with joins and transactions →
   Azure SQL or PostgreSQL. Document or key-value at global scale with predictable latency →
   Cosmos DB. Cache or session → Azure Managed Redis. Files and blobs → Azure Storage.
2. **Partitioning is a design decision, not a tuning knob.** A Cosmos DB partition key cannot be
   changed in place; changing it means copying data to a new container.
3. **Zones for HA, regions for DR, backups for corruption.** These solve different problems; you
   usually need all three for production.
4. **Know your RPO per failure mode.** Zone failover in SQL Database and zone-redundant
   PostgreSQL HA expect no data loss; cross-region asynchronous replication can lose recent writes.
5. **Passwordless by default.** Use Microsoft Entra ID with managed identities and disable key or
   password auth where the service supports it.

## Workflow

### 1. Ask

- Data model (relational, document, key-value, graph, time series, blobs/files) and size now and
  in two years.
- Top read and write queries; which ones must be fast; transactions needed across entities?
- Consistency needs (read-your-writes? strict ordering? global strong?).
- Throughput profile: steady, spiky, idle; peak requests per second.
- Availability target, RTO, RPO; single region, multi-region read, multi-region write.
- Compliance: data residency, retention, immutability.
- Team familiarity (SQL Server, PostgreSQL, NoSQL).

### 2. Choose the service (decision guide below)

### 3. Design the specifics

- **Cosmos DB:** partition key (high cardinality, in most queries, immutable), consistency
  level, throughput mode (provisioned manual, autoscale, serverless), regions and failover, backup
  mode. See [references/cosmos-db.md](references/cosmos-db.md).
- **Azure SQL Database / PostgreSQL:** tier, zone redundancy, geo-replication or failover group
  (SQL) or read replicas with virtual endpoints (PostgreSQL), backup retention and redundancy. See
  [references/relational.md](references/relational.md).
- **Storage and Redis:** redundancy, lifecycle and tiering; Managed Redis tier, zones
  and geo-replication. See [references/storage-and-cache.md](references/storage-and-cache.md).

### 4. Produce

- A data store decision record (requirement → service → tier → rejected options).
- A BCDR table per store: failure mode, mechanism, expected RTO, expected RPO, last test date
  ([references/backup-ha-dr.md](references/backup-ha-dr.md)).
- IaC parameters (zone redundancy, backup redundancy, local auth disabled, public network access).
- Application connection code using `DefaultAzureCredential` (dev) or a managed identity credential (prod).

## Decision guide

| If… | Prefer… | Because… |
|-----|---------|----------|
| Relational, SQL Server compatibility, managed PaaS | **Azure SQL Database** | Azure handles patching and backups; zone redundancy and failover groups built in |
| You need higher compatibility with an on-premises SQL Server engine | **Azure SQL Managed Instance** | Higher engine compatibility with the benefits of a managed platform |
| You need OS-level access or capabilities only IaaS provides | **SQL Server on Azure Virtual Machines** | IaaS; you manage patching and backups |
| Relational on open source engines | **Azure Database for PostgreSQL** (flexible server) or Azure Database for MySQL | Zone-redundant HA, read replicas, PITR |
| Document or key-value data, elastic scale, low single-digit-ms point reads, optional multi-region writes | **Azure Cosmos DB for NoSQL** | Partitioned, globally distributed, tunable consistency |
| MongoDB-compatible document store, or migrating MongoDB workloads | **Azure DocumentDB** | Fully managed, MongoDB-compatible; Microsoft's decision guide points MongoDB workloads here |
| Low-latency key-value data: cache, session state | **Azure Managed Redis** | In-memory, high throughput; Azure Cache for Redis is retiring and Managed Redis is the replacement |
| Column-family (Cassandra) | **Azure Managed Instance for Apache Cassandra** | Managed Cassandra |
| Unstructured files, images, backups, data lake | **Azure Blob Storage / Data Lake Storage** | Cheapest at scale; redundancy per account |
| Full-text and vector search | **Azure AI Search** | Search engine capabilities |
| Time series and log analytics | **Azure Data Explorer** | Optimized for time series |
| Large-scale analytics | **Microsoft Fabric** | See `data-platform-architecture` |

### Cosmos DB throughput mode

| If… | Prefer… | Because… |
|-----|---------|----------|
| Intermittent or unpredictable traffic, low average-to-peak, single region is fine | **Serverless** | Billed per RU consumed; serverless accounts are single-region only |
| Variable traffic, average utilization below about 66% of max | **Autoscale** provisioned | Scales between 10% and 100% of max RU/s; the autoscale rate per RU/s is 1.5× the manual rate |
| Steady traffic, utilization above about 66% | **Manual (standard)** provisioned | Cheaper when you use most of what you provision |
| Multi-region writes with more than one region | **Autoscale** | Microsoft notes the rate is the same as manual in this case |

### Cosmos DB consistency

| If the app needs… | Use… | Cost |
|-------------------|------|------|
| Linearizable reads everywhere (and can accept single write region) | Strong | Reads cost 2× RU; not allowed with multiple write regions |
| Bounded lag (K versions or T time) | Bounded staleness | Reads cost 2× RU |
| Read-your-writes within a client session (most apps) | **Session** | Standard read cost |
| No out-of-order reads | Consistent prefix | Standard |
| Maximum availability, ordering not needed | Eventual | Standard |

## Patterns and anti-patterns

Passwordless Cosmos DB access (Python):

```python
from azure.cosmos import CosmosClient
from azure.identity import DefaultAzureCredential

client = CosmosClient("https://<account>.documents.azure.com:443/", credential=DefaultAzureCredential())
container = client.get_database_client("orders").get_container_client("orders")
item = container.read_item(item="<id>", partition_key="<customerId>")   # point read: cheapest operation
```

Grant the identity a Cosmos DB **data plane** role (Azure RBAC roles such as Contributor do not
grant data access), then disable keys:

```bash
az cosmosdb sql role assignment create \
  --resource-group <rg> --account-name <account> \
  --role-definition-id 00000000-0000-0000-0000-000000000002 \
  --principal-id <managed-identity-principal-id> \
  --scope "/"
# 00000000-0000-0000-0000-000000000002 = Cosmos DB Built-in Data Contributor

az resource update --resource-group <rg> --name <account> \
  --resource-type "Microsoft.DocumentDB/databaseAccounts" \
  --set properties.disableLocalAuth=true
```

Passwordless Azure SQL Database (C#, `Microsoft.Data.SqlClient`):

```csharp
// Connection string (no password):
// Server=tcp:<server>.database.windows.net,1433;Initial Catalog=<db>;Encrypt=True;
// TrustServerCertificate=False;Connection Timeout=30;Authentication="Active Directory Default";
using var conn = new SqlConnection(builder.Configuration.GetConnectionString("AZURE_SQL_CONNECTIONSTRING"));
await conn.OpenAsync();
```

```sql
-- Run as the Microsoft Entra admin of the database:
CREATE USER [id-orders-api] FROM EXTERNAL PROVIDER;
ALTER ROLE db_datareader ADD MEMBER [id-orders-api];
ALTER ROLE db_datawriter ADD MEMBER [id-orders-api];
```

```text
✅ Partition key /customerId for an orders container queried by customer; items for one
   customer stay under 20 GB; hierarchical key /tenantId/customerId if a tenant can exceed 20 GB.
❌ Partition key /status or /createdDate: low cardinality or hot partition on today's date.
```

```text
✅ SQL failover group with the app using the read-write listener endpoint.
❌ Active geo-replication alone with the app pointed at the primary server name: after failover
   you must reconfigure the app.
```

```text
✅ Storage account for critical blobs on GZRS (or RA-GZRS if the app can read from the secondary).
❌ LRS for data that cannot be reconstructed.
```

## Checklist

- [ ] Data store chosen from data model and access patterns, with rejected options recorded
- [ ] Cosmos DB: partition key has high cardinality, appears in hot queries, never changes; no
      logical partition expected to exceed 20 GB
- [ ] Cosmos DB: consistency level justified; throughput mode chosen from utilization data
- [ ] Zone redundancy enabled where the tier supports it (SQL, PostgreSQL HA, Cosmos DB regions, storage ZRS/GZRS)
- [ ] Cross-region DR mechanism chosen to meet RTO/RPO, and the failover procedure is written down
- [ ] Backup retention and backup storage redundancy set deliberately; restores tested
- [ ] Applications use Microsoft Entra ID (managed identity); keys/passwords disabled where possible
- [ ] Public network access disabled or restricted; private endpoints with central DNS where required
- [ ] Redis: on Azure Managed Redis, or a dated migration plan off Azure Cache for Redis

## Sharp edges

- **Hot or oversized partitions (Cosmos DB)** — a logical partition is limited to 20 GB and to the
  10,000 RU/s of its physical partition. Fix: high-cardinality key, synthetic key or hierarchical
  partition keys (up to three levels).
- **Cross-partition queries** — queries without the partition key fan out to every physical
  partition (about 2–3 RU overhead each). Include the key as an equality filter in hot queries.
- **Strong consistency and multi-region writes** — not allowed together; strong also doubles read RU.
- **Session consistency surprises** — session tokens are per client and per partition; a new
  client instance or a client that never wrote to a partition reads like eventual consistency.
- **Serverless Cosmos DB** cannot add regions; choose provisioned if you might need geo-distribution.
- **Service-managed failover (Cosmos DB)** can take an hour or more; Microsoft recommends forced
  (customer-managed) failover or per-partition automatic failover for fast recovery.
- **SQL Database zone redundancy** is not available on Basic and Standard (DTU) tiers; Hyperscale
  must enable it at creation.
- **Microsoft-managed SQL failover** waits for at least the grace period and can lose data;
  customer-managed failover is recommended.
- **Backup redundancy changes** (SQL) apply only to future backups and can take up to 48 hours;
  geo-restore is disabled as soon as a database moves to LRS or ZRS backup storage. Hyperscale
  backup redundancy can be set only at creation.
- **PostgreSQL Burstable tier** supports neither HA nor read replicas, and replica promotion is
  never automatic: someone has to run it.
- **Azure Cache for Redis retirement** — Basic/Standard/Premium retire 30 September 2028;
  Enterprise/Enterprise Flash retire 31 March 2027. Check the Azure Managed Redis cluster policy
  you choose and that your client library supports cluster mode before migrating.

## Related skills

- `azure-well-architected` — CO:10, PE:08 and RE:09 reviews of the data tier.
- `azure-identity-security` — managed identities, private endpoints, Key Vault.
- `azure-app-hosting` — the compute side of the connection.
- `multi-region-data` — active-active and conflict handling at mission-critical scale.
- `data-design`, `database`, `sql` — modeling and query work.
- `data-platform-architecture` — analytics, Fabric, lakehouse.

## Reference files

| File | Read it when |
|------|--------------|
| [references/cosmos-db.md](references/cosmos-db.md) | Designing partition keys, RU budgets, consistency and multi-region Cosmos DB |
| [references/relational.md](references/relational.md) | Configuring Azure SQL Database or Azure Database for PostgreSQL |
| [references/storage-and-cache.md](references/storage-and-cache.md) | Choosing storage redundancy or Azure Managed Redis tiers |
| [references/backup-ha-dr.md](references/backup-ha-dr.md) | Building the BCDR table with RTO/RPO per failure mode |

## Sources

- [Data store decision tree](https://learn.microsoft.com/azure/architecture/guide/technology-choices/data-store-decision-tree) — service choice by workload.
- [Partitioning in Azure Cosmos DB](https://learn.microsoft.com/azure/cosmos-db/partitioning) — limits and key selection.
- [Consistency levels in Azure Cosmos DB](https://learn.microsoft.com/azure/cosmos-db/consistency-levels) — guarantees and RU cost.
- [Provisioned throughput vs serverless](https://learn.microsoft.com/azure/cosmos-db/throughput-serverless) and [Manual vs autoscale](https://learn.microsoft.com/azure/cosmos-db/how-to-choose-offer) — throughput modes.
- [Reliability in Azure Cosmos DB](https://learn.microsoft.com/azure/reliability/reliability-cosmos-db) — zones, failover, RPO.
- [Connect to Azure Cosmos DB for NoSQL using RBAC and Microsoft Entra ID](https://learn.microsoft.com/azure/cosmos-db/how-to-setup-rbac) — data plane roles, disabling keys, code.
- [Reliability in Azure SQL Database](https://learn.microsoft.com/azure/reliability/reliability-sql-database) and [Automated backups](https://learn.microsoft.com/azure/azure-sql/database/automated-backups-overview) — HA/DR and backups.
- [Passwordless connections for Azure SQL Database (.NET)](https://learn.microsoft.com/azure/azure-sql/database/azure-sql-passwordless-migration) — connection string and T-SQL.
- [Reliability in Azure Database for PostgreSQL](https://learn.microsoft.com/azure/reliability/reliability-database-postgresql) — HA modes, replicas, backups.
- [Azure Storage redundancy](https://learn.microsoft.com/azure/storage/common/storage-redundancy) — redundancy options.
- [Azure Managed Redis overview](https://learn.microsoft.com/azure/redis/overview) and [Azure Cache for Redis retirement FAQ](https://learn.microsoft.com/azure/azure-cache-for-redis/retirement-faq) — tiers and retirement dates.
