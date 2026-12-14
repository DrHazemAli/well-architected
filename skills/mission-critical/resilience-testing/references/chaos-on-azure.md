# Fault injection on Azure

## Experiment design (tool-neutral)

1. **Hypothesis:** what the system does when the fault occurs, in measurable terms.
2. **Steady state:** the health model states and user-facing metrics that define "normal".
3. **Fault and scope:** which fault, on which resources, for how long. Smallest scope that can
   disprove the hypothesis.
4. **Load:** run under a realistic load test so the fault meets real demand.
5. **Stop condition:** the metric value or state at which you abort, and who aborts.
6. **Mitigation in place:** never run an experiment whose failure you cannot recover from quickly.
7. **Observe:** time to detect, time to mitigate, time to recover, data loss, health model
   transitions, alerts fired.
8. **Act:** backlog items; update FMA, health model, runbooks.

Microsoft's testing guidance adds: target components you can recover quickly; stop an experiment
that goes beyond its scope or produces unexpected results; treat the error budget as what you can
spend on fault injection.

## Azure Chaos Studio

Two models exist; check which one you are using and record the decision.

| | Workspaces and Scenarios | Experiments (classic) |
|-|--------------------------|----------------------|
| Status | Current model, **public preview**; Microsoft states the preview is not meant for production use and is not covered by SLAs | Generally available, legacy; only critical fixes are backported |
| Shape | A Workspace connects to a scope (subscription, resource group or service group), discovers resources, and runs preconfigured Scenarios such as Compute Zone Down or DNS Outage; a Scenario report follows each run | You define steps (sequential), each with branches (parallel), each with actions (fault or delay) |
| Use when | A Scenario covers the failure you want and preview terms are acceptable | You need GA status, or faults the Scenario catalog does not cover |

Fault types in Experiments (classic):

- **Service-direct:** run through the resource's management API, no agent (for example shut down
  a VM, trigger a SQL Database failover, flush a Redis cache).
- **Agent-based:** run inside a VM or VM scale set (CPU pressure, memory pressure, process kill).

Use cases Microsoft lists: reproducing incidents, game days before major events, business
continuity testing of failover and recovery objectives, continuous validation as CI/CD gates, and
evidence for operational resilience frameworks such as DORA.

Permissions: the Workspace identity and its permissions control which resources its actions can
affect. Scope it to the test environment.

## Mapping failure modes to experiments

| Failure mode (from FMA) | Experiment idea | Expected result |
|-------------------------|-----------------|-----------------|
| Zone outage | Zone-down scenario or shut down all nodes in one zone during load | Flows stay Healthy or Degraded; no Unhealthy; recovery without intervention |
| Stamp loss | Make one stamp's readiness endpoint fail or stop its compute | Global router removes the stamp within the probe window; other stamps absorb load |
| Region data failover | Trigger database failover in the test environment | Writes resume within RTO; measured data loss within RPO |
| Dependency slow | Inject latency on a dependency (network fault or test double) | Timeouts and circuit breakers prevent thread exhaustion; fallback used |
| Cache loss | Flush cache during load | Latency rises, database absorbs load without throttling beyond threshold |
| Secret or certificate problem | Use an expired certificate in a test stamp | Health model detects it; alert names the cause |
| DNS failure | DNS outage scenario where available | Clients and services handle resolution failures per design |
| Bad deployment | Deploy a known-bad build to a test green stamp | Health gate halts the ramp; rollback succeeds |

## Running in the pipeline

- Keep pipeline experiments short and deterministic: one fault, fixed duration, clear pass rule.
- Run them against the ephemeral environment created for the release, under a short load test.
- Fail the stage if the hypothesis is disproved or the health model does not return to Healthy.

## Production experiments

Only after non-production has stopped yielding new findings, with stakeholders informed, blast
radius limited (one stamp, small traffic share), the error budget available, and an immediate
abort path. Planned maintenance windows can be used to test unaffected components with less risk.
