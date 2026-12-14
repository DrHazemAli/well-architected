# Health endpoints for stamps

## Two endpoints, two purposes

| Endpoint | Checks | Consumer | On failure |
|----------|--------|----------|-----------|
| Liveness (for example `/health/live`) | Process can respond. No dependency calls | Orchestrator (Kubernetes, Container Apps) | Restart the instance |
| Readiness / stamp health (for example `/health/stamp`) | Required dependencies of the stamp: data store replica, messaging, secrets, critical downstream APIs inside the stamp | Global load balancer probes, orchestrator readiness | Stop sending traffic to the instance or the whole stamp |

Microsoft's mission-critical networking guidance recommends a custom health endpoint per stamp
that checks critical downstream dependencies, including data platform replicas, so that an
unhealthy dependency removes the whole stamp from circulation.

## Rules

- Return 200 when the instance can serve; 503 when a required check fails. Azure Front Door treats
  only 200 as healthy; Traffic Manager accepts 200 by default and can be configured with expected
  status code ranges.
- Bound every dependency check with a timeout shorter than the probe timeout.
- Exclude optional dependencies from the readiness decision; report them as Degraded (still 200)
  so they show in the model without draining traffic.
- Allow for start-up: do not report failure while the instance is still initialising (use a start-up
  probe where the platform has one).
- Keep checks read-only. If a synthetic transaction must write, use isolated test data and clean up.
- Protect the endpoint: restrict network access to the probe sources and require authentication
  where the probe supports it. A hard-to-guess path is not access control. Return minimal detail.
- Consider caching the deep-check result for a few seconds; the cache TTL adds to detection delay.
- Use HEAD-friendly endpoints for Front Door probes (HEAD is the default for new profiles and
  cheaper).

## ASP.NET Core example

```csharp
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.Extensions.Diagnostics.HealthChecks;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddHealthChecks()
    // Liveness: no dependencies.
    .AddCheck("self", () => HealthCheckResult.Healthy(), tags: new[] { "live" })
    // Readiness: required dependencies of this stamp.
    .AddCheck<DataStoreHealthCheck>("datastore", tags: new[] { "ready" })
    .AddCheck<MessagingHealthCheck>("messaging", tags: new[] { "ready" })
    // Optional dependency: failure reports Degraded, which still maps to HTTP 200 by default.
    .AddCheck<RecommendationsHealthCheck>("recommendations",
        failureStatus: HealthStatus.Degraded, tags: new[] { "ready" });

var app = builder.Build();

app.MapHealthChecks("/health/live", new HealthCheckOptions
{
    Predicate = check => check.Tags.Contains("live")
});

// Default mapping: Healthy -> 200, Degraded -> 200, Unhealthy -> 503.
app.MapHealthChecks("/health/stamp", new HealthCheckOptions
{
    Predicate = check => check.Tags.Contains("ready")
});

app.Run();

public sealed class DataStoreHealthCheck : IHealthCheck
{
    private readonly IDataStoreProbe _probe; // your thin wrapper, e.g. a point read of a known item

    public DataStoreHealthCheck(IDataStoreProbe probe) => _probe = probe;

    public async Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context, CancellationToken cancellationToken = default)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        cts.CancelAfter(TimeSpan.FromSeconds(2)); // shorter than the probe timeout
        try
        {
            await _probe.PingAsync(cts.Token);
            return HealthCheckResult.Healthy();
        }
        catch (Exception ex)
        {
            return new HealthCheckResult(context.Registration.FailureStatus,
                "Data store unreachable from this stamp", ex);
        }
    }
}
```

Add `.RequireAuthorization()` or `.RequireHost(...)` to the mapping when the probe can satisfy
it; the ASP.NET Core docs warn that `RequireHost` depends on a spoofable Host header, so combine it
with network restrictions.

## What a deep stamp check should cover

| Dependency | Check | Required? |
|------------|-------|-----------|
| Regional replica of the global data store | Point read of a known item via the stamp's preferred region | Yes |
| Stamp messaging (queue or event stream) | Metadata read or lightweight send to a health entity | Yes, if the write path depends on it |
| Stamp secrets store | Secret metadata read (cached) | Usually no at runtime if secrets are loaded at start-up |
| Cache | Ping | No if there is a working fallback; report Degraded |
| Downstream service in the same stamp | Its own readiness endpoint | Yes if on the critical path |
| Anything in another stamp or region | Never | Never |

## Probe behaviour to remember

- Azure Front Door: each edge location probes each origin, so probe volume is high; set the probe
  interval explicitly rather than relying on a default (Microsoft's pages quote different
  defaults in different places); with sample size *n* and required successes *x*, an origin is
  healthy if at least *x* of the last *n* probes succeeded; if every origin fails, Front Door
  round-robins across all of them.
- Traffic Manager: HTTP/HTTPS/TCP; 30-second or 10-second probing; tolerated failures 0–9
  (default 3); probe timeout 5–10 seconds; DNS TTL adds to client failover time.

Details and configuration are in `global-traffic-routing`.
