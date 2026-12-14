# Fitness functions and guardrails

A fitness function is an objective check of how close the architecture is to an architectural
aim. Where unit tests verify business behaviour, fitness functions verify the "-ilities":
dependency rules, performance budgets, resilience, security, compliance, operability.

## From principle to check

| Principle | Fitness function | Where it runs |
|-----------|------------------|---------------|
| Services own their data | No service's code references another service's database connection string or schema | Static check in CI |
| Domain code does not depend on infrastructure | Import/dependency rule: `domain/` may not import `infrastructure/` | Unit-test stage |
| p95 checkout latency under 300 ms | Load test in a production-like environment fails the build above budget | Pre-production stage |
| Error rate below 1% during rollout | Canary analysis aborts the rollout | Deployment stage |
| No personal data in logs | Log scanner on test output and sampled production logs | CI and scheduled job |
| Only approved libraries | Dependency manifest checked against the radar's Hold list | CI |
| No known critical CVEs | SCA and image scanning gate | CI |
| Every service is operable | Health endpoint, runbook link, alerts and trace propagation present | Pre-production checklist automated as tests |
| Resources only in approved regions | Policy definition assigned at the top management scope | Cloud control plane |
| Pipelines include a security stage and two approvers before production | Pipeline definition linter | CI on the pipeline repo |

## Kinds of fitness function

- **Atomic vs holistic** — one characteristic (a dependency rule) vs a combination (latency under
  load while a dependency fails).
- **Triggered vs continual** — runs on a change (CI) vs runs all the time (production monitors,
  policy evaluation).
- **Static vs dynamic** — fixed threshold vs a threshold that depends on context (scale, tier).
- **Automated vs manual** — prefer automated; keep manual ones on a checklist with an owner.

## Example: a dependency-rule check with no third-party tools

This Python script fails when modules in a forbidden layer are imported. Run it in CI. Adapt the
rules table to your layout (requires Python 3.10+). Dedicated architecture-test libraries exist
for most languages and give richer rules; the principle is the same.

```python
#!/usr/bin/env python3
"""Fail the build when a layer imports a layer it must not depend on."""
import ast
import pathlib
import sys

ROOT = pathlib.Path("src/orders")
# layer -> layers it must NOT import
FORBIDDEN = {
    "domain": {"infrastructure", "api"},
    "application": {"api"},
}

def layer_of(path: pathlib.Path) -> str | None:
    rel = path.relative_to(ROOT).parts
    return rel[0] if rel else None

violations = []
for file in ROOT.rglob("*.py"):
    layer = layer_of(file)
    banned = FORBIDDEN.get(layer, set())
    if not banned:
        continue
    tree = ast.parse(file.read_text(encoding="utf-8"), filename=str(file))
    for node in ast.walk(tree):
        targets = []
        if isinstance(node, ast.Import):
            targets = [a.name.split(".") for a in node.names]
        elif isinstance(node, ast.ImportFrom):
            module = node.module.split(".") if node.module else []
            if node.level == 0:                    # absolute: orders.infrastructure.x
                targets = [module]
            else:                                  # relative: resolve against this package
                package = ["orders", *file.relative_to(ROOT).parts[:-1]]
                base = package[: len(package) - (node.level - 1)]
                targets = [base + module]
        for parts in targets:
            if len(parts) > 1 and parts[0] == "orders" and parts[1] in banned:
                violations.append(f"{file}:{node.lineno} {layer} -> {'.'.join(parts)}")

if violations:
    print("Architecture rule violations:")
    print("\n".join(violations))
    sys.exit(1)
print("Dependency rules OK")
```

## Example: a latency budget as a test

```python
# test_fitness_latency.py — run against a production-like environment after load generation
import json
import statistics

BUDGET_MS = 300

def test_checkout_p95_within_budget():
    with open("load-results/checkout.json", encoding="utf-8") as f:
        samples = json.load(f)["latencies_ms"]
    p95 = statistics.quantiles(samples, n=100)[94]
    assert p95 <= BUDGET_MS, f"p95 {p95:.0f} ms exceeds budget {BUDGET_MS} ms"
```

## Guardrails in the platform (policy as code)

Platform policies are fitness functions that the cloud control plane evaluates continually.
The Cloud Adoption Framework guidance on enforcing governance policies says:

- Automate enforcement wherever feasible; use manual checks only where automation is impractical.
- Start small with a few essential policies and test before expanding.
- **Monitor first, then restrict**: begin by monitoring compliance, understand the risk, then move
  to more restrictive controls. Do not block actions until you understand them.
- Enforce at three points: pre-deployment checks, runtime monitoring and automated remediation.
- Assign policies at high scopes (management groups) so subscriptions and resource groups inherit
  them; workload teams inherit platform governance.
- Prefer short block lists over long allow lists.
- Manage policies as code; the guidance points to Enterprise Azure Policy as Code (EPAC).

On Azure the primary tool is Azure Policy (for example, built-in policies for allowed locations
and not-allowed resource types), supplemented by Microsoft Defender for Cloud, Microsoft
Purview, Microsoft Entra ID Governance and infrastructure as code. See `azure-landing-zones`
for the management group and assignment design.

## Rolling out a new guardrail

1. Write the ADR: the principle it enforces, the check, the scope, the exemption route.
2. Ship it in **audit / warn-only** mode. Publish the dashboard of current violations.
3. Contact owners of violating systems; agree fixes or time-bound exemptions.
4. Switch to **enforce** on the announced date.
5. Review the guardrail quarterly: still needed? false positives? exemptions piling up?

## Exemptions

- Every exemption has an owner, a reason, a scope and an expiry date.
- Record each exemption as an ADR (or a line in an exemption register linked from one).
- Many exemptions for the same rule mean the rule is wrong or the paved road is missing.
