# Commit-Wait, Fail-Closed Policy and Trace Checks

## Interval arithmetic

Let an event's bounded time be `[earliest, latest]` and let epsilon be the half-width:

```text
width = latest - earliest
epsilon = width / 2
```

A point timestamp chosen inside the interval is not exact. To order event A before event B from
intervals alone, require `latest_a < earliest_b`. If intervals overlap, no caller can infer order
from wall-clock values; use a sequencer or wait out the uncertainty.

## Commit-wait

Spanner's external-consistency rule is: assign a commit timestamp `s`, wait until the clock's
`earliest` is greater than `s`, then make the commit visible.

| Commit timestamp | Minimum wait from interval width | Notes |
|---|---|---|
| `latest` | `width` milliseconds (for width in microseconds) | Conservative; about `2ε` |
| `midpoint` | `width / 2` milliseconds | About `ε`; relies on midpoint being within the interval |

If replication overlaps the wait, added end-to-end latency can be less than the wait itself. The
deterministic contract still requires `commit_wait.max_wait_ms` to cover the full interval-width
required for the chosen timestamp; it does not accept an unproven overlap discount.

## Fail-closed state machine

```text
sample = read_interval_and_state()
if sample.state not in trusted_states: reject retryably
if sample.sync_age_ms > max_sync_age_ms: reject retryably
if sample.width_us > 2 * max_clock_error_us: reject retryably
if not interval.contains_estimated_now: reject retryably
accept sample for bounded-time decisions
```

Runtime behavior on `unknown`, `disrupted`, `unsynchronized`, stale samples, leap events in an
unhandled mode and source loss must return a retryable error. Do not fall back to `time.time()`.

## HLC checks

For HLC, check causality rather than pretending it is UTC:

1. Receive/send events carry `(physical, logical)`.
2. After a causal predecessor, the next HLC must be lexicographically greater.
3. Keep HLC scope causal unless a separate bounded clock and commit-wait prove real-time ordering.
4. Never compare HLC to a wall-clock commit timestamp as if it were a bounded UTC interval.

## Trace record schema

`scripts/clock_trace.py` accepts JSONL lines with:

```json
{"event_id": "e1", "state": "synchronized", "interval": [1000, 2000], "sync_age_ms": 100}
```

Optional fields: `commit_ts`, `visible_after`, `earliest_at_visibility`, `before` (another
interval for an ordering claim), `claims_order`, `hlc` (`{"physical": 100, "logical": 1}`) and
`after_event` (an earlier event id for HLC causality). `--max-width-ns` and `--max-sync-age-ms`
set trace freshness limits.

Findings point at `event:<id>.<field>` and use rules `invalid-interval`, `fail-closed-clock`,
`stale-interval`, `commit-wait-violation`, `interval-order-uncertain` and `hlc-causality`.

## Review questions

- Is the clock bound measured or merely asserted?
- Does the bound include hardware/PTP error and drift over the maximum sync age?
- Is the commit timestamp `latest` or `midpoint`, and does the wait match the interval width?
- What happens on source loss, clock step, leap second, holdover and failover?
- Is HLC being sold as real-time ordering without a bounded clock?
- Are the trace and runtime tests capturing the failure cases, not only happy paths?
