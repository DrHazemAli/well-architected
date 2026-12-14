# Queueing math for capacity plans

The formulas behind `scripts/capacity_calc.py`, a worked example you can check by hand, and the
assumptions that limit them.

## Symbols

| Symbol | Meaning | Unit |
|---|---|---|
| λ | Arrival rate at peak | requests per second |
| S | Mean busy time of one worker per request (μ = 1/S is its service rate) | seconds |
| c | Workers serving one queue | count |
| k | Workers per instance | count |
| n | Instances | count |
| A = λS | Offered load: mean number of busy workers | erlangs |
| ρ = A / c | Utilisation of the workers | fraction |

## Formulas

- **Little's law.** L = λW: mean items in a stable system = arrival rate × mean time in the
  system. Applied to workers, the mean number busy is λS = A.
- **Stability.** A queue is stable only when ρ < 1, that is A < c. At ρ ≥ 1 the queue grows
  without bound, whatever the timeout settings.
- **Erlang C** (probability that an arrival must wait, M/M/c):

  ```text
  C(c, A) = [A^c / (c! (1 - ρ))] / [ Σ_{j=0}^{c-1} A^j / j!  +  A^c / (c! (1 - ρ)) ]
  ```

  The tool computes it through the Erlang B recursion, which avoids large factorials:
  `B(0) = 1`, `B(j) = A·B(j−1) / (j + A·B(j−1))`, then `C = c·B(c) / (c − A·(1 − B(c)))`.
- **Mean wait in queue.** A waiting request waits an exponential time with mean
  1 / (cμ − λ), so `Wq = C(c, A) / (cμ − λ) = C(c, A) · S / (c − A)`.
- **Mean response time.** `W = Wq + S`; mean requests in the system `L = λW`.

## Worked example (hand check)

λ = 100/s, S = 50 ms, c = 7 workers in one queue.

1. A = 100 × 0.050 = 5 erlangs; ρ = 5 / 7 = 0.714.
2. Σ_{j=0}^{6} 5^j / j! = 1 + 5 + 12.5 + 20.8333 + 26.0417 + 26.0417 + 21.7014 = 113.1181.
3. 5^7 / 7! = 78125 / 5040 = 15.5010; divided by (1 − ρ) = 2/7, that is × 3.5 = 54.2535.
4. C = 54.2535 / (113.1181 + 54.2535) = 54.2535 / 167.3715 = 0.3241.
5. Wq = 0.3241 × 50 ms / (7 − 5) = 8.10 ms; W = 58.10 ms; L = 100 × 0.05810 = 5.81.

`python3 scripts/capacity_calc.py --rate 100 --service-ms 50 --workers-per-instance 7 --instances 1`
prints the same numbers. For one worker (M/M/1) Erlang C reduces to C = ρ, a quick sanity check.

## Instance counts

- **Target utilisation:** `n = ceil(A / (k × target))`.
- **N+1:** `n + 1`, so one instance can crash or be drained during a deploy.
- **Zone loss:** with replicas spread evenly over `z` zones, the largest zone holds `ceil(n / z)`.
  The tool finds the smallest `n` with `(n − ceil(n / z)) × k × target ≥ A`.
- **Wait target:** the smallest `n` whose Erlang C mean wait, in the chosen queue model, is at
  most `max_wait_ms`.

## Queue models

| Model | When it fits | Effect |
|---|---|---|
| `per-instance` (default) | A load balancer sends each request to one instance, which queues it locally | Each instance is its own M/M/k queue with λ/n arrivals; waits are longer than with one shared queue |
| `shared` | Workers pull from one queue (a message queue with competing consumers) | One M/M/(n·k) queue; the most efficient pooling |

## Assumptions and limits

- **Poisson arrivals, exponential service, first come first served.** Real traffic is burstier
  and service times have long tails, so real waits are usually longer than Erlang C predicts.
  Use it to compare options and to see the shape of the curve, then confirm with a load test.
- **Steady state.** The formulas describe long-run averages at a constant rate, not the minutes
  after a spike or a failover.
- **Only workers are modelled.** Memory, connection pools, downstream rate limits and disk can
  saturate first.
- **Retries add load.** During failures, clients retry and raise λ; budget for it or cap retries.
