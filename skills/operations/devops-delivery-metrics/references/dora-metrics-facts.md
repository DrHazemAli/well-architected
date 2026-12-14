# DORA delivery metrics facts

This reference explains the five metrics computed by `scripts/dora_metrics.py` and the policy
choices behind the formulas. The source is DORA's software delivery performance metrics page, which
describes the current five-metric model.

## Contents

- The five metrics
- Window
- Data contract
- Formulas and edge cases
- Gates
- Review questions

## The five metrics

| Metric | Source definition | How this tool computes it |
|---|---|---|
| Deployment frequency | “The number of deployments over a given period or the time between deployments.” | Deployments in the window divided by the window length in days |
| Change lead time | “The amount of time it takes for a change to go from committed to version control to deployed in production.” | `deployed_at - committed_at`, reported as the median in hours |
| Change fail rate | “The ratio of deployments that require immediate intervention following a deployment.” | Deployments marked `failed` or linked to an incident, counted once, divided by all deployments |
| Failed deployment recovery time | “The time it takes to recover from a deployment that fails and requires immediate intervention.” | Median `resolved_at - detected_at` for incidents linked to a deployment with `failed: true` |
| Deployment rework rate | “The ratio of deployments that are unplanned but happen as a result of an incident in production.” | Deployments marked `rework: true` divided by all deployments |

The source page does not prescribe fixed elite/high/medium/low bands for these definitions, and this
tool does not add any. A gate is a local target supplied on the command line, not a DORA band.

## Window

The window is read from the data:

```json
"window": {"from": "2026-01-01T00:00:00Z", "to": "2026-01-31T00:00:00Z"}
```

- `from` and `to` are ISO timestamps; `to` must be later than `from`.
- The tool does not use the clock and does not choose a window length.
- Deployments and incidents must have both timestamps inside the window.
- Deployment frequency is the count divided by the window length in days. A different window
  changes the number; state the window with the result.

## Data contract

```json
{
  "window": {"from": "...", "to": "..."},
  "deployments": [
    {"id": "d1", "committed_at": "...", "deployed_at": "...", "failed": false, "rework": false}
  ],
  "incidents": [
    {"id": "i1", "deployment_id": "d1", "detected_at": "...", "resolved_at": "..."}
  ]
}
```

- Deployment ids are unique. `committed_at` must not be after `deployed_at`.
- Incident ids are unique. `deployment_id` must exist. An incident cannot be detected before its
  deployment, and `resolved_at` cannot be before `detected_at`.
- `failed` and `rework` are booleans.
- An empty `incidents` list is valid; recovery time is then `null`.

## Formulas and edge cases

### Deployment frequency

```text
frequency = deployments / window_days
```

`window_days` is the exact duration between `from` and `to`, including fractional days.

### Change lead time

```text
lead_hours = (deployed_at - committed_at) / 3600
median_lead_time = median(all lead_hours)
```

The median is used so one very old commit does not dominate the report.

### Change fail rate

```text
failed_ids = deployments where failed is true
incident_ids = deployments referenced by an incident
failure_rate = |failed_ids ∪ incident_ids| / deployments
```

Counting the union means one bad deployment is counted once even if it has several incidents. This
is the tool's operationalization of “require immediate intervention.”

### Failed deployment recovery time

```text
recovery_hours = (resolved_at - detected_at) / 3600
median_recovery = median(recovery_hours for incidents linked to failed deployments)
```

If no incident is linked to a failed deployment, the metric is `null`. A recovery gate cannot be met
when the metric is unavailable; the report says so.

### Deployment rework rate

```text
rework_rate = deployments with rework true / deployments
```

The `rework` flag is the input's record that a deployment was unplanned and caused by an incident.

## Gates

Every gate is optional and has no default:

| Flag | Direction |
|---|---|
| `--min-deploy-frequency N` | metric must be >= N |
| `--max-lead-time-hours N` | metric must be <= N |
| `--max-change-failure-rate N` | metric must be <= N, as a fraction 0..1 |
| `--max-recovery-hours N` | metric must be <= N |
| `--max-rework-rate N` | metric must be <= N, as a fraction 0..1 |

With no gate flags the status is `RESULT` and the exit code is 0. With gates, all must be met for
`PASS` (exit 0); any miss is `FAIL` (exit 1). A malformed export is invalid input (exit 2).

## Review questions

1. Is the window stated with the result?
2. Are deployments counted once, even with several incidents?
3. Is the recovery metric based on linked incidents after a failed deployment?
4. Are the gates local targets rather than copied DORA bands?
5. Does the data include events outside the window, and were they rejected?
