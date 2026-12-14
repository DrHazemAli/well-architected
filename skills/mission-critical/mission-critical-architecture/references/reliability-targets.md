# Reliability targets, tiers and composite SLO math

Generic SLI/SLO/error-budget practice lives in `reliability-engineering`. This file covers what is
specific to mission-critical design: choosing the tier, and proving with arithmetic that the
architecture can meet it.

## Terms (as Microsoft defines them)

| Term | Meaning |
|------|---------|
| SLO | Specific, measurable target for particular customer interactions |
| SLI | Quantitative measurement used to check compliance with an SLO |
| SLA | Contract with financial consequences; usually lower than the internal SLO |
| RTO | Maximum acceptable time the application can be unavailable after an incident |
| RPO | Maximum acceptable duration of data loss during an incident |
| MTTR | Time to restore a component after a failure is detected |
| MTBF | Time the workload runs without interruption until it fails (cover only components you control) |

## Downtime per availability level

From Microsoft's reliability-targets guidance:

| Objective | Per week | Per month | Per year |
|-----------|----------|-----------|----------|
| 99% | 1.68 hours | 7.20 hours | 3.65 days |
| 99.9% | 10.10 minutes | 43.20 minutes | 8.76 hours |
| 99.95% | 5 minutes | 21.60 minutes | 4.38 hours |
| 99.99% | 1.01 minutes | 4.32 minutes | 52.56 minutes |
| 99.999% | 6 seconds | 25.9 seconds | 5.26 minutes |

At 99.99% a month allows about 4 minutes, less than a single 300-second DNS TTL. A human noticing
an alert and acting uses that up, which is why mission-critical designs need automated,
health-driven failover.

## Criticality tiers

From Microsoft's multi-region DR planning guide. Criticality is a business decision; get sign-off.

| Tier | Name | Typical SLO | RTO / RPO | Typical strategy |
|------|------|-------------|-----------|------------------|
| 0 | Mission critical | above 99.99% | RTO seconds, RPO near zero | Active-active, multi-region |
| 1 | Business critical | about 99.95% | RTO and RPO in minutes | Active-active or warm standby |
| 2 | Business operational | about 99.9% | RTO and RPO in hours | Active-passive warm or cold standby |
| 3 | Administrative | below 99.9% | RTO hours to days, RPO hours | Backup and restore |

Only tier 0, and some tier 1 flows, justify the full mission-critical pattern in this category.

## Composite SLO: the rules

Microsoft states that a composite SLO "is a product distribution of the contributing factors".

- **Serial dependencies** (all must work): `A = A₁ × A₂ × … × Aₙ`
- **Redundant, independent instances** (any one is enough): `A = 1 − (1 − A₁)(1 − A₂)…(1 − Aₙ)`

The redundant formula assumes independent failures and instant, perfect failover. Neither is
true in practice, so treat it as an upper bound (see "Corrections" below).

Microsoft SLAs are inputs, not answers: they "don't guarantee an offering as a whole", their
scope can exclude features you rely on (the guidance gives the example of Front Door caching,
routing rules and WAF being outside its SLA's scope), and tying your SLO closely to a platform SLA
is risky. Look up the current SLA for each service rather than reusing numbers from memory.

## Worked example (illustrative numbers, not Azure SLAs)

Flow: user → global entry point → regional stamp (compute, cache, secrets) → global data store.

| Component | Availability used |
|-----------|-------------------|
| Global entry point | 99.99% |
| Stamp compute | 99.95% |
| Stamp cache | 99.9% |
| Stamp secret store | 99.99% |
| Global data store | 99.999% |

**One stamp:**

```text
stamp = 0.9995 × 0.999 × 0.9999                 = 0.998401  (99.840%)
flow  = 0.9999 × 0.998401 × 0.99999             = 0.998291  (99.829%)  ≈ 74 min / 30 days
```

**Two independent stamps in different regions:**

```text
stamps = 1 − (1 − 0.998401)²                    = 0.9999974
flow   = 0.9999 × 0.9999974 × 0.99999           = 0.999887  (99.989%)  ≈ 4.9 min / 30 days
```

**Three stamps:**

```text
stamps = 1 − (1 − 0.998401)³                    ≈ 0.999999996
flow   = 0.9999 × 0.999999996 × 0.99999         = 0.999890  (99.989%)  ≈ 4.8 min / 30 days
```

What the numbers say:

1. Going from one to two stamps moves the flow from about 99.83% to about 99.99%.
2. A third stamp barely changes the composite, because the serial global components now dominate.
   The third region is about capacity headroom while one region is down, and about surviving a
   second failure, not about the arithmetic.
3. To go beyond about 99.99%, improve the global layer (entry point, data store, identity), not
   the stamps.

## Corrections the formula leaves out

- **Failover time**: every stamp failure costs the detection and drain window (probe interval ×
  samples, DNS TTL where DNS is involved). Estimate `failures per month × minutes per failover` and
  subtract it from the budget.
- **Correlated failure**: the same bad release, configuration or certificate hits every stamp.
  Deploy one stamp at a time and treat deployment as a failure mode.
- **Hidden dependencies**: identity provider, DNS, certificate authority, container registry,
  CI/CD tooling during failover, and third-party APIs.
- **Your own code and operations**: Microsoft's worked example budgets downtime for application
  code, resource configuration and operations separately. In that example (Contoso), platform
  availability of about 99.72% combined with budgets for code, configuration and operations gave a
  composite of about 99.45%, roughly four hours a month, even though each platform SLA was high.

## Multi-region patterns and the target

Microsoft describes two ways to use multiple regions in target-setting:

- **High availability**: distribute load across regions for more capacity; failover to another
  stamp makes a stamp failure recoverable, which raises the workload SLO.
- **Bulkhead**: treat each region's deployment as a separate stamp and measure each stamp's health
  separately.

Both require that every remaining stamp can absorb the traffic of a failed one.

## Setting targets with stakeholders

- Derive targets from workshops with business stakeholders, then refine them through monitoring
  and testing.
- Flows that have not been tested for recovery metrics should not carry guaranteed SLAs.
- Recovery targets change as the workload changes; review them.
- Aim for a practical, cost-effective target instead of over-engineering.
