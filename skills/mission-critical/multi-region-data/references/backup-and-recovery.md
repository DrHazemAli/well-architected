# RPO, RTO, backup and recovery

## Set targets by tier

Microsoft's disaster recovery design guide groups workloads into tiers (see
`mission-critical-architecture` for the full table). The mission-critical tier (above 99.99%)
targets RTO in seconds and RPO near zero, which implies active-active with multi-region data. Lower
tiers accept minutes or hours and allow warm standby or backup and restore.

Targets are per data store, not per workload. Write them down:

| Store | Entity class | Target RPO | Target RTO | Mechanism | Measured RPO | Measured RTO | Last drill |
|-------|-------------|-----------|-----------|-----------|--------------|--------------|-----------|
| | | | | | | | |

## What each mechanism protects against

| Threat | Replication | Point-in-time restore | Separate backup copy |
|--------|-------------|----------------------|----------------------|
| Zone failure | Yes (zone-redundant) | Not needed | Not needed |
| Region failure | Yes (geo-replication / multi-region) | Slow alternative | Slow alternative |
| Accidental delete or bad write | No, it replicates | Yes | Yes |
| Corruption by a bad release | No | Yes, to before the release | Yes |
| Malicious deletion of the account | No | Depends on service | Yes, if isolated |

## Cosmos DB backups

- Continuous backup provides point-in-time restore within the retention window of the chosen
  tier: 7, 30 or 35 days (the mission-critical data platform page mentions up to 30 days; the
  product page lists all three tiers). Microsoft prefers continuous over periodic backup for
  mission-critical workloads.
- Restoring an account creates a new account; deleted databases and containers can also be
  restored into an existing account.
- A restore does not bring back firewall, virtual network, private endpoint, data-plane RBAC
  settings, stored procedures, triggers, UDFs or role assignments, or all source regions. Your
  runbook must reapply them (from IaC).
- Restored accounts are created in the source account's region.

## Restore runbook outline

1. Declare the incident and the restore decision (who approves data loss).
2. Pick the restore point (before the corruption, from logs or release timeline).
3. Restore into a new account or database; do not overwrite the original.
4. Reapply configuration from IaC (network, identities, RBAC, procedures, regions).
5. Validate data (row/document counts, checksums, business checks).
6. Switch the application (configuration change through the pipeline), or copy repaired data back.
7. Reconcile writes made after the restore point (replay from the queue or event log if you have
   one).
8. Record measured RPO and RTO.

## Failback

Failback is often harder than failover. Plan it explicitly:

- Wait until the original region is fully healthy and caught up.
- Move the write region (or primary) back with a planned, no-data-loss operation where the service
  supports it, during low traffic.
- Reconcile unreplicated writes (Cosmos DB conflict feed; application logs; queue replay).
- Do not combine failback with a release.

## Drills

- Restore drills on a schedule in an environment separate from production; more frequent data
  change needs more frequent restore testing.
- Failover drills under load in a dedicated environment; measure RPO and RTO.
- If a drill misses a target, change the design or the target, and record the decision.
See `resilience-testing` and `mission-critical-operations`.
