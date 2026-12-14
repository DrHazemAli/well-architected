# Schema, data and contract changes during rolling releases

During blue/green or canary rollout, old and new code run at the same time against the same data.
A change is safe only if both versions work with every intermediate state of the data. The tool
for this is parallel change, also called expand and contract.

## Expand, migrate, contract

| Phase | What changes | Both versions must... | Release |
|-------|-------------|----------------------|---------|
| Expand | Add the new column, table, field, index, endpoint or message version next to the old one | Keep working; old code ignores the new structure | Release N |
| Migrate | New code writes both (or writes new and reads both); backfill existing data; move consumers | Read every format that might exist | Release N (+1...) |
| Contract | Remove the old structure once nothing reads or writes it | n/a: old code is gone everywhere | Release N+2 or later |

Never ship expand and contract in the same release. Skipping the contract phase leaves the system
worse off than before, with two versions to maintain indefinitely.

## Worked example: rename a column

Goal: rename `customer.phone` to `customer.phone_e164` (also normalising the format).

1. **Release N (expand):** add nullable `phone_e164`. Application writes both columns, reads
   `phone_e164` if present, else `phone`. Deploy stamp by stamp.
2. **Backfill:** a batch job fills `phone_e164` for existing rows, idempotent and throttled so it
   does not consume the capacity the live workload needs.
3. **Release N+1:** application reads only `phone_e164`, still writes both (blue may still read
   `phone` during the ramp).
4. **Release N+2 (contract):** stop writing `phone`. After all stamps run N+2 and the watch window
   has passed, drop `phone` in a separate, reviewed migration.

## Rules by store type

- **Relational:** additive DDL only during rollouts (new nullable columns, new tables, new
  indexes built online where the engine supports it). Destructive DDL only in a contract release.
  Keep migrations idempotent and versioned in source control.
- **Document stores (for example Azure Cosmos DB):** there is no schema to migrate, so the
  application is the schema. Add a version field to documents, make readers tolerant of missing
  and unknown fields, and upgrade documents lazily on write or with a backfill job.
- **Messages and events:** add fields; never remove or repurpose them while any consumer or
  producer of the old version runs. Consumers ignore unknown fields. Version message types when
  the meaning changes.
- **APIs:** add endpoints or optional fields rather than changing existing ones; consumers should
  tolerate unknown fields. Remove old fields only after consumers have moved (see `api-design`).
- **Caches:** include a version in cache keys when the cached shape changes, so old and new code
  do not read each other's entries.

## Rollback implications

- After expand, rolling back the application is safe because the old structure still exists.
- After contract, rolling back the application is not safe. Make the contract release small and
  separate, and only after the watch window of the previous release.
- Data rewrites cannot be undone by redeploying code. The incident management guidance recommends
  additive schema changes rather than replacing records, so rollback stays possible. Keep a tested
  restore path (point-in-time restore where the service supports it) as the last resort, knowing it
  loses later writes.

## Multi-region note

With multi-region writes, two regions can hold different document versions at the same time, and
conflict resolution may pick either. Readers must handle both versions until the contract phase.
See `multi-region-data`.
