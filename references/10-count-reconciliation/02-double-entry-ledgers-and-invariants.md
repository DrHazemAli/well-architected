---
title: Double-Entry Ledgers and Invariants
folder: 10-count-reconciliation
order: 2
sources_verified: 2026-12-14
---

# Double-Entry Ledgers and Invariants

Record money as immutable entries that always balance to zero, derive every balance from them, and let the ledger, not the application, enforce that a movement cannot exist without a counter-movement.

> **The principle I use here.** Every movement has an equal and opposite entry. If the books can disagree with themselves, nothing else can be trusted. See [Contracts, invariants and state transitions](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/03-contracts-invariants-and-state-transitions.md).

## Why double entry

Single-entry accounting stores a balance and mutates it. Double-entry stores movements: each transfer debits one account and credits another, and the sum of debits equals the sum of credits for every transfer. The definition is standard: every transaction is recorded with equal and opposite entries, debits and credits, and the stated purpose is to keep the books accurate and to make errors or fraud detectable. Three properties follow from that shape, and they are why a ledger is built this way rather than around a stored balance:

1. **A movement cannot be created from nothing.** A credit needs a debit, so an erroneous balance implies a specific, findable entry pair.
2. **The total is checkable at any time.** Sum all entries by account, and the ledger total must be zero.
3. **Corrections are visible.** You do not edit history; you post a reversing entry, so the audit trail shows both the error and the fix.

TigerBeetle's project documentation describes this model directly: accounts and transfers with debit and credit primitives, and a pending amount tracked per account before a transfer is posted. It is a useful reference for how strict a ledger can be.

## The invariants to encode in the database

State them, then enforce them mechanically wherever possible:

| Invariant | Enforcement |
|---|---|
| Every transfer's debits equal its credits | Transactional insert of both legs, or a check constraint on the batch |
| Entries are immutable | No update or delete grants; corrections are new entries |
| A balance equals the sum of its entries | Never store the balance as the authority; derive it, or store it as a checked cache |
| A posting reference is unique | Unique index on the external reference, so a retried request cannot post twice |
| A closed period cannot change | Period close table plus a constraint rejecting entries dated into a closed period |
| Pending transfers must be posted or voided | Expiry job with an alert on aged pending items |

The unique index on the external reference is the single most valuable constraint in a payment system. It makes idempotency a property of the database rather than of the code path that happened to handle the retry.

## Accounts, balances and caching

Deriving a balance from entries is exact and slow. The documented compromise is a balance cache updated in the same transaction as the entries, plus a scheduled recomputation from entries. Then:

- The cache serves reads.
- The recomputation detects drift.
- The entries remain the only source of truth.

If the cache and the entries disagree, the entries win, always, and the repair is a cache rebuild rather than an entry edit. This is the same rule as any read model in [../08-cqrs-read-models/03-consistency-rebuild-and-backfill.md](../08-cqrs-read-models/03-consistency-rebuild-and-backfill.md).

## Posting discipline

- **One posting per business event.** A payment produces one transfer with a stable reference, not one per retry.
- **Two-phase where the outcome is uncertain.** Reserve (pending), then post on confirmation or void on failure. This is how you avoid "we took the money but the order failed" without holding a database lock across a network call.
- **Metadata for traceability.** Every entry carries the source system, the external reference, the actor and the correlation id.
- **No business logic in the ledger.** The ledger enforces balance and immutability; pricing, tax and eligibility belong upstream.

## Reconciliation is the proof

A ledger that balances internally can still disagree with the outside world: the provider says one thing, your entries say another. That comparison is a separate job, described in [03-reconciliation-design-and-drift-detection.md](03-reconciliation-design-and-drift-detection.md), and it is the only evidence that the ledger reflects reality rather than only reflecting itself.

## Sources

- [TigerBeetle repository and README](https://github.com/tigerbeetle/tigerbeetle), read 2026-12-14. Supports: accounts, transfers, debit and credit primitives, and the pending and posted amounts held per account. The project documentation site did not render for automated reading.
- [Double-entry bookkeeping](https://en.wikipedia.org/wiki/Double-entry_bookkeeping), Wikipedia, read 2026-12-14. Supports: equal and opposite entries for every transaction, the accounting equation, and the stated purpose of maintaining accuracy and detecting errors or fraud.
- [Idempotent requests](https://docs.stripe.com/api/idempotent_requests), Stripe. Supports: idempotency keys and stored responses for payment writes.
- [Event Sourcing](https://martinfowler.com/eaaDev/EventSourcing.html), Martin Fowler. Supports: immutable entries and derived state.
- [Compensating Transaction pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/compensating-transaction), Microsoft. Supports: correction by reversing entry.
- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: derived balances as read models.

## Related

- [01-consistency-models-for-counters-and-ledgers.md](01-consistency-models-for-counters-and-ledgers.md)
- [03-reconciliation-design-and-drift-detection.md](03-reconciliation-design-and-drift-detection.md)
- [04-sagas-compensation-and-money-safety.md](04-sagas-compensation-and-money-safety.md)

## Related skills

- [`data-design`](../../skills/software-design/data-design/SKILL.md)
- [`tactical-domain-modeling`](../../skills/software-design/tactical-domain-modeling/SKILL.md)
- [`e-commerce`](../../skills/domain-applications/e-commerce/SKILL.md)
- [`consistency-models`](../../skills/software-design/consistency-models/SKILL.md)
