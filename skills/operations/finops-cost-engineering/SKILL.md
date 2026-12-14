---
name: finops-cost-engineering
description: >-
  Computes and reviews FinOps unit economics from one estate export: total and effective
  cost, cost per request and tenant, allocation rate, budget variance, commitment coverage,
  idle spend and unit-cost change. Use when the user needs a cost review, a unit-cost
  baseline, an allocation or budget report, or a deterministic FinOps gate without copied
  industry thresholds.
license: MIT
metadata:
  category: operations
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "FinOps, unit cost, cost allocation, budget variance, commitment coverage, idle spend, cloud cost, unit economics"
---

# FinOps Cost Engineering

A cloud bill is an input, not an answer. Cost engineering turns it into unit economics: what one
request, one tenant or one period actually costs after commitments, how much is allocated, how far
the bill is from budget and whether the unit cost is moving in the right direction. This skill
reports those fields and gates nothing unless the operator supplies a target.

**No invented thresholds.** Allocation, budget variance, commitment coverage and idle spend are
report fields. Every gate is an explicit optional flag with no default ceiling or floor. An idle
service is a warning because **this skill's policy** treats cost without usage as worth review, not
because a standard says every zero-usage service is waste.

## When to use

- A monthly cost review needs cost per request and per tenant.
- A budget conversation needs signed variance and commitment coverage.
- A chargeback or showback review needs an allocation rate.
- A service list may contain idle or standby resources that need review.
- A team wants an optional FinOps gate for allocation, budget or unit cost.
- A cost change needs to be compared with a stated previous period.
- A chargeback report needs the unallocated residual made explicit.
- A service has cost but no usage and needs a documented owner decision.
- A currency or period change makes the old baseline incomparable.

## When not to use

- You need to design the cloud architecture: use `platform-engineering`.
- You need delivery performance metrics: use `devops-delivery-metrics`.
- You need model release evidence: use `mlops-lifecycle`.
- You need capacity or queueing design: use `capacity-planning`.
- You need latency or throughput tuning: use `performance-engineering`.
- You have no period, currency or driver counts; fix the export first.

## Core principles

1. **Report fields are not gates.** Allocation rate, budget variance, commitment coverage and idle
   spend describe the estate. They do not fail a run unless a flag asks them to.
2. **Unit cost beats total cost.** A larger bill can be cheaper per request; compare cost per request
   and the change from the previous period.
3. **Commitments change effective cost.** Subtract savings only from covered cost, not from the whole
   bill.
4. **Allocation is a share.** Allocated cost is a subset of total cost; the rate is allocated divided
   by total.
5. **Budget variance is signed.** Positive means over budget; negative means under. The gate compares
   the signed value with the operator's number.
6. **Idle is a policy observation.** Cost greater than zero with zero usage is a WARN for review, not
   an automatic failure.
7. **Every number needs a period and currency.** A cost without both is not comparable.

## Workflow

1. **Fix the period and currency.** Record the reporting month and the currency unit.
2. **Enter total, budget and allocated cost.** Allocation cannot exceed the total.
3. **Enter commitments.** Covered cost and savings percentage produce effective cost.
4. **Enter drivers and the previous period.** Requests and tenants produce unit cost; previous cost
   and requests produce the change.
5. **List services.** Mark cost and usage; zero usage with positive cost becomes an idle WARN.
6. **Read the report.** With no gates the status is RESULT; record fields and the idle observations.
7. **Add gates deliberately.** Each gate is a local target; none exists by default.

## Decision guide

| Situation | Prefer | Because |
|---|---|---|
| Monthly review | No gate flags | The output is a report, not a judgement |
| Cost per customer | Total cost divided by tenants | Unit economics need a driver |
| Cost efficiency over time | Unit-cost change vs previous | Total cost alone hides volume |
| Commitment savings | Effective cost from covered cost | Savings do not apply to uncovered spend |
| Allocation review | Allocated cost divided by total | The rate is a share, not a dollar amount |
| Idle service | WARN and owner review | Zero usage can be standby, canary or waste |
| Release target | One explicit gate flag | The target is visible and owned |

## Examples

Python: run the complete estate report and consume its JSON.

```python
import json
import subprocess
import sys

result = subprocess.run(
    [sys.executable, "scripts/unit_cost.py", "assets/examples/estate-complete.yaml", "--json"],
    capture_output=True, text=True, check=True)
report = json.loads(result.stdout)
assert report["tool"] == "unit-cost" and report["status"] == "RESULT"
metrics = report["metrics"]
print("python", report["status"], metrics["allocation_rate"], metrics["cost_per_request"])
```

TypeScript: allocation rate is allocated cost over total cost.

```ts
const total = 12000;
const allocated = 10800;
const rate = allocated / total;
if (rate !== 0.9) throw new Error("allocation rate");
console.log("typescript", rate);
```

Go: effective cost subtracts savings only from covered cost.

```go
package main

import "fmt"

func main() {
	total := 12000.0
	covered := 6000.0
	savings := 20.0
	effective := total - covered*savings/100
	if effective != 10800 {
		panic(effective)
	}
	fmt.Println("go", effective)
}
```

Rust: unit-cost change compares current and previous cost per request.

```rust
fn main() {
    let current: f64 = 12000.0 / 12_000_000.0;
    let previous: f64 = 11000.0 / 10_000_000.0;
    let change: f64 = (current - previous) / previous;
    assert!((change + 0.09090909).abs() < 1e-6);
    println!("rust {:.4}", change);
}
```

## Patterns and anti-patterns

```text
✅ Do: run the report with no gates for a baseline.
  python3 scripts/unit_cost.py assets/examples/estate-complete.yaml
❌ Don't: attach a copied allocation target with no local decision.
  python3 scripts/unit_cost.py assets/examples/estate-complete.yaml --min-allocation 0.95

✅ Do: compare cost per request, not only the total bill.
  cost_per_request = total_cost / requests
❌ Don't: call a larger total bill less efficient without the driver.
  total_cost_now < total_cost_before

✅ Do: subtract commitment savings from covered cost only.
  effective = total_cost - covered_cost * savings_pct / 100
❌ Don't: apply the savings percentage to the whole bill.
  effective = total_cost * (1 - savings_pct / 100)

✅ Do: report an idle service as a WARN for review.
  services:
    - {name: idle-lab, cost: 500, usage: 0}
❌ Don't: treat a zero-usage service as zero cost.
  idle_lab_cost = 0

✅ Do: calculate allocation as a share of total cost.
  allocation_rate = allocated_cost / total_cost
❌ Don't: report allocated cost as if it were the total bill.
  allocation_rate = allocated_cost
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Complete estate | `python3 scripts/unit_cost.py assets/examples/estate-complete.yaml` | All report fields compute as RESULT | That the cost is efficient |
| Passing gates | `python3 scripts/unit_cost.py assets/examples/estate-complete.yaml --min-allocation 0.8 --max-budget-variance 0 --max-unit-cost-increase 0` | All three optional gates can pass | That the targets are right |
| Missed gate | `python3 scripts/unit_cost.py assets/examples/estate-gate-fail.yaml --min-allocation 0.8` | A missed allocation gate names the metric and exits 1 | That the target is justified |
| Invalid numbers | `python3 scripts/unit_cost.py assets/examples/invalid.yaml` | Non-numeric cost is invalid input | That every bad export is caught |
| JSON contract | `python3 scripts/unit_cost.py PATH --json` | CI can read `schema_version`, `tool`, `ok` and `metrics` | The quality of the allocation |

## Checklist

- [ ] Period and currency are recorded with every figure.
- [ ] Allocation is a subset of total cost.
- [ ] Effective cost uses covered cost and savings, not the whole bill.
- [ ] Cost per request and per tenant are reported.
- [ ] Budget variance is signed and compared with the local budget.
- [ ] Commitment coverage and idle spend are reported.
- [ ] Idle services are reviewed, not automatically written off.
- [ ] The unallocated residual has an owner and a review note.
- [ ] Every gate is an explicit local target with no default.

## Sharp edges

- **Total cost is not unit cost.** Volume changes the denominator; always report the driver.
- **Commitment savings are scoped.** Savings on covered spend do not reduce uncovered spend.
- **Allocation is not billing.** A 90% allocation rate still leaves 10% unallocated; decide who owns
  that residual.
- **Idle is policy.** A standby or canary can be intentionally idle. The WARN asks for a decision.
- **Budget variance is signed.** A negative variance is under budget; a gate comparing only absolute
  values would hide that.
- **No gates means no judgement.** RESULT reports the numbers; it does not call them good or bad.
- **No copied thresholds.** The tool does not choose an allocation percentage, commitment ratio or
  idle-spend ceiling.
- **Currency is not a label.** Do not add costs in different currencies; the export carries one
  currency and the report repeats it.
- **Previous period must be comparable.** A different driver definition or commitment policy makes
  the unit-cost change misleading.

## Related skills

- `platform-engineering` — architecture and platform cost decisions.
- `devops-delivery-metrics` — delivery performance and change flow.
- `mlops-lifecycle` — model release evidence and approvals.
- `capacity-planning` — demand, queueing and fleet sizing.
- `performance-engineering` — latency and throughput trade-offs.
- `observability-engineering` — cost and usage telemetry.
- `software-lifecycle` — cost evidence across build, operate and retire.

## Reference files

| File | Read it when |
|---|---|
| [references/finops-facts.md](references/finops-facts.md) | You need the field formulas, FinOps phases/domains or gate semantics |

## Sources

- [FinOps Framework](https://www.finops.org/framework/): the FinOps journey consists of “Inform,
  Optimize and Operate”; the domains include “Understand Usage & Cost”, “Quantify Business Value”,
  “Optimize Usage & Cost” and “Manage the FinOps Practice.”
- [Azure Well-Architected cost optimization](https://learn.microsoft.com/en-us/azure/well-architected/cost-optimization/):
  “Apply cost optimization guidance in your architecture to sustain and improve your return on
  investment (ROI)”; the guidance includes cost-management discipline, a cost-efficiency mindset,
  usage optimization, rate optimization and monitoring over time.
