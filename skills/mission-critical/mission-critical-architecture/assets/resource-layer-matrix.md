# Resource layer matrix

One row per resource (or resource type). Classify by the six characteristics from Microsoft's
mission-critical architecture pattern, then assign a layer. Review any row where the answers
disagree with the layer (for example, a "stamp" resource that holds long-lived state).

| Resource | Lifetime (system / region / release) | State held | Reach (global / regional / stamp-local) | Depends on | Scale limit and tested throughput | Impact if it fails (systemic / regional / one stamp) | Layer | Subscription | Locked? | Critical tag |
|----------|--------------------------------------|------------|------------------------------------------|------------|-----------------------------------|------------------------------------------------------|-------|--------------|---------|--------------|
| Global entry point (e.g. Azure Front Door) | system | config only | global | DNS, certificates | | systemic | Global | global-sub | yes | yes |
| Global data store (e.g. Cosmos DB, multi-region) | system | business data | global, replicated to each region | identity | | systemic | Global | global-sub | yes | yes |
| Container registry (geo-replicated) | system | images | global | | | systemic for deployments | Global | global-sub | yes | yes |
| Global log workspace | system | telemetry | global | | | loss of visibility | Global | global-sub | yes | yes |
| Global Key Vault | system | global secrets/certs | global | | | systemic | Global | global-sub | yes | yes |
| Regional monitoring | region | telemetry | regional | global | | regional visibility | Regional | region-sub | no | yes |
| Compute cluster | release | none | stamp-local | stamp vault, registry, data store | | one stamp | Stamp | stamp-sub | no | yes |
| Stamp Key Vault | release | stamp secrets | stamp-local | | | one stamp | Stamp | stamp-sub | no | yes |
| Stamp messaging | release | in-flight messages | stamp-local | | | one stamp (drain before delete) | Stamp | stamp-sub | no | yes |
| | | | | | | | | | | |

## Rules to check after filling it in

- [ ] No global resource depends on a resource in a single region.
- [ ] No regional resource depends on a stamp resource.
- [ ] No stamp resource depends on another stamp.
- [ ] Every stamp resource can be recreated from code; anything holding state that must survive a
      stamp has been moved to the regional or global layer, or is drained before deletion.
- [ ] Locks are on long-lived global resources only.
- [ ] Throughput for each stamp resource is a tested number; the stamp's limit is the lowest one.
