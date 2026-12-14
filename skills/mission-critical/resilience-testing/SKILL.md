---
name: resilience-testing
description: >-
  Plans and runs resilience validation for mission-critical workloads: failure mode analysis,
  hypothesis-driven fault injection and chaos experiments, load and stress testing combined with
  faults, failover and failback drills, game days and tabletop exercises, resilience tests in the
  pipeline, and interpreting results into backlog items, with Azure Chaos Studio and Azure Load
  Testing examples. Use when the user asks for an FMA, chaos engineering, a game day, load test
  plan, failover test, or how to prove a design actually survives failures.
license: MIT
metadata:
  category: mission-critical
  version: "1.0.0"
  tags: "mission-critical, resilience testing, chaos engineering, failure mode analysis, load testing, game day, azure chaos studio, azure load testing"
---

# Resilience Testing

A mission-critical design is a hypothesis until failures have been injected and the workload has
been seen to survive them under realistic load. Microsoft's reliability guidance starts from the
premise that failures happen no matter how many layers of resiliency you apply. This skill turns
that premise into evidence: a failure mode analysis (FMA) that lists what can break, experiments
that test the most important failure modes with a clear hypothesis, load tests that run at the same
time, and results that feed back into the design, the health model and the runbooks.

## When to use

- Performing or reviewing a failure mode analysis.
- Designing chaos experiments or a fault injection programme.
- Planning load, stress or soak tests, alone or combined with faults.
- Running failover and failback drills, game days or tabletop exercises.
- Adding resilience tests as pipeline gates.
- Interpreting a test result and deciding what to change.

## When not to use

- Unit, integration and UI testing strategy in general: use `testing-strategies`.
- Performance tuning after a test reveals a bottleneck: use `performance-optimization`.
- Setting SLOs and error budgets: use `reliability-engineering`.
- Incident response to a real outage: use `mission-critical-operations`.

## Core principles

1. **Analyse before you break things.** FMA identifies the failure modes worth testing; chaos
   without FMA is random.
2. **One hypothesis per experiment.** "When zone 1 is lost, checkout stays Healthy and p95 stays
   under 500 ms" is testable; "let's see what happens" is not.
3. **Mitigation first.** Have the mitigation and a stop condition in place before injecting the
   fault.
4. **Load plus faults.** Failures and demand occur together in production; test them together.
5. **Start safe, then move closer to production.** Non-production first; production only after
   non-production insights are exhausted and blast radius and rollback are controlled.
6. **The error budget funds experiments.** Keep chaos in production within the SLO.
7. **Failback is a test too.** Returning to the primary is often harder than leaving it.
8. **Results change things.** Every finding becomes a backlog item, an FMA update, a health model
   change or a runbook change.

## Workflow

### 1. Run the failure mode analysis

Follow the nine steps in [references/failure-mode-analysis.md](references/failure-mode-analysis.md):
rank flows, decompose components, overlay flows, list dependencies (strong or weak), evaluate each
failure mode, assess likelihood and severity, plan mitigation, plan detection, document. Use
[assets/fma-worksheet.md](assets/fma-worksheet.md).

Produce: an FMA table per critical flow, ranked by likelihood and outage scope.

### 2. Choose what to test and how

Pick failure modes that are likely or severe and have a mitigation you rely on. For each, choose a
technique from the decision guide. Write the hypothesis, the steady-state metrics (from the health
model, see `health-modeling`), the blast radius and the stop condition. Use
[assets/chaos-experiment-template.md](assets/chaos-experiment-template.md).

### 3. Build the load profile

Model realistic traffic per flow, including the failover case: when one stamp or region fails, the
others must absorb its share. Define fail criteria (latency percentiles, error percentage) and
auto-stop. See [references/load-testing.md](references/load-testing.md) and
[assets/load-test-config.yaml](assets/load-test-config.yaml).

### 4. Run in a pre-production environment that mirrors production

Run the load test, then inject faults during it. Observe the health model, user-facing metrics and
recovery time. See [references/chaos-on-azure.md](references/chaos-on-azure.md).

### 5. Automate in the pipeline

Add a smaller, repeatable load-plus-fault run as a gate before production (see
`zero-downtime-deployment`). Keep the large, long-running tests on a schedule.

### 6. Rehearse people and process

Run tabletop exercises and game days, including failover and failback, with the on-call team. See
[references/game-days.md](references/game-days.md).

### 7. Interpret and act

Compare against baseline and acceptance criteria; record time to detect, time to mitigate, time to
recover, data loss. Turn each gap into a backlog item and update the FMA, health model and
runbooks. Stop adding tests when a backlog of known issues exists; fix those first.

## Decision guide

| Question to answer | Technique | Azure tooling |
|--------------------|-----------|---------------|
| What can fail and how bad is it? | Failure mode analysis | Worksheet; no tool needed |
| Does it scale to expected and failover load? | Load test with fail criteria | Azure Load Testing (JMeter, Locust or URL tests) |
| Where does it break and does it recover? | Stress test past the limit, then remove load | Azure Load Testing |
| Do leaks or slow degradation appear over hours? | Soak test | Azure Load Testing, long duration |
| Does the mitigation work for a specific fault? | Fault injection with a hypothesis | Azure Chaos Studio (Scenarios or Experiments (classic)) |
| Does it survive a fault under real demand? | Fault injection during a load test | Both together |
| Does regional failover meet RTO/RPO? | Failover drill in a dedicated environment | Chaos Studio plus runbook automation |
| Do people know what to do? | Tabletop exercise, then game day | Runbooks, incident tooling |
| Did this release weaken resilience? | Pipeline gate: short load-plus-fault run | Azure Load Testing in Azure Pipelines or GitHub Actions; Chaos Studio as a gate |

## Patterns and anti-patterns

| Do | Avoid |
|----|-------|
| Hypothesis, steady state, blast radius, stop condition written before the run | Unbounded "let's break it and see" sessions |
| Inject faults during load | Testing faults on an idle system |
| Test read and write failures separately | Treating "database down" as one case |
| Size load for the failover case | Testing only normal per-region load |
| Test failback and restore | Declaring DR proven after one failover |
| Reuse the production IaC for test environments | Hand-built test environments that drift |
| Compare runs against a baseline | Reading a single run's numbers in isolation |
| Feed findings back into FMA, health model and runbooks | Reports nobody acts on |

## Checklist

- [ ] FMA exists for every critical flow and was reviewed after the last architecture change.
- [ ] Each strong dependency has a tested mitigation or an accepted risk.
- [ ] Every experiment has a hypothesis, steady-state metrics, blast radius and stop condition.
- [ ] Load tests have fail criteria and auto-stop; load includes the failover share.
- [ ] Faults are injected during load tests, not only on idle systems.
- [ ] Zone loss, stamp loss, region loss, dependency loss and bad deployment are covered.
- [ ] Failover and failback both tested against RTO and RPO; restore tested separately.
- [ ] A short resilience gate runs in the pipeline; full runs on a schedule.
- [ ] Tabletop exercise and game day held on a regular cadence with the on-call team.
- [ ] Health model changed state as expected during every experiment.
- [ ] Findings tracked as backlog items with owners.
- [ ] Production experiments, if any, stay within the error budget and stakeholders know.

## Sharp edges

- **Preview tooling.** Chaos Studio Workspaces and Scenarios are in public preview and Microsoft
  says the preview is not meant for production use. Experiments (classic) is the generally
  available model but receives only critical fixes. Choose deliberately and record it.
- **Chaos permissions are real permissions.** A chaos identity that can shut down VMs can cause an
  outage. Scope it to test resources and review it like any privileged identity.
- **Faults that cannot be undone.** Some faults (deleting data, rotating keys) do not revert when
  the experiment ends. Prefer faults that are time-bounded and recoverable.
- **Test environment differs from production.** Lower SKUs, fewer zones or missing private
  networking invalidate results. Use the same IaC with environment parameters.
- **Load generator becomes the bottleneck.** Check engine metrics; add engine instances or regions.
- **Private endpoints.** A load test against a private endpoint needs network injection into a
  virtual network.
- **Scaling lag.** Autoscale takes time; the test must show whether the workload survives the gap
  or needs pre-provisioned capacity.
- **Results that pass because nothing happened.** Confirm the fault was actually applied and that
  traffic reached the affected component.
- **Testing forever.** If a backlog of known reliability issues already exists, fix those first.

## Related skills

- `mission-critical-architecture` — the design being tested; failure domains.
- `health-modeling` — steady-state signals and expected state changes.
- `zero-downtime-deployment` — resilience gates in the release pipeline.
- `mission-critical-operations` — DR drills, runbooks and on-call.
- `multi-region-data` — RPO/RTO and data failover tests.
- `reliability-engineering` — error budgets and postmortems.
- `testing-strategies`, `performance-optimization`.

## Reference files

| File | Read it when |
|------|--------------|
| [references/failure-mode-analysis.md](references/failure-mode-analysis.md) | You run or review an FMA |
| [references/chaos-on-azure.md](references/chaos-on-azure.md) | You design fault injection and use Azure Chaos Studio |
| [references/load-testing.md](references/load-testing.md) | You build load profiles and use Azure Load Testing |
| [references/game-days.md](references/game-days.md) | You plan tabletop exercises, game days and failover/failback drills |
| [assets/fma-worksheet.md](assets/fma-worksheet.md) | You need an FMA template |
| [assets/chaos-experiment-template.md](assets/chaos-experiment-template.md) | You write up an experiment |
| [assets/load-test-config.yaml](assets/load-test-config.yaml) | You start an Azure Load Testing configuration |

## Sources

- [Recommendations for performing failure mode analysis (RE:03)](https://learn.microsoft.com/en-us/azure/well-architected/reliability/failure-mode-analysis) — FMA steps, definitions, common failure modes, example table.
- [Architecture strategies for reliability testing](https://learn.microsoft.com/en-us/azure/well-architected/reliability/testing-strategy) — fault injection, error budget, failover and failback, tabletop exercises, load plus faults.
- [Deployment and testing for mission-critical workloads](https://learn.microsoft.com/en-us/azure/well-architected/mission-critical/mission-critical-deployment-testing) — test types, chaos with load, environments.
- [What is Azure Chaos Studio?](https://learn.microsoft.com/en-us/azure/chaos-studio/chaos-studio-overview) — Workspaces, Scenarios (preview), Experiments (classic), fault types, use cases.
- [What is Azure Load Testing?](https://learn.microsoft.com/en-us/azure/load-testing/overview-what-is-azure-load-testing) — test types, fail criteria, CI/CD, private endpoints.
- [Test configuration YAML reference for Azure Load Testing](https://learn.microsoft.com/en-us/azure/load-testing/reference-test-config-yaml) — configuration keys and failure criteria syntax.
- [Develop a disaster recovery plan for multi-region deployments](https://learn.microsoft.com/en-us/azure/well-architected/design-guides/disaster-recovery) — drills, failover and failback runbooks.
