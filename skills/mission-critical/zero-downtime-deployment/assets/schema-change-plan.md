# Schema / contract change plan: <change name>

| Field | Value |
|-------|-------|
| Store or contract | |
| Owner | |
| Readers and writers (services, jobs, reports, other teams) | |
| Regions / write regions involved | |

## Current and target state

| | Current | Target |
|-|---------|--------|
| Structure | | |
| Format / meaning | | |

## Phases

| Phase | Release | Change | Code behaviour | Rollback is safe? | Done when |
|-------|---------|--------|----------------|-------------------|-----------|
| Expand | N | Add new structure | Old code unaffected; new code writes both, reads new-then-old | Yes | All stamps on N |
| Backfill | between N and N+1 | Fill new structure for existing data; idempotent, throttled | n/a | Yes | Verification query shows 0 rows missing |
| Migrate | N+1 | Readers use new only; still write both | | Yes | All stamps on N+1, all consumers moved |
| Contract | N+2 | Stop writing old; then remove old structure | | **No** after removal | Watch window passed |

## Checks

- [ ] Every reader tolerates both old and new shapes during the overlap
- [ ] Backfill throttling tested against production-like load
- [ ] Message/event consumers ignore unknown fields
- [ ] Cache keys versioned if cached shape changes
- [ ] Restore point and restore procedure confirmed before contract
- [ ] Other teams consuming the data notified with dates
