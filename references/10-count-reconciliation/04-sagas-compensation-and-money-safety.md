---
title: Sagas, Compensation and Money Safety
folder: 10-count-reconciliation
order: 4
sources_verified: 2026-12-14
---

# Sagas, Compensation and Money Safety

When one business transaction spans several services, replace the distributed transaction with a saga: an explicit sequence of local transactions, each with a defined compensating action, and a durable record of where the sequence got to.

> **The principle I use here.** A saga is a recovery plan with a business meaning. Every step needs a compensation and an owner. See [Recovery rehearsal and resumption](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/mission-critical-systems/05-recovery-rehearsal-and-resumption.md).

## The pattern

A saga is a sequence of local transactions where each step publishes an event or message that triggers the next, and failures are handled by compensating transactions that undo the completed steps. Two coordination styles:

| Style | How | Trade |
|---|---|---|
| Orchestration | A coordinator (state machine or workflow) calls each step and decides what to do on failure | Explicit and debuggable; the coordinator is a component to own |
| Choreography | Each service listens for events and reacts | No central component; the flow is emergent and harder to see |

Microsoft's saga reference architecture documents both, and the practical advice for money-bearing flows is orchestration: a payment flow with four steps and three failure paths needs a place where the state is visible.

## Compensation, not rollback

A compensating transaction semantically undoes a completed step, but the world has moved: the stock was reserved, the email was sent, the card was authorised. Compensation therefore has to be designed per step:

| Step | Compensation | Notes |
|---|---|---|
| Reserve stock | Release reservation | Idempotent by reservation id |
| Authorise card | Void authorisation | Must run before capture; after capture it is a refund |
| Capture payment | Refund | Visible to the customer, so it needs a reason and a timeline |
| Create shipment | Cancel shipment | Only valid before handover |

Two rules worth enforcing: compensation must be idempotent, and compensation must be recorded in the ledger as its own entry, never as a deletion of the original.

## Semantic locks and isolation

Because a saga exposes intermediate state, other transactions can observe it. The documented mitigation is a semantic lock: a flag or status that marks the record as in-progress and makes other operations wait or fail cleanly (`PENDING`, `RESERVED`). The lock is released by the saga's completion or compensation. Without it, a second saga can act on half-finished work, which is how double bookings and double payments happen.

## Durable saga state

The coordinator's state must survive crashes: persist the current step, the inputs, the attempt count and the deadline. On restart, resume from the persisted step. An in-memory saga that loses its place on deploy will strand payments in an unknown state, and the reconciliation job will find them weeks later.

## Timeouts and the manual queue

Every step needs a deadline, and every expired step needs an owner. The documented shape:

1. Step times out, saga marks the step as failed-unknown.
2. Saga queries the step's status where the step is queryable (payment provider status endpoint).
3. If status is unknowable, the saga moves to a manual intervention queue with the full context.
4. A human resolves it, and the resolution is recorded as an event, so the saga and the ledger agree.

A saga design without a manual queue assumes every external system is queryable and truthful. That assumption fails at the worst possible time.

## Testing a saga

- Each step fails in isolation, compensation runs, final state is consistent.
- Compensation itself fails: the manual queue receives the case with context.
- Duplicate messages for the same step: the step is applied once.
- Coordinator restarts mid-saga: the saga resumes at the right step.
- Timeout expiry during normal operation: no false manual cases.

## Sources

- [Saga pattern](https://microservices.io/patterns/data/saga.html), microservices.io. Supports: definition, orchestration versus choreography, compensation.
- [Saga distributed transactions pattern](https://learn.microsoft.com/en-us/azure/architecture/reference-architectures/saga/saga), Microsoft. Supports: coordination styles and design considerations.
- [Compensating Transaction pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/compensating-transaction), Microsoft. Supports: compensation semantics.
- [Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html), microservices.io. Supports: reliable step-to-step messaging.
- [Idempotent requests](https://docs.stripe.com/api/idempotent_requests), Stripe. Supports: idempotency for payment steps.

## Related

- [02-double-entry-ledgers-and-invariants.md](02-double-entry-ledgers-and-invariants.md)
- [03-reconciliation-design-and-drift-detection.md](03-reconciliation-design-and-drift-detection.md)
- [../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md](../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md)

## Related skills

- [`reliable-messaging`](../../skills/software-design/reliable-messaging/SKILL.md)
- [`consistency-models`](../../skills/software-design/consistency-models/SKILL.md)
- [`e-commerce`](../../skills/domain-applications/e-commerce/SKILL.md)
- [`event-driven-architecture`](../../skills/software-design/event-driven-architecture/SKILL.md)
