# Traffic Manager, DNS and redundant routing

## Traffic Manager as the router

Use Traffic Manager when traffic is not HTTP(S) or you need DNS-level steering. It returns a DNS
answer; clients then connect directly to the endpoint. Consequences:

- Any protocol works, but there is no WAF, caching or TLS termination at the router.
- Removing an unhealthy endpoint takes effect only as DNS caches expire; Microsoft recommends a
  suitably low TTL.
- Existing connections are not moved; only new DNS lookups see the change.

Endpoint monitoring settings (from the Traffic Manager monitoring documentation):

| Setting | Values |
|---------|--------|
| Protocol | HTTP, HTTPS, TCP |
| Probing interval | 30 seconds (normal) or 10 seconds (fast) |
| Tolerated number of failures | 0–9 (default 3) |
| Probe timeout | 5–10 seconds at a 30-second interval; 5–9 seconds at a 10-second interval |
| Expected status code ranges | Configurable ranges (HTTP/HTTPS) |
| Always serve | Endpoint receives traffic regardless of health checks (monitoring effectively off for it) |

The stamp health endpoint guidance is the same as for Front Door: probe an endpoint that validates
the stamp's critical dependencies. Allow probe traffic using the `AzureTrafficManager` service tag.

## Should you add a redundant routing path?

Microsoft's guidance says most workloads do not need it, and that a poorly implemented redundant
path can reduce reliability. Consider it only when:

- The composite SLO calculation shows the global router's SLA is the limiting term, and
- The business impact of a router outage justifies the cost, and
- The team can operate two edge configurations (WAF, routing, certificates) and test the switch.

## Design (Front Door plus alternative path)

```
            Azure DNS (alias / CNAME)
                    |
      Traffic Manager (outer, weighted, always serve, monitoring off)
            /                          \
   Azure Front Door (normal path)   Traffic Manager (inner, performance)
            |                            /              \
      stamp origins            App Gateway + WAF    App Gateway + WAF
                                  (region A)           (region B)
                                       |                    |
                                  stamp origins        stamp origins
```

Key points from Microsoft's design:

- Outer profile: weighted routing, both endpoints set to always serve; normally all traffic to
  Front Door. Turn off Traffic Manager's own endpoint monitoring and use external monitoring from
  the same geographies as your clients.
- Failover: disable the Front Door endpoint in the outer profile. Mission-critical solutions should
  automate this where possible; keep scripts independent of the portal.
- Inner profile: performance routing to regional Application Gateways with endpoint monitoring.
- Origins must accept traffic from both paths at all times; lockdown rules must cover both.
- The alternative path has no Front Door cache: scale origins for cache-miss load or use the
  separate CDN-fallback design.
- Use your own TLS certificates; managed certificate validation assumes the domain points directly
  at Front Door, and different services' managed certificates differ.
- DNS chains get longer (several CNAMEs); use a resilient DNS service and alias records at the apex.
- Failover is temporary: return to Front Door as soon as practicable.

Failover command (from Microsoft's guidance):

```bash
az network traffic-manager endpoint update \
  --resource-group rg-global --profile-name tm-outer --name afd-endpoint \
  --type externalEndpoints --endpoint-status Disabled
```

## Testing the redundant path

- Verify traffic reroutes correctly when the primary path is disabled.
- Verify both paths handle full production traffic with little warning (autoscale, or pre-scaled
  Application Gateways).
- Verify both paths are secured in degraded mode (WAF, lockdown, DDoS).
- Optionally send a small weighted share of production traffic down the alternative path
  continuously so it is never cold.
- Test on a regular schedule; Microsoft does not prescribe a frequency.
