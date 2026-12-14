---
title: Reconciliation Design and Drift Detection
folder: 10-count-reconciliation
order: 3
sources_verified: 2026-12-14
---

# Reconciliation Design and Drift Detection

Reconciliation is a scheduled, evidence-producing comparison between two records of the same fact, with a defined tolerance, an unmatched queue and a repair procedure that leaves an audit trail.

> **The principle I use here.** Drift is found by comparing evidence, not by trusting one side. Reconciliation is a control, not a report. See [Causal observability and trace evidence](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/reliability-and-operations/02-causal-observability-and-trace-evidence.md).

The repair options and the order they are applied in are design judgement. The mechanics they rest on, matching, immutable ledger entries and alerting, come from the sources cited at the end.

## Define the comparison before writing code

For each reconciled fact, write five lines:

```
Fact:            captured payment for order
Source A:        ledger entries (authoritative for our books)
Source B:        provider settlement report (authoritative for cash)
Key:             provider reference
Amount:          minor units, same currency
Tolerance:       zero for amount; 24h for timing
Schedule:        hourly intraday, daily close, monthly statement
```

Without the key and the tolerance, every mismatch becomes an argument. With them, a mismatch is a ticket.

## Matching

- **Exact key match** first: provider reference, idempotency key, invoice number.
- **Composite fallback** when keys are missing: amount, currency, date window and customer, flagged as a lower-confidence match for review.
- **Fuzzy matches never auto-resolve.** They go to a queue with the candidate pair, not into an automatic adjustment.

The three-way match, familiar from procurement, generalises well: order (what was requested), fulfilment (what was delivered), settlement (what was paid). Each pair can disagree independently, and naming which pair broke is most of the diagnosis.

## Drift detection for derived numbers

Derived counters and aggregates need a cheaper, continuous check than a full reconciliation:

| Check | Frequency | Cost |
|---|---|---|
| Constraint check (no negative stock, balance equals sum of entries) | Continuous, in the write path | Nearly free |
| Sample recomputation (1,000 entities) | Hourly | Cheap |
| Full recomputation | Nightly or weekly | Expensive, run on a replica |
| External statement comparison | Per provider cycle | External dependency |

Alert on the first mismatch for money-bearing data, and on a trend for non-financial counters. A counter that is 0.5 percent wrong every day is a design defect, not a rounding issue.

## The repair paths, ranked

1. **Rebuild the derived value from the source.** Correct, cheap and safe. Use it for caches, projections and aggregates.
2. **Post a correcting entry.** Correct and auditable for ledgers. The entry references the original and the reason.
3. **Manual adjustment with approval.** Sometimes unavoidable, for example when the provider's record is the only evidence. Requires a named approver, a reason code and a report line.
4. **Edit the original record.** Almost never. It destroys the audit trail and hides the defect that caused the drift.

Rank the repair path in the runbook so that whoever is on call at 2am does not improvise.

## Metrics worth publishing

- **Mismatch count and value at risk**, by source and by age bucket.
- **Time to detection** and **time to repair** per class of mismatch.
- **Unmatched aging**: anything older than two cycles is escalated, not queued.
- **Reconciliation coverage**: percentage of transactions that appear in both sources, which should trend to 100 percent.

Publish them where the finance team can see them. Reconciliation is a shared control, not an engineering chore.

## Operational safety

- Run comparisons against a read replica, in batches, with rate limits, so the job does not become the incident.
- Make the job idempotent and resumable: it will be interrupted.
- Version the matching rules, and record which rule version produced each result, so a rule change is distinguishable from a real drift.
- Keep the evidence: store the compared extracts for the audit retention period, with the key and the outcome.

## Sources

- [TigerBeetle documentation](https://docs.tigerbeetle.com/). Supports: ledger-level invariants to reconcile against.
- [Compensating Transaction pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/compensating-transaction), Microsoft. Supports: correcting entries as the repair mechanism.
- [Saga pattern](https://learn.microsoft.com/en-us/azure/architecture/reference-architectures/saga/saga), Microsoft. Supports: failure handling across steps.
- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: derived values and rebuild.
- [Designing Data-Intensive Applications](https://dataintensive.net/), Kleppmann. Supports: consistency and convergence reasoning.

## Related

- [02-double-entry-ledgers-and-invariants.md](02-double-entry-ledgers-and-invariants.md)
- [../08-cqrs-read-models/03-consistency-rebuild-and-backfill.md](../08-cqrs-read-models/03-consistency-rebuild-and-backfill.md)
- [../13-reliability-and-observability/01-slos-error-budgets-and-alerting.md](../13-reliability-and-observability/01-slos-error-budgets-and-alerting.md)

## Related skills

- [`cqrs-read-models`](../../skills/software-design/cqrs-read-models/SKILL.md)
- [`live-db-deleted-rows-recovery`](../../skills/data-recovery/live-db-deleted-rows-recovery/SKILL.md)
- [`observability-engineering`](../../skills/software-engineering/observability-engineering/SKILL.md)
- [`data-access-patterns`](../../skills/software-engineering/data-access-patterns/SKILL.md)
