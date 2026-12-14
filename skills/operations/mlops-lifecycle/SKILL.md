---
name: mlops-lifecycle
description: >-
  Validates an evidence-backed model release manifest across the MLOps lifecycle: immutable
  version, registry, model and data checksums, data lineage, evaluation metrics against
  manifest minima, two distinct approvals, model card and a rollback target. Use when the
  user promotes a model, reviews a release gate, needs a model card or approval record, or
  wants a deterministic check for missing evidence, moving versions and unsafe rollback.
license: MIT
metadata:
  category: operations
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "MLOps, model release, release gate, model promotion, model card, model card review, data lineage, evaluation metrics, approvals, rollback, NIST AI RMF, technical debt"
---

# MLOps Lifecycle

A model release is a claim that a specific artifact, trained on a specific snapshot, passed a named
evaluation and was approved by accountable people. The artifact is not the model file alone; it is
the file, the data, the configuration and the evidence that tie them together. This skill validates
that release record before promotion.

**Policy labels.** A model card and two distinct approvals are this skill's policy, not a claim that
a standard mandates them. Metric minima come from the manifest; the tool invents no thresholds.

## When to use

- A model moves from experimentation to a registry or a production endpoint.
- A review asks for the data snapshot, lineage, evaluation run or approval record.
- A model card exists but is not linked to the release artifact.
- A release needs a rollback target with its own checksum.
- A pipeline needs a deterministic gate for missing evidence or moving versions.
- An auditor asks who approved a model and what it was evaluated against.

## When not to use

- You need model training or hyperparameter design: this is not a training guide.
- You need runtime quality monitoring or drift response after release: use `foundry-observability`.
- You need API or agent security: use `ai-application-security`.
- You need supply-chain signing or SBOM: use `software-supply-chain`.
- You need delivery metrics: use `devops-delivery-metrics`.
- You need a test strategy for the model: use `test-architecture`.

## Core principles

1. **Release an immutable artifact.** A version such as `2.3.0` plus a checksum is reviewable;
   `latest` is a moving target that cannot be reproduced.
2. **Tie the model to the data.** Dataset, snapshot and lineage make the evaluation reproducible.
3. **Measure against a written minimum.** The manifest states each metric's `min`; the gate compares
   value to that number and adds no default threshold.
4. **Separate ownership from review.** One model owner and one reviewer, with distinct names, make
   the approval meaningful.
5. **Document intended use.** A model card records purpose, performance and limitations; missing it
   is a policy WARN, not a silent pass.
6. **Plan the rollback before promotion.** A different valid version and its checksum are part of the
   release, not an afterthought.
7. **Evidence paths must resolve.** A path that does not exist is a broken claim, not evidence.

## Workflow

1. **Freeze the artifact.** Choose the immutable version and compute the model checksum.
2. **Freeze the data.** Record dataset, snapshot, checksum and lineage path.
3. **Run the named evaluation.** Record suite, run id, evidence path and each metric with its min.
4. **Write or link the model card.** State intended use, evaluation and limitations.
5. **Collect two approvals.** A model-owner and a reviewer with distinct names and real dates.
6. **Choose the rollback target.** Use a different immutable version and its checksum.
7. **Run the release gate.** A missing card is a visible WARN; `--strict` makes it a failure.

## Decision guide

| Situation | Prefer | Because |
|---|---|---|
| Promoting a model | Immutable SemVer plus checksum | The reviewed artifact is unambiguous |
| Version is `latest` | Reject and name a release version | A moving tag cannot be reproduced |
| Metric has no minimum | Add the min to the manifest | The gate must not invent a threshold |
| Model card is missing | Add it; default WARN, strict FAIL | Intended use and limitations are policy evidence |
| Only one approver | Add a distinct reviewer | Ownership and review are separate |
| Rollback target equals the release | Choose the previous version | Rollback must have a different artifact |
| Evidence path is absent | Fix the path or the release record | A broken path is not evidence |

## Examples

Python: run the complete release gate and consume its JSON.

```python
import json
import subprocess
import sys

result = subprocess.run(
    [sys.executable, "scripts/model_release.py", "assets/examples/release-complete.yaml", "--json"],
    capture_output=True, text=True, check=True)
report = json.loads(result.stdout)
assert report["tool"] == "model-release" and report["ok"] is True
print("python", report["status"], report["metrics"], report["approvals"])
```

TypeScript: reject moving version labels.

```ts
const moving = new Set(["latest", "current", "head", "main", "master", "stable", "snapshot", "nightly", "dev"]);
function immutable(version: string): boolean {
  return /^v?\d+\.\d+\.\d+/.test(version) && !moving.has(version.toLowerCase());
}
const cases: Array<[string, boolean]> = [["2.3.0", true], ["latest", false], ["v2.3.0", true]];
for (const [version, expected] of cases) {
  if (immutable(version) !== expected) throw new Error(version);
}
console.log("typescript", cases.length);
```

Go: a checksum is 64 hexadecimal characters.

```go
package main

import (
	"encoding/hex"
	"fmt"
	"strings"
)

func validSHA(value string) bool {
	if len(value) != 64 {
		return false
	}
	_, err := hex.DecodeString(value)
	return err == nil
}

func main() {
	if !validSHA(strings.Repeat("a", 64)) {
		panic("valid checksum rejected")
	}
	if validSHA("abc") {
		panic("short checksum accepted")
	}
	fmt.Println("go", 64)
}
```

Rust: a metric must meet the minimum written in the manifest.

```rust
fn metric_ok(value: f64, min: f64) -> bool {
    value >= min
}
fn main() {
    let cases = [(0.93, 0.90, true), (0.80, 0.90, false)];
    for (value, min, expected) in cases {
        assert_eq!(metric_ok(value, min), expected);
    }
    println!("rust {}", cases.len());
}
```

## Patterns and anti-patterns

```text
✅ Do: release an immutable version.
  model:
    version: 2.3.0
❌ Don't: promote a moving label.
  model:
    version: latest

✅ Do: link the model card to the release.
  model:
    model_card: evidence-model-card.md
❌ Don't: omit the card or point at a missing file.
  model:
    model_card: missing-card.md

✅ Do: compare each metric with its manifest minimum.
  metrics:
    - {name: auc, value: 0.93, min: 0.90}
❌ Don't: ship a value below the minimum written beside it.
  metrics:
    - {name: auc, value: 0.80, min: 0.90}

✅ Do: collect a model-owner and a distinct reviewer.
  approvals:
    - {role: model-owner, name: Ada Lovelace, date: "2026-02-02"}
    - {role: reviewer, name: Grace Hopper, date: "2026-02-03"}
❌ Don't: use the same person for both approvals.
  approvals:
    - {role: model-owner, name: Ada Lovelace, date: "2026-02-02"}
    - {role: reviewer, name: Ada Lovelace, date: "2026-02-03"}

✅ Do: name a different rollback version with its own checksum.
  rollback:
    target_version: 2.2.0
    sha256: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
❌ Don't: point rollback at the version being released.
  rollback:
    target_version: 2.3.0
    sha256: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Complete release | `python3 scripts/model_release.py assets/examples/release-complete.yaml` | Version, evidence, metrics, approvals and rollback validate | That the model is good |
| Incomplete release | `python3 scripts/model_release.py assets/examples/release-incomplete.yaml` | Missing, moving and below-minimum fields fail by rule | That a fixed manifest is accurate |
| Missing card | `python3 scripts/model_release.py assets/examples/release-no-card.yaml` | The model-card policy is a visible WARN and passes by default | That the card is not needed |
| Strict gate | `python3 scripts/model_release.py assets/examples/release-no-card.yaml --strict` | The missing-card WARN fails the gate | That every warning is a defect |
| JSON contract | `python3 scripts/model_release.py PATH --json` | CI can read `schema_version`, `tool`, `ok`, `metrics` and `approvals` | The quality of the evidence |

## Checklist

- [ ] Model version is immutable SemVer and differs from the rollback version.
- [ ] Model, data and rollback checksums are 64-hex values.
- [ ] Dataset, snapshot and lineage path point to the reviewed data.
- [ ] Evaluation suite, run id and evidence path are present.
- [ ] Every metric value meets the minimum written in the manifest.
- [ ] A model-owner and a distinct reviewer approved with real dates.
- [ ] The model card states intended use, evaluation and limitations.
- [ ] The previous version can be restored with its own checksum.

## Sharp edges

- **A checksum is not a signature.** It identifies the artifact; registry signing and access control
  are separate.
- **A snapshot name is not lineage.** The lineage file should show where the data came from and how
  it was transformed.
- **Metric minima are local.** The manifest owns the number; this tool does not add a default.
- **The model card is policy.** Missing it is a WARN by default and a failure under `--strict`.
- **Two approvals are policy.** The tool requires a model-owner and a reviewer with distinct names;
  a standard may require different roles.
- **Rollback needs a real artifact.** A version string without its checksum is not a rollback plan.
- **Technical debt is lifecycle debt.** Undeclared data dependencies and configuration drift are
  exactly what the lineage and checksum fields make visible.

## Related skills

- `devops-cicd` — release pipelines and deployment controls.
- `devops-delivery-metrics` — delivery performance around the release.
- `ai-application-security` — model and agent security boundaries.
- `software-supply-chain` — signing, provenance and SBOM.
- `foundry-observability` — post-release drift and quality signals.
- `foundry-evaluation` — evaluation suites and metrics behind the gate.
- `test-architecture` — repeatable evaluation and regression tests.
- `software-lifecycle` — how the model lifecycle fits the software lifecycle.

## Reference files

| File | Read it when |
|---|---|
| [references/release-evidence.md](references/release-evidence.md) | You need the manifest field rules, model-card policy or the NIST/model-card/technical-debt rationale |

## Sources

- [NIST AI Risk Management Framework](https://www.nist.gov/itl/ai-risk-management-framework): the
  voluntary AI RMF 1.0 is “a set of guidelines for voluntary use” and is organised around the
  Govern, Map, Measure and Manage functions.
- [Model Cards for Model Reporting](https://arxiv.org/abs/1810.03993): the authors “recommend that
  released models be accompanied by documentation detailing their performance characteristics” and
  propose model cards as short documents with benchmarked evaluation.
- [Hidden Technical Debt in Machine Learning Systems](https://papers.nips.cc/paper_files/paper/2015/hash/86df7dcfd896fcaf2674f757a2463eba-Abstract.html):
  “it is common to incur massive ongoing maintenance costs in real-world ML systems,” including
  boundary erosion, entanglement, hidden feedback loops, undeclared consumers, data dependencies and
  configuration issues.
