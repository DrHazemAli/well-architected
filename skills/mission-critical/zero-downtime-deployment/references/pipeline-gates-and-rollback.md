# Pipeline stages, gates and rollback

## Branching and promotion

From the mission-critical deployment guidance:

- Work in `feature/*` and `fix/*` branches.
- `main` moves forward continuously and stays stable; changes reach it only through pull
  requests, with a branch policy that blocks direct commits. Each merge deploys to an integration
  environment automatically.
- Production deploys from `release/*` branches created from `main`.
- Hotfixes are made in `fix/*`, merged into the release branch for production and into `main` as
  soon as practical. Use them with restraint.

The safe deployment guidance also prefers trunk-based development over long-lived Gitflow branches
and versioned build artifacts promoted unchanged between environments.

## Stage template

| Stage | Contents | Gate |
|-------|----------|------|
| Build | Compile, unit tests, static analysis, dependency and IaC scanning, versioned artifact | All pass |
| Ephemeral environment | Deploy full stamp from IaC with the artifact | Deployment succeeds |
| Smoke | Single virtual user: HTTPS endpoint reachable, database query works, a simple user flow | All pass |
| Functional | Integration and UI tests | All pass |
| Resilience | Load test with fail criteria, fault injection during the load test (see `resilience-testing`) | Fail criteria not breached; health model returns to Healthy |
| Approval | Manual approval only where policy requires it | Named approver |
| Production waves | Stamp-by-stamp blue/green (see `stamp-blue-green.md`) | Health model Healthy for the bake time of each wave |
| Cleanup | Destroy ephemeral environments; decommission old stamps | Watch window passed |

Microsoft's test types for these stages: unit, smoke, UI, load, stress, performance, chaos and
penetration. Do not rely on only one type of test.

## Health gates

- A phase starts only when the previous one passes health checks.
- Source the gate from the health model (see `health-modeling`), not from a single metric.
- Include usage metrics. A stamp with no errors because it received no traffic is not healthy.
- Any alert during rollout halts it immediately; investigation comes after the halt.

A gate can be a pipeline step that queries the model or Log Analytics and fails the stage:

```bash
# Illustrative gate: fail if the green stamp's flow state is not Healthy.
# The query text comes from the health model implementation; this only shows the shape.
STATE=$(az monitor log-analytics query --workspace "$WORKSPACE_ID" \
  --analytics-query "$FLOW_HEALTH_QUERY" --query "[0].FlowState" -o tsv)
if [ "$STATE" != "Healthy" ]; then
  echo "Health gate failed: $STATE"; exit 1
fi
```

## Bake time

- Long enough to see the health signals that matter; Microsoft recommends measuring it in hours
  and days rather than minutes.
- Increase it for each rollout wave to cover time zones and usage patterns.
- Write the bake time per wave in the release plan, and record when each wave started.

## Feature flags

Use flags to decouple feature release from code deployment:

| Use | How | Note |
|-----|-----|------|
| Kill switch | Boolean flag around new code paths and risky dependencies | Lets on-call disable a feature in seconds without a redeploy |
| Percentage rollout | Expose to a small share of users and increase | A canary inside a stamp |
| Targeting | Internal users, beta groups, a region or tier first | Ring-style exposure |
| Time window | Turn on or off at a scheduled time | Coordinated launches |
| Experiment | Variants with traffic allocation | Measurement, not release safety |

On Azure, Azure App Configuration manages flags externally so their state changes without
redeploying. Treat flag configuration as production configuration: change it through a reviewed
process, audit it, and give each flag an owner and a removal date. Remove flags after full rollout.

## Rollback options

| Option | When | Watch out |
|--------|------|-----------|
| Shift traffic back to blue | During a blue/green ramp | Only while blue still exists; capacity must cover all traffic |
| Turn the feature flag off | The problem is inside a flagged path | Code behind the flag must handle the off state cleanly |
| Fall back to the stable stack | A newer system is misbehaving | Check the stable stack has capacity first |
| Redeploy last known working configuration | Blue is gone or several components changed | Needs versioned artifacts and IaC |
| Roll forward (hotfix) | Rollback is impossible or more dangerous, e.g. after a data change | Still goes through the pipeline, with accelerated gates |
| Point-in-time restore | Data corruption only | Loses writes after the restore point; last resort |

The incident management guidance is direct: when user impact starts at about the time a change
was deployed, assume the change caused it and roll back immediately, rather than investigating
first. Time spent choosing the mitigation counts toward recovery time.

## Emergency deployment protocol

Define in advance:

- Which gates may be accelerated (approval, test scope, bake time) and which never may.
- Who may authorise acceleration.
- That skipped gates still run out of band as soon as possible.
- How the emergency process aligns with the incident response plan (see
  `mission-critical-operations`).

## Decommissioning

Treat every deletion as irreversible: confirm inactivity, preserve any state you need, disable
before deleting, watch for a defined window, then delete and clean up references (DNS, router
origins, alerts, dashboards, role assignments).
