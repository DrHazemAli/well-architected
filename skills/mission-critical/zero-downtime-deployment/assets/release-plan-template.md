# Release plan: <release id>

| Field | Value |
|-------|-------|
| Release branch / artifact version | `release/<x>` / `<version>` |
| Release owner | |
| On-call during rollout | |
| Change record | |
| Planned start (UTC) | |

## 1. What changes

| Layer | Change | Compatible with previous release? | Notes |
|-------|--------|-----------------------------------|-------|
| Global (router, global data) | | Yes / No | Separate pipeline if changed |
| Regional (shared data, regional services) | | | |
| Stamp (compute, app, config) | | | New stamps per release |
| Data / schema | | Expand / Migrate / Contract | Link schema change plan |
| Feature flags | | | Default state at deploy |

## 2. Pre-flight

- [ ] Quota and regional capacity confirmed for blue and green side by side
- [ ] All pipeline stages green in staging (smoke, functional, load + fault injection)
- [ ] Health model shows all current stamps Healthy
- [ ] No open major incident; no conflicting change in the change calendar
- [ ] Rollback rehearsed for this type of change

## 3. Waves

| Wave | Stamps / regions | Start weight | Ramp steps | Bake time | Health gate | Started | Completed |
|------|------------------|-------------|------------|-----------|-------------|---------|-----------|
| 1 | | 10% | 10 → 25 → 50 → 100 | | Flow state Healthy + usage present | | |
| 2 | | | | longer than wave 1 | | | |
| 3 | | | | longer than wave 2 | | | |

## 4. Halt and rollback

| Trigger | Action | Who decides |
|---------|--------|-------------|
| Any health alert on a flow touched by green | Halt ramp; shift weight back to blue | On-call (no approval needed) |
| Error rate or latency on green worse than blue beyond threshold | Halt ramp; investigate | On-call |
| Problem in a flagged feature | Turn the flag off | On-call |
| Blue already decommissioned | Redeploy last known working configuration, or roll forward | Release owner + incident manager |

## 5. Decommission

- [ ] All traffic on green for the full watch window
- [ ] Blue disabled in the router, queues drained, associations detached
- [ ] Blue deleted; references cleaned (DNS, origins, alerts, dashboards, role assignments)

## 6. Record

| Time (UTC) | Event | By |
|------------|-------|----|
| | | |
