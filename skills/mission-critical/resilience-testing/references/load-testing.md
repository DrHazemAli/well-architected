# Load testing for mission-critical workloads

## What to test

| Test | Question | Shape |
|------|----------|-------|
| Load | Does it meet SLOs at expected peak? | Ramp to peak per flow, hold |
| Failover load | Does it meet SLOs when one stamp or region is gone? | Peak traffic concentrated on the remaining stamps |
| Stress | Where does it break, and does it recover? | Ramp beyond limits, then drop back |
| Soak | Does it degrade over hours? | Moderate load for a long period |
| Spike | Does autoscale keep up? | Sudden step increase; measure the scaling gap |
| Load plus faults | Does it survive failures under demand? | Load test with chaos experiment in the middle |

Size the failover case from the stamp design: with N stamps sharing load, each must handle its own
share plus the share of a failed stamp (see `mission-critical-architecture`).

## Building the profile

- One scenario per critical flow, weighted by real traffic mix.
- Realistic data: cardinality, payload sizes and cache hit ratios like production. Keep test data
  separable from real user data and use test accounts with reduced privileges.
- Think time and pacing that match user behaviour.
- Client-side metrics (latency percentiles, errors, throughput) plus server-side metrics from the
  resources under test.
- Fail criteria derived from the SLOs, and auto-stop for runaway errors.

## Azure Load Testing

- Test types: URL-based quick tests, Apache JMeter scripts, Locust scripts.
- Fail criteria on client metrics and on Azure resource metrics; auto-stop on error percentage
  over a time window (also stops cost on misconfigured tests).
- Server-side metrics from Azure Monitor, including Application Insights and Container insights.
- Run from Azure Pipelines, GitHub Actions, or the Azure CLI for other CI tools.
- Private endpoints: deploy the test engines into a virtual network (`subnetId`).
- Run history and comparison across runs to spot regressions.
- Load from more than one region with `regionalLoadTestConfig`.

Client metrics available in fail criteria include `response_time_ms` (avg, min, max, percentiles
such as p90, p95, p99), `latency`, `error` (percentage), `requests_per_sec` and `requests`. A
criterion can target a single named request. See
[../assets/load-test-config.yaml](../assets/load-test-config.yaml).

Note: Microsoft's YAML reference shows failure criteria both as a flat list and in a
`clientMetrics`/`serverMetrics` form, and uses different metric name casing in its samples. Validate
your file with a dry run in a test resource before relying on it in a pipeline.

## Reading results

- Compare each run with a baseline from the same environment and build.
- Look at percentiles, not averages; look at error types, not only error counts.
- Check the load engines are not saturated before blaming the application.
- Correlate with the health model: did the expected components change state, and did they
  recover after load dropped?
- For load plus faults, measure time from fault to detection, to mitigation, and to recovery to
  normal thresholds, against the recovery target.
- Record the run ID in the backlog item each finding creates.
