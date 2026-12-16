# Clock Sync and Bounds

## What each source provides

| Source | What it gives you | What it does not give you |
|---|---|---|
| NTP (RFC 5905) | Root delay, root dispersion, offset and a synchronization distance estimate | A hard real-time bound, honest source verification or sub-millisecond guarantees by itself |
| chrony tracking | Offset, root delay, root dispersion, leap status and a formula-based error estimate | A bound that includes unaccounted PTP hardware error or asymmetric network delay |
| PTP / IEEE 1588 | Hardware-assisted synchronization with a specified uncertainty; PTP messages and PHC timestamps | Automatic application-visible error bound; the OS/daemon may not expose PHC error unless measured |
| AWS Time Sync / ClockBound | Time reference and a Clock Error Bound interval with sync status | Free pass for unknown/disrupted states; a universal constant deployment-wide bound |
| TrueTime | Google's bounded interval API inside Spanner infrastructure | A public cloud API or a guarantee you get by naming your clock "TrueTime" |
| HLC | Causality-preserving hybrid physical/logical timestamp | A bounded UTC interval or external consistency by itself |

## NTP and chrony

RFC 5905 defines dispersion and root delay; dispersion grows over time at PHI (typically 15 ppm)
when no fresh sample arrives. `chronyc tracking` reports fields including `system_time_offset`,
`root_delay`, `root_dispersion` and leap status. The chrony estimated maximum clock error is
commonly written as:

```text
bound_us = |system_time_offset_us| + root_dispersion_us + 0.5 * root_delay_us
```

That assumes the stratum-1 reference is correct and does not remove asymmetric-path error. Chrony
also notes that root fields have finite resolution and NTP cannot know true accuracy. The contract
therefore makes your declared `base_error_us` cover the source bound and adds drift over the
maximum sync age:

```text
worst_error_us = base_error_us + drift_ppm * max_sync_age_ms / 1000
```

The result must fit the allowed half-width `max_clock_error_us`. The interval width must cover
`2 * max_clock_error_us` because `[earliest, latest]` places the point time at the midpoint.

## PTP and hardware bounds

NIST describes IEEE 1588 / IEC 61588 as targeting sub-microsecond synchronization in suitable
measurement and control networks. That does not mean a Linux process receives an exact timestamp.
AWS EC2 documents that a direct PTP hardware clock can cause chrony to underestimate its error
bound because the PHC path does not provide an NTP-style error bound, so Nitro exposes
`phc_error_bound` (ns) via sysfs. A PTP-backed contract must either declare a hardware/PHC error
bound or explicitly record `hw_error_bound_accounted: true` with a measured source of that bound.

## ClockBound and status state

ClockBound publishes a Clock Error Bound and a window `[earliest, latest]`. Its documentation
identifies `Unknown` and `Disrupted` as untrusted states and explains that overlapping windows mean
ordering must not be assumed. Use a positive trusted-state list appropriate for the service; if
`FreeRunning` is allowed, bound holdover drift explicitly. Never allow `unknown`, `disrupted` or
`unsynchronized` to authorize commits or ordering claims.

## TrueTime, external consistency and failure

Spanner's TrueTime returns an interval with a bounded uncertainty and commits use commit-wait:
choose a commit timestamp and wait until the next `earliest` passes it before making the commit
visible. Google reports operational uncertainty figures (for example, 99th percentile below 1 ms
in a 2023 Cloud blog) as observations of its deployment, not as universal constants. A service
must measure its own bound, source health and drift, and fail closed when they are unavailable.

## HLC boundary

Kulkarni et al. define HLC to combine physical and logical clocks: it captures causality like a
logical clock, stays close to NTP time, fits the NTP 64-bit timestamp shape and masks NTP kinks
and uncertainty. That is useful for causal ordering and snapshots. It is not a bounded-uncertainty
interval, so it cannot certify that a real-time commit is externally ordered without a separate
bounded clock and commit-wait rule.

## Local monotonic time

`CLOCK_MONOTONIC` is host-local and not synchronized across machines. Linux documents that it is
affected by incremental NTP/adjtime adjustments and does not count suspend time. Use it for local
elapsed durations and timeouts, never by comparing absolute values across hosts or as an
end-to-end network deadline without an explicit budget.

## Sources

- [RFC 5905](https://www.rfc-editor.org/rfc/rfc5905.html)
- [chrony FAQ](https://chrony-project.org/faq.html) and [chronyc manual](https://chrony-project.org/doc/4.8/chronyc.html)
- [AWS ClockBound concepts](https://aws.github.io/clock-bound/docs/concepts) and [cbctl](https://aws.github.io/clock-bound/docs/daemon/cbctl)
- [AWS EC2 time synchronization](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/set-time.html) and [ClockBound comparison](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/compare-timestamps-with-clockbound.html)
- [NIST IEEE 1588 introduction](https://www.nist.gov/el/intelligent-systems-division-73500/introduction-ieee-1588)
- [Spanner TrueTime and external consistency](https://docs.cloud.google.com/spanner/docs/true-time-external-consistency) and [OSDI 2012 paper](https://www.usenix.org/system/files/conference/osdi12/osdi12-final-16.pdf)
- [Kulkarni et al., HLC](https://cse.buffalo.edu/tech-reports/2014-04.pdf)
- [Linux clock_gettime(2)](https://man7.org/linux/man-pages/man3/clock_gettime.3.html)
