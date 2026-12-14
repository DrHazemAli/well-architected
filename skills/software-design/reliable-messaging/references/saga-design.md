# Saga design

How to turn a multi-service business operation into a saga that `scripts/saga_check.py` accepts
and that behaves under failure.

## Classifying steps

| Question | Yes means |
|---|---|
| Can a business action undo this step's effect (cancel, release, refund, void)? | Compensable. Name the compensation and make it idempotent. |
| After this step succeeds, must the operation finish whatever happens? | Pivot. There is exactly one; it can be the last compensable step or the first retryable one. |
| Will this step eventually succeed if retried, and is a repeat harmless? | Retryable. Give it an idempotency key. |
| None of the above (cannot be undone, may fail permanently, not the pivot)? | Redesign: move it after the pivot and make it retryable, split it, or make it the pivot. |

Typical pivots: capturing a payment, issuing a ticket or licence, handing a parcel to a carrier,
submitting to an external authority. Typical mistakes: notifying the customer before the pivot,
and placing a compensable reservation after it.

## Orchestration or choreography

| Concern | Orchestration | Choreography |
|---|---|---|
| Where the flow lives | One orchestrator (workflow engine or state machine) | Spread across services' event handlers |
| Seeing a saga's state | Query the orchestrator | Correlate events from several services |
| Adding a step | Change the orchestrator | Change publishers and subscribers |
| Risks | The orchestrator is a component to run and scale | Cyclic dependencies between participants; hard to see the whole flow |

Both need the outbox for every message a participant sends and the inbox for every message it
receives.

## Isolation anomalies and countermeasures

Sagas commit each local transaction immediately, so other sagas can see intermediate state.

| Anomaly | What happens | Countermeasure |
|---|---|---|
| Lost update | One saga overwrites another's change | Semantic lock (PENDING status that other sagas respect), reread before update |
| Dirty read | A saga reads data another saga will compensate | Pessimistic view: do the risky updates in retryable steps after the pivot |
| Fuzzy (nonrepeatable) read | Two steps read different values of the same data | Reread values before updating and restart the step if they changed |
| Order-dependent updates | Interleaved sagas produce different results | Commutative updates (increment/decrement rather than set), or a version log that applies a record's operations in sequence |

## Compensation rules

- A compensation undoes the *effect*, not the database row: a refund, not a deleted payment.
- It may run in a different order from the forward steps (undo the most sensitive store first).
- It can fail: record progress, retry, and dead-letter with an alert when retries run out.
- It must be idempotent, because it will be retried.

## Failure points to test

| Crash or fault | Expected behaviour |
|---|---|
| After the state change commits, before the relay publishes | Relay publishes on restart (outbox) |
| After publishing, before marking the outbox row | Message published again; consumer ignores the duplicate (inbox) |
| After the consumer's effect, before the broker acknowledgement | Redelivery; inbox marker makes it a no-op |
| A step before the pivot fails | Completed compensable steps are compensated |
| A step after the pivot fails transiently | Retried until it succeeds |
| A message fails permanently | Dead-lettered with the reason; alert fires |
