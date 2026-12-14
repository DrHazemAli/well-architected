# FinOps unit-cost facts

This reference explains the report fields and the policy choices in `scripts/unit_cost.py`. FinOps
is a practice, not a single standard formula: the framework describes phases, domains and
capabilities, while the allocation, budget and unit-cost numbers are local management decisions.

## FinOps frame

The FinOps Framework describes the journey in three phases:

| Phase | Release question |
|---|---|
| Inform | Do we see total, allocated, commitment-adjusted and unit cost? |
| Optimize | Which services, rates and usage patterns should change? |
| Operate | Who owns the budget, allocation, variance and recurring review? |

The four FinOps Domains are Understand Usage & Cost, Quantify Business Value, Optimize Usage & Cost
and Manage the FinOps Practice. This skill implements report fields that support those domains; it
does not claim to certify a practice.

Azure Well-Architected cost optimization guidance says to “apply cost optimization guidance in your
architecture to sustain and improve your return on investment (ROI).” It emphasizes cost-management
discipline, a cost-efficiency mindset, usage optimization, rate optimization and monitoring over
time.

## Report fields

| Field | Formula | Meaning |
|---|---|---|
| Total cost | `total_cost` | The period's gross cost |
| Effective cost | `total_cost - covered_cost * savings_pct / 100` | Cost after committed-use savings |
| Cost per request | `total_cost / requests` | Unit cost before commitments |
| Cost per tenant | `total_cost / tenants` | Average cost per tenant |
| Effective cost per request | `effective_cost / requests` | Unit cost after commitments |
| Allocation rate | `allocated_cost / total_cost` | Share of total cost that is allocated |
| Budget variance | `(total_cost - budget) / budget` | Signed variance; positive is over budget |
| Commitment coverage | `covered_cost / total_cost` | Share of cost covered by commitments |
| Idle spend | sum of service `cost` where `cost > 0` and `usage == 0` | Policy observation, not a standard metric |
| Unit-cost change | `(current_unit - previous_unit) / previous_unit` | Positive is an increase |

Allocation, budget variance, commitment coverage and idle spend are **report fields**. The tool does
not impose a standard allocation percentage, commitment ratio or idle-cost threshold.

## Input shape

```yaml
period: 2026-01
currency: USD
total_cost: 12000
budget: 15000
allocated_cost: 10800
commitment:
  covered_cost: 6000
  savings_pct: 20
drivers:
  requests: 12000000
  tenants: 40
previous:
  cost: 11000
  requests: 10000000
services:
  - {name: api, cost: 7000, usage: 10000000}
  - {name: idle-lab, cost: 500, usage: 0}
```

- `savings_pct` is a percentage from 0 to 100.
- `allocated_cost` and `covered_cost` cannot exceed `total_cost`.
- `previous.cost` and `previous.requests` are positive so the unit-cost change is defined.
- Services have unique names, non-negative cost and non-negative usage.

## Idle services

An idle service is a **policy** observation: `cost > 0` and `usage == 0`. The tool reports it as a
WARN and includes its cost in `idle_spend`. It does not fail the run. A zero-usage service can be
intentional (a standby, a canary, a reserved capacity pool); the reviewer decides whether it is
waste.

## Gates

Every gate is optional and has no default:

| Flag | Direction |
|---|---|
| `--min-allocation N` | allocation rate must be >= N, fraction 0..1 |
| `--max-budget-variance N` | signed variance must be <= N |
| `--max-unit-cost-increase N` | unit-cost change must be <= N |

With no gate flags the status is `RESULT` and the exit code is 0. With gates, all must be met for
`PASS` (exit 0); any miss is `FAIL` (exit 1). Invalid numbers or a missing file is invalid input
(exit 2).

## Review questions

1. Is the period and currency stated with the cost?
2. Is allocated cost a subset of total cost, or does allocation exceed the bill?
3. Did commitment coverage and effective cost use the same covered cost?
4. Is the budget variance signed and understood as over/under?
5. Is every idle service either intentional or scheduled for action?
6. Is the unit-cost change compared with a stated previous period?
7. Is each gate a local decision rather than a copied industry number?
