---
name: bounded-uncertainty-clock
description: >-
  Designs and checks bounded-uncertainty clocks for distributed transactions: TrueTime-style
  [earliest, latest] intervals, uncertainty and drift budgets, commit-wait for external
  consistency, fail-closed sync states, PTP/NTP/chrony root delay and dispersion, AWS Time
  Sync/ClockBound-style error bounds and HLC as a causality-preserving fallback, with
  deterministic interval, commit-wait and trace checks. Use when the user asks about TrueTime,
  commit-wait, clock uncertainty, clock error bounds, clock skew, PTP/NTP/chrony accuracy,
  ClockBound, hybrid logical clocks or whether timestamps are safe to order events across nodes.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  author_github: "DrHazemAli"
  tags: "bounded uncertainty clock, truetime, commit-wait, clock error bound, clock uncertainty, clock skew, ptp, ntp, chrony, clockbound, hybrid logical clock, hlc, external consistency"
---

# Bounded-Uncertainty Clock

A readable wall clock is not a correctness mechanism. Across machines, "now" is an interval whose
width depends on synchronization quality, drift, holdover and failure state. This skill turns that
interval into an explicit contract: `[earliest, latest]`, an error budget, fail-closed sync states
and commit-wait arithmetic. It does not replace choosing a consistency model, quorum or consensus
protocol; it supplies the physical-time bound those mechanisms can use.

## When to use

- A design needs external consistency or real-time ordering across shards or regions.
- You need TrueTime-style intervals, commit-wait, error bounds or clock-uncertainty budgets.
- You are using NTP, chrony, PTP/IEEE 1588, AWS Time Sync or ClockBound and need to state what
  the timestamps actually guarantee.
- A service uses hybrid logical clocks (HLC) and you need to separate causality from bounded
  real-time ordering.
- A review needs to reject unsafe clock assumptions: trusting `unknown`/`disrupted`, waiting `ε`
  when `latest` requires `2ε`, ignoring PTP hardware bounds, or mixing leap-smear bases.

## When not to use

- Selecting linearizability, serializability, bounded staleness or eventual consistency: use
  `consistency-models`.
- Quorum overlap, Raft/Paxos, leases, fencing or general logical clocks: use
  `distributed-systems-fundamentals`.
- Installing or operating NTP/PTP servers on a network: use the platform/network runbooks.
- Measuring latency or setting SLOs: use `performance-engineering` and `observability-engineering`.
- Designing a full durable realtime data plane around these guarantees: use
  `rt-massive-durable-dataplane` with this skill as a prerequisite.

## Core principles

1. **A timestamp is an interval, not a point.** Represent it as `[earliest, latest]` in one
   explicit time base. Define epsilon as the half-width: `ε = (latest - earliest) / 2`.
2. **Bounds must cover the real error sources.** Include source synchronization error, system
   clock offset, drift over the maximum sync age and holdover. For chrony, its tracking bound is
   `|system_time_offset| + root_dispersion + 0.5 * root_delay`, assuming the stratum-1 source is
   correct. For PTP hardware clocks, account for the hardware/PHC timestamp error explicitly.
3. **Fail closed on untrusted states.** Unknown, disrupted, unsynchronized or stale clocks must
   not certify commits or ordering claims. Decide the allowed trusted-state set and enforce it at
   runtime, not only in a design document.
4. **Commit-wait is arithmetic.** If `commit_ts` is chosen as `latest`, visibility must wait until
   the current interval's `earliest` is greater than `commit_ts` — roughly one interval width
   (`2ε`) unless replication already overlapped the wait. If `commit_ts` is the midpoint, the
   minimum is about `ε`. Never claim a universal fixed wait such as "7 ms".
5. **HLC is causal, not bounded UTC.** HLC preserves happens-before and can stay close to physical
   time, but it is not a bounded-uncertainty interval and does not provide external consistency by
   itself.
6. **No global clock guarantees by naming.** "TrueTime" is Google's Spanner system and API.
   "TrueClock" names a third-party bounded-timestamp library, not a standard. State the measured
   bound and failure detection your system actually provides.
7. **Overlap means uncertainty.** If two intervals overlap (`latest_a >= earliest_b`), their
   wall-clock timestamps alone do not prove `a` happened before `b`; use a protocol order or wait
   out the overlap.

## Workflow

1. **Choose the time base.** State whether ordering uses a bounded absolute time base, a protocol
   sequencer, or causal metadata. Do not mix leap-smear and non-smear sources silently.
2. **Declare sources and bounds.** List each source (`ptp`, `chrony`, `ntp`, `clockbound`,
   `aws-time-sync`, `truetime-style`, `hlc`, `monotonic`), its error bound and whether hardware
   bounds are accounted for.
3. **Set policy.** Pick trusted states, fail-closed behavior, `max_sync_age_ms`, `drift_ppm`,
   `max_clock_error_us`, `base_error_us`, `interval_width_us`, leap-second handling and a
   monotonic clock requirement for local elapsed time.
4. **Compute and check.** Run `scripts/clock_contract.py` on the manifest. Confirm worst-case
   error fits the half-width budget and the interval width covers `2 * max_clock_error_us`.
5. **Choose the commit timestamp and wait.** Prefer `latest` for cross-shard external visibility;
   set `max_wait_ms` at least the interval width in ms for `latest`, or half for `midpoint`.
   Overlap replication when possible, but do not subtract an unproven overlap from the bound
   without saying so.
6. **Instrument events.** Emit the interval, sync state and sync age with order-sensitive events;
   check captured traces with `scripts/clock_trace.py`.
7. **Fail closed.** On stale, missing, disrupted or unknown clock status, reject cross-shard
   ordering/visibility claims with a retryable error; never fall back to bare wall time.
8. **Test boundary conditions.** Include clock steps, leap handling, holdover drift, overlapping
   intervals, source loss and node failover in tests. Record runtime evidence separately from the
   deterministic contract check.

## Decision guide

| Situation | Recommended mechanism | Why |
|---|---|---|
| Two events have parallel start/stop points | Bounded interval or protocol order | Wall time cannot order concurrent events |
| Cross-shard transaction needs real-time order | Bounded interval + `latest` timestamp + commit-wait | Ensures visibility only after the interval passes |
| Single-shard ordering only | Shard log sequence | No physical clock or global consensus needed |
| Causal ordering and snapshots | HLC plus logical metadata | HLC captures happens-before without claiming bounded UTC |
| PTP is the source | Include PHC/NIC error bound | NTP-style root dispersion does not include PTP hardware error |
| NTP/chrony accuracy needed | Track root delay/dispersion, offset and drift | Bound grows with sync age; NTP cannot know true accuracy |
| Clock status is unknown/disrupted | Fail closed with retryable error | A possibly wrong timestamp can violate visibility order |
| Waiting on commit visibility | Check `now.earliest > commit_ts` | A point timestamp can be ahead of real time by half the interval |

## Examples

Valid contract:

```yaml
schema_version: 1
name: orders-clock
sources:
  - type: ptp
    phc_error_bound_us: 1.0
  - type: chrony
    system_time_offset_us: 0.2
    root_delay_us: 2.0
    root_dispersion_us: 0.5
sync_policy:
  trusted_states: [synchronized, free_running]
  fail_closed: true
  max_sync_age_ms: 1000
  max_clock_error_us: 500
  drift_ppm: 15
  base_error_us: 100
  interval_width_us: 1000
  leap_handling: slew
  monotonic_required: true
commit_wait:
  timestamp: latest
  max_wait_ms: 1.0
hlc:
  enabled: true
  causal_only: true
  claims_external_consistency: false
```

Commit-wait pseudocode:

```python
def wait_until_visible(clock, commit_ts):
    while True:
        interval = clock.now()
        if interval.state in ("unknown", "disrupted", "unsynchronized"):
            raise Retryable("CLOCK_UNTRUSTED")
        if interval.earliest > commit_ts:
            return
        clock.wait_until_next_sample_or_bound()
```

Commands:

```bash
python3 scripts/clock_contract.py assets/examples/contract-valid.yaml
python3 scripts/clock_trace.py assets/examples/trace-valid.jsonl \
  --max-width-ns 1000 --max-sync-age-ms 1000
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Clock contract | `python3 tools/repo/run_checks.py --only bounded-uncertainty-clock` | Manifest satisfies trusted-state, error/drift, source-bound, interval-width, PTP and commit-wait arithmetic rules; invalid schema exits 2 | That the real source reports honest or current bounds |
| Clock trace | `python3 scripts/clock_trace.py TRACE.jsonl --max-width-ns N` | Captured events satisfy interval validity, fail-closed state use, commit-wait visibility, order-certainty and HLC causality rules | That the trace came from production or covers every path |
| Seeded defect | `python3 tools/repo/seed_benchmark.py --only clock-commit-wait-short --only clock-trace-bad-commit` | Short commit-wait and a too-early visibility event are detected with locators while clean fixtures pass | Runtime clock synchronization |
| Runtime proof | Sync-daemon telemetry and failover/step tests | Actual deployment bounds and fail-closed behavior | Formal proof of external consistency |

Limits: deterministic checks evaluate declared policy, arithmetic and captured traces. They do not
read PTP/NTP hardware, measure asymmetric network delay, detect a malicious clock source, or prove
that a distributed protocol uses the rule correctly at runtime.

## Checklist

- [ ] Every cross-shard ordering or visibility decision names its time base and consistency goal.
- [ ] Intervals are treated as intervals; epsilon is the half-width and width covers `2ε`.
- [ ] Error budget includes source offset, root delay/dispersion or PHC/PTP hardware error, and
      drift over the maximum sync age.
- [ ] Trusted states exclude unknown, disrupted and unsynchronized; failures fail closed.
- [ ] Leap handling and local `CLOCK_MONOTONIC` use are explicit.
- [ ] Commit timestamp is `latest` or `midpoint`, and the wait satisfies the interval-width rule.
- [ ] PTP hardware error bounds are accounted for and not assumed to be in NTP dispersion.
- [ ] HLC is labeled causal-only unless a separate bounded clock proves more.
- [ ] Runtime emits state, interval and sync age; traces and failover cases are tested.

## Sharp edges

- **`CLOCK_MONOTONIC` is not cross-host time.** It is host-local, can be adjusted by NTP slewing
  and does not run during suspend; its absolute values are not comparable between machines.
- **Root dispersion is not a universal bound.** It is a daemon estimate with limited resolution;
  asymmetric paths and source error can exceed it.
- **PTP does not automatically bound the system clock.** Hardware timestamping and PHC error must
  be passed through to the application; do not assume a daemon's NTP tracking fields include it.
- **Commit-wait overlaps replication in Spanner.** That hides latency; it does not let a system
  with no replication wait claim the same guarantee.
- **Leap seconds are not one problem.** Step, slew, smear and TAI choices change which events are
  ordered consistently; mixing bases creates apparent time travel.
- **A point timestamp from a bounded interval is still uncertain.** Choosing `latest` is
  conservative for a commit timestamp, but you still must wait out the interval before visibility.

## Related skills

- `distributed-systems-fundamentals` — logical clocks, quorums, consensus and failure domains.
- `consistency-models` — linearizability, serializability, external consistency and staleness.
- `rt-massive-durable-dataplane` — consumer of bounded-uncertainty commit-wait for shard fan-out.
- `observability-engineering` — export clock bound, sync age, state and commit-wait latency.
- `resilience-patterns` — retryable failure handling and backoff for clock-not-ready errors.
- `test-architecture` — hermetic clock fakes, clock-step/leap tests and failover simulations.
- `reliability-engineering` — operational SLOs and incident response for time-sync failures.

## Reference files

- [references/clock-sync-and-bounds.md](references/clock-sync-and-bounds.md) — TrueTime, NTP,
  chrony, PTP, ClockBound and HLC details with source limits.
- [references/commit-wait-and-hlc.md](references/commit-wait-and-hlc.md) — interval math, wait
  derivation, fail-closed state machine, review questions and trace schema.

## Sources

- [Google Cloud Spanner: TrueTime and external consistency](https://docs.cloud.google.com/spanner/docs/true-time-external-consistency) — bounded uncertainty, commit-wait and external consistency.
- [Google Cloud: Life of Spanner reads and writes](https://docs.cloud.google.com/spanner/docs/whitepapers/life-of-reads-and-writes) — replica commit and overlapping commit-wait.
- [Google Cloud: Strict serializability and external consistency in Spanner](https://cloud.google.com/blog/products/databases/strict-serializability-and-external-consistency-in-spanner) — `commit_ts := TT.now().latest`, wait for `earliest > commit_ts`, latency overlap.
- [Corbett et al., Spanner: Google's Globally-Distributed Database (OSDI 2012)](https://www.usenix.org/system/files/conference/osdi12/osdi12-final-16.pdf) — TrueTime API, `[earliest, latest]`, epsilon and commit-wait proof.
- [RFC 5905: Network Time Protocol Version 4](https://www.rfc-editor.org/rfc/rfc5905.html) — root delay, root dispersion, PHI and synchronization distance.
- [chrony FAQ](https://chrony-project.org/faq.html) — root distance, estimated maximum error and system clock offset.
- [chrony 4.8 chronyc manual](https://chrony-project.org/doc/4.8/chronyc.html) — tracking fields and error-bound formula.
- [AWS ClockBound concepts](https://aws.github.io/clock-bound/docs/concepts) — clock error bound, interval window and sync statuses.
- [AWS ClockBound cbctl](https://aws.github.io/clock-bound/docs/daemon/cbctl) — synchronized/free-running/disrupted/unknown behavior.
- [AWS EC2: Precision clock and time synchronization](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/set-time.html) — Amazon Time Sync, PTP and leap-smear caveats.
- [AWS EC2: Compare timestamps with ClockBound](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/compare-timestamps-with-clockbound.html) — PTP hardware error bound and `phc_error_bound`.
- [NIST: Introduction to IEEE 1588](https://www.nist.gov/el/intelligent-systems-division-73500/introduction-ieee-1588) and [IEEE 1588 terms](https://www.nist.gov/el/intelligent-systems-division-73500/meanings-common-terms-used-ieee-1588) — PTP scope and synchronized-clock definitions.
- [Linux clock_gettime(2)](https://man7.org/linux/man-pages/man3/clock_gettime.3.html) — `CLOCK_MONOTONIC`, `CLOCK_REALTIME` and clock adjustment semantics.
- [Kulkarni et al., Logical Physical Clocks and Consistent Snapshots in Globally Distributed Databases](https://cse.buffalo.edu/tech-reports/2014-04.pdf) — HLC combines physical and logical clocks for causality; not a bounded-UTC interval.
- [TrueClock](https://github.com/fabianlindfors/trueclock) — third-party Go library for bounded timestamps using Chrony; not an IETF/IEEE standard or Google TrueTime.
