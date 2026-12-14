# Backup, HA and DR per data service

Use this to build the BCDR table the workflow asks for. The "typical" figures are what Microsoft
documents; your measured figures from drills are what go into the table. All values are
summaries of the pages listed in the main `SKILL.md` Sources section; recheck them there.

## Failure modes and mechanisms

| Service | Zone failure | Region failure | Logical corruption or bad deploy |
|---------|-------------|----------------|----------------------------------|
| Azure SQL Database | Zone redundancy (supported tiers): automatic, typically < 30 s, no data loss | Failover group or active geo-replication (async; planned failover up to about 60 s; forced failover can lose recent writes); or geo-restore | Point-in-time restore (1–35 days); long-term retention up to 10 years |
| Azure Database for PostgreSQL | Zone-redundant HA: synchronous standby, failover typically 60–120 s, no data loss | Cross-region read replica, promoted manually (about 1–3 min; forced promotion loses unreplicated data); or geo-restore if geo-redundant backup was chosen at creation | Point-in-time restore to a new server (up to 35 days) |
| Azure Cosmos DB | Zone redundancy per region | Additional regions; per-partition automatic failover or forced failover; multi-region writes. RPO under 15 min for session and weaker, 0 for strong | Continuous backup point-in-time restore (7 or 30 days) to a new account |
| Azure Storage | ZRS or GZRS | GRS/GZRS with account failover (async; RPO not zero) | Not covered by redundancy: use soft delete, versioning or point-in-time restore features |
| Azure Managed Redis | Nodes spread across zones by default | Active geo-replication (in-memory tiers except B0/B1) | Rebuild from the system of record |

## BCDR table template

| Store | Failure mode | Mechanism | Target RTO | Target RPO | Measured RTO | Measured RPO | Runbook | Last drill |
|-------|-------------|-----------|-----------|-----------|--------------|--------------|---------|-----------|
| `sql-orders` | Zone outage | Zone redundancy | | | | | | |
| `sql-orders` | Region outage | Failover group, customer-managed | | | | | | |
| `sql-orders` | Bad migration | PITR to new database, swap connection | | | | | | |
| `cosmos-catalog` | Region outage | Forced failover to secondary | | | | | | |

## Questions to settle before go-live

1. Who decides to fail over a region, and what signal do they use? (Customer-managed failover
   means a person or automation must act.)
2. After a forced failover, how are writes that did not replicate detected and reconciled?
3. Does the application use endpoints that survive failover (failover group listeners, PostgreSQL
   virtual endpoints, Cosmos DB account endpoint with preferred regions)?
4. Does a point-in-time restore create a new resource, and how does the app switch to it?
5. Are backups protected from deletion by the same people who can delete the database?
6. When was a restore last tested end to end, and how long did it take?

Related: `multi-region-data` for active-active data design, `reliability-engineering` for
running drills, `azure-well-architected` (RE:09 disaster recovery).
