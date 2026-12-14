# Azure Front Door design for stamps

## Structure

| Front Door object | Mission-critical use |
|-------------------|----------------------|
| Profile | One per environment, in the global layer (its own subscription or resource group) |
| Endpoint and custom domains | Public names of the application |
| Origin group | One per application or API surface; holds the probe and load-balancing settings |
| Origin | One per stamp (stamp ingress hostname) |
| Route | Maps domains and paths to origin groups; caching rules for static content |
| WAF policy | Attached through a security policy; Prevention mode |

## Routing evaluation

Front Door picks an origin in this order:

1. Origins that are enabled and healthy (probe returned 200 OK).
2. The best (lowest) priority among them (values 1–5).
3. Origins within the latency sensitivity range of the fastest one (default 0 ms).
4. Weights among the remaining origins (1–1000, default 50).

For active-active stamps across regions, Microsoft recommends spreading traffic evenly unless the
workload is extremely latency sensitive: set the additional latency high enough to cover latency
differences between regions, within what the application tolerates. Keep session affinity off;
with stateless stamps any request can go to any stamp.

## Health probes

| Setting | Values | Guidance |
|---------|--------|----------|
| Protocol | HTTP, HTTPS (native gRPC in preview) | HTTPS to match production traffic |
| Method | GET, HEAD (HEAD is the default for new profiles) | HEAD to lower probe cost |
| Path | Any | The stamp readiness endpoint, for example `/health/stamp` |
| Interval | Seconds between probes (Microsoft's probe page assumes 30 seconds in its volume estimate; the template reference lists 1–255) | Shorter is faster detection and more load |
| Sample size (n) / successful samples required (x) | Origin healthy if at least x of the last n probes succeeded | Lower x/n ratio tolerates noise; higher detects faster |

Behaviour to design for:

- Only 200 OK counts as healthy.
- If every origin in the group fails, Front Door routes round robin across all of them.
- Probe volume per origin is roughly two probes per minute per edge location at a 30-second
  interval (fewer at edge locations without user traffic).
- Probes cannot be disabled when more than one origin is enabled.
- Microsoft recommends a custom health endpoint per stamp that validates critical stamp
  dependencies, and logging probe results into the global Log Analytics workspace.

Detection time, roughly: the probe interval multiplied by the number of failed samples needed to
drop below the success threshold, plus configuration and log latency. Write the number down and
compare it with the RTO for a stamp failure.

## Bicep (origin group and one origin per stamp)

API version shown is a GA version listed in the template reference at the time of writing; check
for newer GA versions and avoid preview versions in production.

```bicep
param profileName string
param stamps array // [{ name: 'stamp-weu-01', hostName: 'weu01.ingress.example.com', weight: 50, enabled: true }]

resource profile 'Microsoft.Cdn/profiles@2025-06-01' existing = {
  name: profileName
}

resource apiGroup 'Microsoft.Cdn/profiles/originGroups@2025-06-01' = {
  parent: profile
  name: 'og-api'
  properties: {
    healthProbeSettings: {
      probePath: '/health/stamp'
      probeProtocol: 'Https'
      probeRequestType: 'HEAD'
      probeIntervalInSeconds: 30
    }
    loadBalancingSettings: {
      sampleSize: 4
      successfulSamplesRequired: 3
      additionalLatencyInMilliseconds: 1000 // spread across regions; tune to tolerance
    }
    sessionAffinityState: 'Disabled'
  }
}

resource stampOrigins 'Microsoft.Cdn/profiles/originGroups/origins@2025-06-01' = [for s in stamps: {
  parent: apiGroup
  name: s.name
  properties: {
    hostName: s.hostName
    originHostHeader: s.hostName
    httpsPort: 443
    priority: 1
    weight: s.weight
    enabledState: s.enabled ? 'Enabled' : 'Disabled'
    enforceCertificateNameCheck: true
  }
}]
```

Values for sample size, required successes and additional latency are illustrative. Validate the
template with `az deployment group what-if` before applying. Private Link origins add a
`sharedPrivateLinkResource` block (Premium tier) and need the private endpoint connection approved
on the origin side.

## CLI for operations and pipelines

```bash
# Take one stamp out of rotation (for example before decommissioning or during an incident).
az afd origin update -g rg-global --profile-name afd-contoso \
  --origin-group-name og-api --origin-name stamp-weu-01 --enabled-state Disabled

# Change weight during a release ramp.
az afd origin update -g rg-global --profile-name afd-contoso \
  --origin-group-name og-api --origin-name stamp-weu-02 --weight 200

# Tune the probe on the origin group.
az afd origin-group update -g rg-global --profile-name afd-contoso --origin-group-name og-api \
  --probe-path /health/stamp --probe-protocol Https --probe-request-type HEAD \
  --probe-interval-in-seconds 30 --sample-size 4 --successful-samples-required 3 \
  --additional-latency-in-milliseconds 1000
```

Keep IaC as the source of truth: if an incident required a CLI change, reconcile the template
afterwards.

## Caching and TLS

- Use the Front Door cache for static content; separate static and dynamic content.
- Microsoft's mission-critical networking guidance recommends Front Door managed certificates and
  TLS offload in as few places as possible. If you add a redundant routing path, use your own
  certificates instead (see `redundant-routing.md`).

## Observability

- Access logs, WAF logs and health probe logs to the global Log Analytics workspace.
- Alert on origin health changes and on unexpected shifts in the share of requests per origin.
- Correlate with the health model: a stamp the model calls Unhealthy should be receiving no
  traffic within the detection time.
