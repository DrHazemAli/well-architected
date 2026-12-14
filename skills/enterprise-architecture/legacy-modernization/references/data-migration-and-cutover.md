# Data migration, coexistence and cutover

Deep reference for the `legacy-modernization` skill. Data is usually the hardest part of
a legacy replacement: code can run side by side, but two systems writing the same facts
will diverge.

## Rule 1: one system of record per entity per phase

For each entity (customer, order, account, product) write down, for every phase:

| Entity | Phase | System of record | Writers | Readers | Sync mechanism | Direction |
|--------|-------|------------------|---------|---------|----------------|-----------|
| Order | 1 | Legacy | Legacy | Legacy, new (read model) | CDC | Legacy → new |
| Order | 2 | New | New | New, legacy reports (mimic) | Events | New → legacy |

Never have two writers for the same entity without an explicit conflict strategy.

## Extracting a domain from a shared database

The Azure Strangler Fig pattern describes a stepwise extraction:

1. The new service takes over the domain's requests but still uses the monolithic
   database.
2. An ETL job copies the domain's data to a new database, and change data capture keeps
   it in sync. Validate consistency before cutover.
3. The new database becomes the system of record. Legacy objects are removed only after
   validation.

Rollback is simple until legacy objects are removed. After that, restoring them and
replaying changes significantly increases effort and risk, so treat removal as a
deliberate final step for each domain.

## Sync mechanisms

| Mechanism | Use when | Watch out for |
|-----------|----------|---------------|
| Change data capture | Source database supports it; you cannot change legacy code | Schema changes, ordering, deletes, initial load plus catch-up |
| Domain events from the application | You can change the code | Dual-write problems; use an outbox |
| Database triggers publishing messages | Legacy code cannot change but triggers are acceptable | Performance and failure handling inside the source transaction |
| Batch extract and load | Daily freshness is acceptable | Long windows, partial failures |
| Replication tools for a lift-and-shift | Rehost or replatform of the database itself | Cutover lag, collation and version differences |

## Reconciliation

Plan it before migration, not after:

- **Counts** per entity and per partition (day, region).
- **Checksums or hashes** over key business fields.
- **Business totals** (sum of balances, open orders) that business owners recognize.
- **Sampling** of individual records end to end.
- **Exception handling:** who triages differences, how fast, and what blocks cutover.

Automate reconciliation and run it repeatedly during sync, not once at the end.

## Downtime choices (CAF wave planning)

| Approach | Use when | Cost |
|----------|----------|------|
| Migration with downtime | A planned outage is acceptable | Simpler, no continuous sync |
| Near-zero downtime | Outage not acceptable | Continuous replication, more tooling and testing |

Confirm the chosen transfer path can move the data inside the window. For very large
volumes over limited bandwidth, an offline transfer followed by an online sync of
changes is an option.

## Cutover

1. **Readiness:** reconciliation green for an agreed period, performance tested, runbook
   rehearsed, rollback rehearsed, support on standby.
2. **Freeze and drain:** stop writes to the old system of record or route them to the
   new one; drain queues.
3. **Final sync and reconcile.**
4. **Switch** the system of record and routing; use progressive exposure where possible
   (for example 5% → 50% → 100% of traffic, back to 0% on failure, as the CAF
   modernization page describes).
5. **Verify** business-level checks, not only technical health.
6. **Hypercare:** heightened monitoring and expert availability; some organizations run
   war-room monitoring for 24 to 48 hours (CAF).
7. **Fallback period:** keep the old system available for an agreed time; then
   decommission.

## Rollback

From the CAF migration roadmap and modernization pages:

- Define rollback criteria (for example a critical business process fails) and who
  decides, per cutover.
- Assess feasibility: some migrations cannot return to the source without extra effort
  or data loss. Decide whether rollback is required and which limitations the business
  accepts.
- Document each undo step, its owner, duration and verification checks.
- Automate where possible: redeploy known-good states with IaC; blue-green or canary
  switches; test rollback in staging.
- Schedule changes for low-traffic periods when key people are available.

## Reverse sync

If rollback after go-live must preserve new transactions, the new system must sync
changes back to the old one during the fallback period (a service-consuming mimic).
Decide this before cutover; adding reverse sync in an incident is rarely successful.

## Data quality during migration

Legacy data often violates rules the new system enforces. Decide per rule:

- Fix at source before migration.
- Transform during migration with documented mappings.
- Quarantine records for manual handling.
- Relax the rule in the new system temporarily (with a removal date).

Record every mapping decision so auditors and support can explain a migrated record.
