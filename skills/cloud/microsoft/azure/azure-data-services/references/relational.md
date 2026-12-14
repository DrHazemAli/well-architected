# Azure SQL Database and Azure Database for PostgreSQL

Paraphrased from the Microsoft Learn pages listed at the end. Confirm tier-specific details on
those pages before committing to a design.

## Azure SQL Database

### High availability within a region

| Setting | What the docs say (summary) |
|---------|-----------------------------|
| Zone redundancy support | vCore General Purpose, Business Critical and Hyperscale; DTU Premium. Not Basic or Standard (DTU) |
| Cost | General Purpose zone redundancy carries an extra charge |
| Hyperscale | Zone redundancy must be chosen at creation |
| Zone failure | Automatic failover, typically under 30 seconds, with no data loss |

### Disaster recovery across regions

| Option | Use when | Notes |
|--------|----------|-------|
| Active geo-replication | Per-database readable secondaries, manual failover per database | Application must switch to the new primary's server name |
| Failover groups | Groups of databases fail over together behind stable listener endpoints | Use the read-write listener in the app; read-only listener for read scale-out |
| Geo-restore | Cheapest DR; restore from geo-redundant backups | Longer RTO; RPO depends on backup replication; disabled if backup storage is LRS or ZRS |

Failover policy for failover groups: customer-managed is recommended. With Microsoft-managed
failover, Microsoft waits at least the grace period (one hour minimum) before failing over, and a
forced failover of asynchronous replication can lose recent writes. Planned failover can take up
to about 60 seconds.

### Backups

| Fact | Value |
|------|-------|
| Full backups | Weekly |
| Differential backups | Every 12 or 24 hours |
| Transaction log backups | About every 10 minutes |
| Point-in-time restore retention | Default 7 days; 1–35 days (Basic: 1–7) |
| Long-term retention | Up to 10 years |
| Backup storage redundancy | LRS, ZRS, GRS or GZRS; default GRS |
| Changing redundancy | Applies to future backups only; can take up to 48 hours; geo-restore disabled as soon as LRS or ZRS is chosen |
| Hyperscale | Snapshot-based backups; backup redundancy can only be set at creation |

### Passwordless access

1. Set a Microsoft Entra admin on the logical server.
2. Give the app a managed identity (user-assigned is easier to reuse across slots and environments).
3. As the Entra admin, create a contained user and grant the narrowest roles the app needs:

   ```sql
   CREATE USER [id-orders-api] FROM EXTERNAL PROVIDER;
   ALTER ROLE db_datareader ADD MEMBER [id-orders-api];
   ALTER ROLE db_datawriter ADD MEMBER [id-orders-api];
   -- Microsoft's sample also adds db_ddladmin; grant it only to an identity that runs migrations.
   ```

4. Use `Authentication="Active Directory Default"` in the connection string with
   `Microsoft.Data.SqlClient`. Microsoft recommends least privilege in production: separate
   identities with specific permissions rather than one elevated identity.

## Azure Database for PostgreSQL (flexible server)

### High availability

| Mode | Facts |
|------|-------|
| Zone-redundant HA | Standby in another zone; recommended where the region supports zones |
| Zonal (same-zone) HA | Standby in the same zone; protects against node-level failure, not a zone outage |
| Replication | Synchronous to the standby, so committed writes are not lost on failover |
| Failover time | Typically 60–120 seconds |
| Burstable tier | No HA and no read replicas |

### Read replicas and DR

- Up to five read replicas, which can be in other regions.
- Virtual endpoints give stable names for the writer and reader, so the app does not change
  connection strings after promotion.
- Promotion takes about 1–3 minutes and is never automatic: plan who triggers it and how.
- Replication to replicas is asynchronous and can lag by minutes. A forced promotion during a
  region outage permanently loses unreplicated data; a planned promotion (primary healthy) does not.

### Backups

- Retention default 7 days, up to 35 days.
- Backups stored on ZRS where the region has zones.
- Geo-redundant backup storage must be chosen at server creation.
- Point-in-time restore creates a new server; plan for DNS or connection string changes or use
  virtual endpoints on replicas.

### Service level

Microsoft states SLAs of 99.99% (zone-redundant HA), 99.95% (zonal HA) and 99.9% (no HA).
Check the current SLA page before quoting it to a customer.

## Sources

- https://learn.microsoft.com/azure/reliability/reliability-sql-database
- https://learn.microsoft.com/azure/azure-sql/database/automated-backups-overview
- https://learn.microsoft.com/azure/azure-sql/database/azure-sql-passwordless-migration
- https://learn.microsoft.com/azure/reliability/reliability-database-postgresql
