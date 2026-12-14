# Stamp-level blue/green

The mission-critical guidance deploys infrastructure and application together as a new stamp,
tests it, shifts traffic gradually through the global load balancer, and then decommissions the
old stamp. Each regional stamp is ephemeral, with a lifecycle tied to a single release. On the next
release the roles reverse.

## Sequence

| Step | Action | Gate to continue | Abort action |
|------|--------|------------------|--------------|
| 1 | Deploy green stamp(s) from IaC: infrastructure, configuration, application | Deployment succeeded; no drift | Destroy green |
| 2 | Run smoke tests against green directly (not through the public entry) | All smoke tests pass | Destroy green |
| 3 | Run end-to-end and, where the pipeline includes them, load tests against green | Results within thresholds | Destroy green |
| 4 | Add green to the global router at a low weight (Microsoft's example: 10 percent) | Health model for green Healthy; error rate and latency match blue; real requests arriving | Set green weight to 0 or disable it |
| 5 | Increase weight in steps, with a short ramp-up period at each | Same as step 4 at each step, over the bake time | Shift back to blue |
| 6 | All traffic on green; disable blue in the router | Health stable over the watch window | Re-enable blue, shift back |
| 7 | Drain blue: let queues empty, stop consumers, detach associations | Queues empty; no new requests on blue | Keep blue running |
| 8 | Decommission blue (disable before delete) | Watch window passed; nothing references blue | n/a |

With several regions, run the sequence for one stamp or one region at a time, with bake time
between waves that grows with each wave.

## Driving the shift on Azure Front Door

Front Door evaluates origins in order: health, then priority (lower is preferred; values 1–5),
then latency sensitivity, then weight (1–1000, default 50) among the remaining origins. For a
weighted shift, keep blue and green at the same priority and change weights.

Latency sensitivity matters more than it looks. Its default is 0 ms, which sends requests to the
fastest origin and applies weights only when origins have the same latency. Set the origin group's
additional latency (`az afd origin-group update --additional-latency-in-milliseconds`, or
`additionalLatencyInMilliseconds` in IaC) high enough that blue and green in the same region fall
inside the window, or the weights will have little effect.

```bash
# Values are examples. The pipeline should compute them and check health between steps.
RG=rg-global; PROFILE=afd-contoso; OG=og-api

# Step 4: add green at low weight, same priority as blue.
az afd origin create --resource-group $RG --profile-name $PROFILE --origin-group-name $OG \
  --origin-name stamp-weu-green --host-name green-weu.example.internal \
  --origin-host-header green-weu.example.internal \
  --priority 1 --weight 100 --enabled-state Enabled
az afd origin update --resource-group $RG --profile-name $PROFILE --origin-group-name $OG \
  --origin-name stamp-weu-blue --weight 900

# Step 5: ramp (repeat with new values after each health gate passes).
az afd origin update --resource-group $RG --profile-name $PROFILE --origin-group-name $OG \
  --origin-name stamp-weu-green --weight 500
az afd origin update --resource-group $RG --profile-name $PROFILE --origin-group-name $OG \
  --origin-name stamp-weu-blue --weight 500

# Step 6: take blue out of rotation without deleting it.
az afd origin update --resource-group $RG --profile-name $PROFILE --origin-group-name $OG \
  --origin-name stamp-weu-blue --enabled-state Disabled
```

Notes:

- Weight is relative among healthy origins of the same priority inside the latency window; 100
  vs 900 is roughly 10 percent.
- At low request rates the actual split can differ noticeably from the weights. Confirm with
  request counts per origin in Front Door logs before trusting a canary result.
- Weight changes take effect after the configuration propagates; wait and observe before the next
  step rather than chaining commands.
- Do not use session affinity; it keeps users on blue and distorts the split.
- In production, prefer declaring origins and weights in IaC parameters per step and letting the
  pipeline apply them, so the router state is always in source control.

## Non-Front Door routers

The same sequence works with any router that supports weights and health probes (Traffic Manager
weighted profiles, a service mesh, an ingress controller). DNS-based routers react only as fast as
clients honour TTLs, so ramps take longer and rollback is slower; account for that in bake time.

## What blue/green does not cover

- **Shared regional and global resources.** Databases, global caches and Front Door itself are
  not swapped per release. Change them through their own pipeline, compatibly with both stamps.
- **Messages in flight.** Messages produced by green must be readable by blue consumers until blue
  is drained, and the reverse.
- **Capacity.** Blue and green coexist, so the subscription needs quota and the region needs
  capacity for both.
