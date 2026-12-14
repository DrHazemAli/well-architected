# Sagas: coordinating work across services

A saga keeps data consistent across services that each own their database. It splits a business
transaction into local transactions; each commits in its own service and triggers the next step.
When a step fails, compensating transactions undo the earlier steps.

## Step types

| Type | Meaning | Design rule |
|------|---------|-------------|
| Compensable | Can be undone by a semantic opposite (release stock, refund) | Write the compensation at the same time as the step |
| Pivot | Point of no return; after it succeeds, the saga must complete | Put irreversible actions here or after it |
| Retryable | Follows the pivot; guaranteed to succeed eventually | Must be idempotent; retry until done |

Order the steps so that compensable steps come first, then the pivot, then retryable steps.
Example for an order:

```text
1. Create order (PENDING)         compensable  -> cancel order
2. Reserve stock                  compensable  -> release stock
3. Authorise payment              compensable  -> void authorisation
4. Capture payment                PIVOT
5. Mark order CONFIRMED           retryable
6. Request shipment               retryable
7. Send confirmation email        retryable (after the pivot, so never needs undoing)
```

## Choreography vs orchestration

| Aspect | Choreography | Orchestration |
|--------|--------------|---------------|
| Control | Each service reacts to events and emits its own | A central orchestrator sends commands and tracks state |
| Good for | Few services, simple and stable flows | Complex flows, branching, timeouts, frequent change |
| Strengths | No extra service; no central point of failure | Explicit flow; avoids cyclic dependencies; simpler participants |
| Weaknesses | Hard to follow as steps grow; risk of cycles; integration tests need all services | Orchestrator to build and run; can become a single point of failure |

Decision rule: start with choreography for two or three participants. Move to orchestration when
you need timeouts, human approval, conditional branches, or when nobody can describe the flow
from the code.

### Orchestrator sketch (state machine)

```python
from enum import Enum

class State(Enum):
    STARTED = "STARTED"
    STOCK_RESERVED = "STOCK_RESERVED"
    PAYMENT_AUTHORISED = "PAYMENT_AUTHORISED"
    CAPTURED = "CAPTURED"            # pivot passed
    COMPLETED = "COMPLETED"
    COMPENSATING = "COMPENSATING"
    FAILED = "FAILED"

# Each handler runs on a reply message; state is persisted with the saga ID
# (and an inbox record) in one transaction, then the next command goes out via the outbox.
TRANSITIONS = {
    (State.STARTED, "StockReserved"): (State.STOCK_RESERVED, "AuthorisePayment"),
    (State.STOCK_RESERVED, "PaymentAuthorised"): (State.PAYMENT_AUTHORISED, "CapturePayment"),
    (State.PAYMENT_AUTHORISED, "PaymentCaptured"): (State.CAPTURED, "ConfirmOrder"),
    (State.CAPTURED, "OrderConfirmed"): (State.COMPLETED, None),
}
COMPENSATIONS = {   # failure reply -> commands to undo completed compensable steps
    (State.STARTED, "StockUnavailable"): ["CancelOrder"],
    (State.STOCK_RESERVED, "PaymentDeclined"): ["ReleaseStock", "CancelOrder"],
    (State.PAYMENT_AUTHORISED, "CaptureFailed"): ["VoidAuthorisation", "ReleaseStock", "CancelOrder"],
}

def on_reply(saga, reply_type: str, send_command) -> None:
    key = (saga.state, reply_type)
    if key in TRANSITIONS:
        saga.state, next_command = TRANSITIONS[key]
        if next_command:
            send_command(next_command, saga_id=saga.id)
    elif key in COMPENSATIONS:
        saga.state = State.COMPENSATING
        for command in COMPENSATIONS[key]:
            send_command(command, saga_id=saga.id)
    else:
        # duplicate or late reply: ignore if already handled, otherwise alert
        pass
```

Persist saga state durably, give each saga an ID that is the correlation ID of every message,
and add timeouts (a scheduled message or timer) for steps that may never reply. On Azure, Logic Apps
(workflow orchestration) or Azure Functions can host orchestrations; see `azure-messaging-integration` for choices.

## Isolation anomalies and countermeasures

Sagas have no isolation between them, so concurrent sagas can cause:

- **Lost updates** — one saga overwrites another's change.
- **Dirty reads** — a saga reads data another saga changed but may still compensate.
- **Fuzzy (non-repeatable) reads** — two steps of one saga see different values.

Countermeasures:

| Countermeasure | How |
|----------------|-----|
| Semantic lock | Application-level flag such as `status = PENDING`; other sagas treat the record as in progress |
| Commutative updates | Design updates to give the same result in any order (add/subtract amounts rather than set) |
| Pessimistic view | Reorder steps so updates happen in retryable steps after the pivot, which never compensate |
| Reread value | Check the record has not changed before updating; restart the saga if it has |
| Version file | Record operations on a record and apply them in the right order |
| By value / risk-based | Use sagas for low-risk changes and stronger mechanisms for high-risk ones |

## When not to use a saga

- The steps are tightly coupled and belong in one service and one database: merge them.
- Compensation would need to happen in earlier participants in ways they cannot support.
- The workflow has cyclic dependencies between participants.

## Checklist

- [ ] Every compensable step has a written, tested compensation.
- [ ] The pivot is identified; irreversible actions (emails, external payments) are at or after it.
- [ ] Every step and compensation is idempotent.
- [ ] Saga state and outgoing commands are persisted atomically (outbox).
- [ ] Timeouts exist for every step that waits on another service.
- [ ] Compensation failures alert a human; there is a manual repair runbook.
- [ ] The saga ID is the correlation ID across all messages and logs.
- [ ] A dashboard shows sagas by state, age and failure reason.
