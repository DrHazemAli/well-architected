# Experiment: <short name>

| Field | Value |
|-------|-------|
| FMA reference | FM-xx |
| Environment | staging / pre-production / production (justify) |
| Owner / fault operator | |
| Date and window (UTC) | |
| Tooling | Chaos Studio Scenario / Experiment (classic) / other; preview accepted? |

## Hypothesis

When <fault> happens to <scope> while <load profile> runs, <flow> stays <Healthy/Degraded>,
p95 latency stays below <x> ms, error rate below <y>%, and the system returns to steady state
within <z> minutes without manual action.

## Steady state (before)

| Signal | Source | Normal value |
|--------|--------|--------------|
| Flow health state | Health model | Healthy |
| p95 latency | | |
| Error rate | | |
| Throughput | | |

## Method

| Item | Value |
|------|-------|
| Load profile | test ID / config |
| Fault | |
| Target resources (scope) | |
| Duration | |
| Fault start offset into load test | |
| Identity used and its permissions | |

## Safety

- Stop condition: <signal and threshold>, checked by <person or automation>
- Abort procedure: <how to stop the fault and the load>
- Mitigation in place: <what recovers the system if the hypothesis is wrong>
- Stakeholders informed: <who>
- Error budget available (production only): <value>

## Results

| Measure | Expected | Observed |
|---------|----------|----------|
| Time to detect | | |
| Time to mitigate | | |
| Time to recover to steady state | | |
| Lowest health state reached | | |
| Peak p95 latency / error rate | | |
| Data loss | | |
| Alerts fired (and were they actionable?) | | |

Hypothesis: confirmed / disproved.

## Follow-up

| Finding | Backlog item | Owner | Update to FMA / health model / runbook |
|---------|--------------|-------|----------------------------------------|
| | | | |
