# Measuring platform success

Deep reference for the `platform-engineering` skill. Based on DORA's metrics guide and
platform engineering capability page, and the CNCF platforms white paper.

## Balanced scorecard

| Dimension | Metrics | Source |
|-----------|---------|--------|
| Delivery performance | Change lead time, deployment frequency, failed deployment recovery time, change fail rate, deployment rework rate | DORA |
| Satisfaction | Developer satisfaction (CSAT or NPS-style survey), qualitative interviews | DORA, CNCF |
| Adoption and retention | Active teams, services on golden paths, continued use (H.E.A.R.T. framework suggested by DORA) | DORA, CNCF |
| Task success | Time and success rate of key journeys (new service to first deploy, new environment, access request) | DORA |
| Organizational efficiency | Time to fulfil requests, deploy a new service, onboard a new user | CNCF |
| Developer productivity | SPACE framework dimensions | CNCF |

## DORA's five software delivery metrics

| Group | Metric | Definition |
|-------|--------|------------|
| Throughput | Change lead time | Time from commit to running in production |
| Throughput | Deployment frequency | How often deployments happen |
| Throughput | Failed deployment recovery time | Time to recover from a failed deployment that needs immediate intervention (replaced MTTR in the five-metric model) |
| Instability | Change fail rate | Share of deployments that need immediate intervention such as rollback or hotfix |
| Instability | Deployment rework rate | Share of deployments that are unplanned and caused by a production incident |

### How to use them

- Measure per application or service. Blending across teams loses context.
- Share all five across development, operations and release teams.
- Baseline (DORA offers a Quick Check), find the biggest bottleneck, improve it, repeat.
- Smaller batches make changes easier to deliver and recover from.

### Pitfalls DORA names

- Setting the metrics as goals (Goodhart's law invites gaming).
- One metric to rule them all; use several with healthy tension.
- Using the industry or regulation as a shield against improvement.
- Comparing very different applications.
- Siloed ownership of individual metrics.
- Competing between teams instead of improving over time.
- Spending more on measurement than on improvement.

## What DORA's research says about platforms

- Platforms can improve productivity and organizational performance but can also
  decrease throughput and change stability if not carefully managed. Expect a J-curve:
  early gains, a dip as complexity grows, recovery as the platform matures.
- 2024 research linked the ability to complete tasks without an enabling team to a 5%
  productivity improvement at team and individual level.
- 2025 data found "clear feedback on the outcome of my tasks" to be the platform
  capability most tied to positive user experience.
- Platform quality amplifies AI: with a high-quality platform, AI adoption's effect on
  organizational performance is strongly positive; with a low-quality one, negligible.

## Measurement plan template

| Metric | Definition used here | Data source | Baseline date and value | Review cadence | Owner |
|--------|---------------------|-------------|-------------------------|----------------|-------|
| Change lead time (per service) | Merge to production deploy, median | Pipeline events | | Monthly | |
| Deployment frequency (per service) | Production deploys per week | Pipeline events | | Monthly | |
| Change fail rate | Deploys followed by rollback or hotfix within 24 h | Pipeline plus incident system | | Monthly | |
| Failed deployment recovery time | Failed deploy to restored service | Incident system | | Monthly | |
| Deployment rework rate | Unplanned deploys linked to incidents | Pipeline plus incident system | | Monthly | |
| New service to first deploy | Template trigger to first production-like deploy | Platform events | | Per release | |
| Developer satisfaction | Quarterly survey score and comments | Survey | | Quarterly | |
| Golden path adoption | Services created from or migrated to a path | Catalog | | Monthly | |

Write the definition you use; "lead time" means different things in different tools.

## Reporting

- Show trends per service and per path, not league tables of teams.
- Pair every delivery metric with a satisfaction or task-success signal.
- Tie the story to value streams leadership cares about (time to market, incident
  impact, audit effort saved), since leaders may see platform work as a cost centre.
