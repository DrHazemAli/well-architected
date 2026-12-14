# Model release evidence

This reference explains the manifest fields, the evidence rules and the policy choices in
`scripts/model_release.py`. It separates a standard recommendation from this skill's release policy.

## Lifecycle frame

NIST AI RMF 1.0 is a voluntary framework organised around the Govern, Map, Measure and Manage
functions. This skill uses that frame as a checklist, not as a certification claim:

| Function | Release question |
|---|---|
| Govern | Who owns the model and who independently approved this release? |
| Map | Which dataset, snapshot and lineage produced this version? |
| Measure | Which evaluation suite ran, and did each metric meet its manifest minimum? |
| Manage | What is the rollback target, and is it a different immutable version? |

A model card is recommended documentation of a model's intended use, performance characteristics and
limitations. **This skill's policy** is stronger: every release manifest should set
`model.model_card`. A missing card is a WARN by default and a failure under `--strict`.

**This skill's policy** also requires two distinct approvals: one `model-owner` and one `reviewer`.
That is a release-control choice, not a claim that a standard mandates exactly two people.

## Manifest shape

```yaml
model:
  name: fraud-scorer
  version: 2.3.0
  registry: registry.example.com/models/fraud-scorer
  sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  model_card: evidence-model-card.md
data:
  dataset: transactions
  snapshot: "2026-01-15"
  sha256: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  lineage: evidence-lineage.json
evaluation:
  suite: offline-fraud-v2
  run_id: eval-2026-02-01
  evidence: evidence-lineage.json
  metrics:
    - {name: auc, value: 0.93, min: 0.90}
    - {name: recall_at_fpr, value: 0.71, min: 0.70}
approvals:
  - {role: model-owner, name: Ada Lovelace, date: "2026-02-02"}
  - {role: reviewer, name: Grace Hopper, date: "2026-02-03"}
rollback:
  target_version: 2.2.0
  sha256: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
```

## Field rules

| Area | Rule |
|---|---|
| Version | Immutable SemVer such as `2.3.0` or `v2.3.0`; `latest`, `current`, `head`, `main`, `master`, `stable`, `snapshot`, `nightly` and `dev` are rejected |
| Checksums | Model, data and rollback `sha256` are exactly 64 hexadecimal characters |
| Registry | Non-empty registry location |
| Model card | Missing card is a WARN; a declared path that does not exist is a FAIL |
| Data | Dataset, snapshot and lineage are required; the lineage path must exist |
| Evaluation | Suite, run id and evidence path are required; the evidence path must exist |
| Metrics | Non-empty list; each metric has a numeric `value` and `min`; value must be >= min; names are unique |
| Approvals | One model-owner and one reviewer, distinct names, real `YYYY-MM-DD` dates |
| Rollback | A different valid version and a 64-hex sha256 |

Metric minima come from the manifest. The script does not add a default AUC, recall, latency or
error-rate threshold. A release can only fail a metric gate the author wrote down.

## Why lineage and technical debt matter

Hidden Technical Debt in Machine Learning Systems describes ML-specific maintenance risks including
boundary erosion, entanglement, hidden feedback loops, undeclared consumers, data dependencies and
configuration issues. The manifest records the data snapshot, the lineage path, the evaluation run
and the exact artifact checksum for the same reason: a model version without its data and
configuration evidence is not reproducible.

The checksum is not a signature and does not prove provenance by itself. It makes the reviewed
artifact unambiguous. Pair it with the registry's signing and access controls where those exist.

## Status and severity

- FAIL findings mean the release manifest is not ready.
- `missing-model-card` is the only WARN. With no strict flag the report is PASS with a visible WARN;
  with `--strict` it is a failure.
- `--report` is a diagnostic mode: it prints RESULT and exits 0 even when findings exist.
- Malformed YAML, a missing file or an unreadable file exits 2.

## Review questions

1. Is the version immutable and different from the rollback target?
2. Do the model, data and rollback checksums match the reviewed artifacts?
3. Does the lineage path point to the actual snapshot?
4. Did every metric meet the minimum recorded in the manifest?
5. Are the model owner and reviewer different people with real approval dates?
6. Is the model card present and does it state intended use and limitations?
7. Can the previous version be restored with its own checksum?
