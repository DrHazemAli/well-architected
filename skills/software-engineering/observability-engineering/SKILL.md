---
name: observability-engineering
description: >-
  Designs and reviews application telemetry: SLIs from user-visible symptoms, RED and USE metrics,
  Prometheus naming and label cardinality, structured JSON logs with W3C trace context, distributed
  tracing, OpenTelemetry semantic conventions, and alerts on symptoms rather than causes, with
  deterministic checks that estimate time-series counts per metric and validate JSON-lines logs
  (RFC 3339 timestamps, trace and span ids, credentials and personal data). Use when the user adds
  metrics, labels, logs or traces, asks about cardinality, "too many time series", log format,
  trace_id in logs, OpenTelemetry instrumentation, or noisy or missing alerts.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "observability, metrics, prometheus, cardinality, logging, structured logs, tracing, opentelemetry, w3c trace context, SLI, RED, USE, alerting"
---

# Observability Engineering

Telemetry exists to answer two questions during an incident: what is broken for users, and why.
Good telemetry measures user-visible symptoms (request rate, errors, latency) as metrics with a
small, fixed set of labels; writes structured logs that carry the trace id of the request that
produced them and nothing secret or personal; traces requests across services with one
propagated context; and pages a human only for symptoms that are urgent and actionable.

## When to use

- Adding or reviewing metrics, labels, histograms, dashboards or alert rules.
- Defining a log format or reviewing what the service logs.
- Adding OpenTelemetry or another tracing library, or connecting logs to traces.
- Investigating a metrics bill or a Prometheus out-of-memory caused by series growth.
- Alerts that page too often, too late, or for things nobody can act on.

## When not to use

- Choosing SLO targets, error budgets and running incidents: use `reliability-engineering`.
- Building a layered health model with Healthy/Degraded/Unhealthy states: use `health-modeling`.
- Azure Monitor and Application Insights specifics: use `azure-observability`.
- Tooling setup for log shippers and dashboards: use `monitoring-logging`.
- Finding a slow code path once you know which one: use `performance-engineering`.

## Core principles

1. **Start from symptoms.** The Google SRE book separates "what's broken" (the symptom) from
   "why" (the cause). Page on symptoms users feel; keep cause metrics for diagnosis. Its four
   golden signals are latency, traffic, errors and saturation.
2. **RED for request-driven services, USE for resources.** Rate, Errors, Duration per endpoint;
   Utilisation, Saturation, Errors per resource (pool, queue, CPU, disk). Prometheus's own
   guidance names queries, errors and latency as the key metrics of an online-serving system.
3. **Every label set is a time series.** Prometheus: "every unique combination of key-value label
   pairs represents a new time series". Never label by user id, email, request id or raw URL;
   use route templates and status classes. A histogram multiplies its label sets by its bucket count.
4. **Name for humans and tools.** Base units (`_seconds`, `_bytes`), `_total` for counters, an
   application prefix, label names out of metric names.
5. **Logs are events with context, not prose.** One JSON object per line with `timestamp`
   (RFC 3339, UTC), `level`, `message`, service identity, and `trace_id`/`span_id` so a log line
   leads to its trace. No credentials, tokens or personal data.
6. **One trace context across hops.** Propagate W3C `traceparent` on every call and message; the
   trace-id is 32 lower-case hex digits and the parent-id 16, neither all zeros.
7. **Measure failed and successful latency separately.** The SRE book warns that fast errors
   distort latency; a slow error is worse than a fast one.
8. **Alerts must be actionable.** Each page needs a runbook step a human can take now; everything
   else is a ticket or a dashboard.

## Workflow

1. **List the user journeys** and pick SLIs for each: availability (good requests / valid
   requests) and latency (share of requests under a threshold), measured as close to the user as
   you can.
2. **Declare the metrics** in a file like `assets/examples/metrics-bounded.yaml`: name, type, and
   the number of values each label can take (histogram bucket count too).
3. **Run the cardinality check:** `python3 scripts/metric_cardinality.py metrics.yaml` (or a saved
   scrape: `curl -s localhost:9090/metrics > scrape.prom`, then pass `scrape.prom`). Fix every
   FAIL; a WARN needs a reason. Use `--max-series` and `--max-total` as the team's budget.
4. **Define the log schema**: required fields, level names, trace fields, and fields that must
   never appear. Emit logs through one formatter (examples below).
5. **Validate a log sample:** `python3 scripts/log_schema.py sample.jsonl --require service.name --require-trace`
   in CI against logs captured from integration tests.
6. **Instrument tracing** with OpenTelemetry: server and client spans at every hop, context
   propagated over HTTP and messaging, stable span names (route templates, not raw paths).
7. **Write alerts on SLIs** (error-rate and latency burn), each with a runbook link; route cause
   metrics (CPU, pool saturation) to dashboards and tickets.
8. **Review quarterly:** delete unused metrics and labels, rerun both checks, and check the
   series count against the budget.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| You need to count or time requests | A counter and a histogram with route, method and status class | Aggregatable, cheap, alertable |
| You need per-user or per-request detail | Logs or trace attributes, not metric labels | Unbounded values create one series each |
| A label is the request path | The route template (`/orders/{id}`) | Raw paths with ids are unbounded; OpenTelemetry says the URI path cannot substitute `http.route` |
| Latency percentiles across instances | Histograms | Summary quantiles cannot be aggregated across instances |
| An alert fires but needs no action | A ticket or dashboard | Every page should be actionable |
| A metric appears only after the first error | Initialise it to 0 for known label values | Prometheus warns that series that appear late are hard to work with |
| Logs and traces need to join | `trace_id` and `span_id` in every log line written inside a span | The log line then links to its trace |
| A field might be personal data | Drop it, hash it with a keyed hash, or log an internal id | Logs are copied widely and kept long |

## Examples

### Structured logging with trace context (Python, standard library)

```python
import json
import logging
from datetime import datetime, timezone

LEVELS = {"WARNING": "warn", "CRITICAL": "fatal"}


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry = {
            "timestamp": datetime.fromtimestamp(record.created, timezone.utc)
            .isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "level": LEVELS.get(record.levelname, record.levelname.lower()),
            "message": record.getMessage(),
            "service": {"name": "orders"},
        }
        for key in ("trace_id", "span_id", "order_id"):  # an allow-list, never the whole context
            if hasattr(record, key):
                entry[key] = getattr(record, key)
        return json.dumps(entry, separators=(",", ":"))
```

`log.warning("payment retry scheduled", extra={"trace_id": ..., "span_id": ...})` writes one line
that `log_schema.py --require-trace` accepts. With OpenTelemetry, take the ids from the current
span context instead of passing them by hand.

### Structured logging (Go 1.21+, `log/slog`)

```go
logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
	ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
		switch a.Key {
		case slog.TimeKey:
			a.Key = "timestamp" // RFC 3339 with nanoseconds
		case slog.LevelKey:
			a.Key = "level"
		case slog.MessageKey:
			a.Key = "message"
		}
		return a
	},
}))
logger.Info("order created",
	slog.String("trace_id", "4bf92f3577b34da6a3ce929d0e0e4736"),
	slog.String("span_id", "00f067aa0ba902b7"),
	slog.Group("service", slog.String("name", "orders")))
```

### Estimating series before they exist

```text
$ python3 scripts/metric_cardinality.py assets/examples/metrics-unbounded.yaml
FAIL: 2 metrics, 10080000 series + 1 unbounded (declared): 2 fail, 3 warn
metric                                         type        series  labels
http_request_duration_milliseconds             histogram  10080000  method=7, status_code=40, url=2000
checkout_completed                             counter    unbounded  payment_method=6, user_id=unbounded
[FAIL] unbounded-label: checkout_completed: label 'user_id' is declared unbounded; drop it, or record it in logs or traces instead
[FAIL] max-series: http_request_duration_milliseconds: 10080000 series > --max-series 1000
[WARN] counter-suffix: checkout_completed: counter names end in _total
[WARN] base-unit: http_request_duration_milliseconds: '_milliseconds' is not a base unit; use seconds, bytes or a 0-1 ratio
[WARN] path-label: http_request_duration_milliseconds: label 'url' is bounded only if templated or bucketed
```

The histogram's 7 × 40 × 2000 label sets each expose 15 buckets + `+Inf` + `_sum` + `_count` = 18
series: 10,080,000. Even the bounded version in `metrics-bounded.yaml` (4 methods × 12 routes ×
5 status classes, 10 buckets) is 3,120 series, which is why the default budget fails it.

### Validating a log sample

```text
$ python3 scripts/log_schema.py assets/examples/logs-bad.jsonl
FAIL: 5 lines, 5 failing: 11 fail, 2 warn
required: timestamp, level, message
by rule: FAIL json x1, FAIL level x1, FAIL pii-credential x2, FAIL pii-value x2, FAIL required x1, FAIL timestamp x2, FAIL trace-id x2, WARN pii-name x1, WARN span-without-trace x1
[FAIL] timestamp: line 1: timestamp: not an RFC 3339 date-time with an offset (for example 2026-03-09T04:15:02.125Z)
[FAIL] trace-id: line 1: trace_id: must be 32 lower-case hex digits (W3C trace-id)
...
[FAIL] pii-credential: line 3: user.password: field name suggests a credential; remove or redact it
[FAIL] pii-value: line 3: user.email: value is an e-mail address
...
```

The tool never prints the offending values, only line numbers and field paths.

## Patterns and anti-patterns

```text
✅ Do: http_server_request_duration_seconds{route="/orders/{id}",method="GET",status_class="5xx"}
❌ Don't: request_latency_ms{url="/orders/18273?user=jane@example.com"}; unbounded and personal.

✅ Do: page on "error ratio over the SLO burn threshold for 5 minutes".
❌ Don't: page on "CPU > 80%" when users see nothing; send it to a dashboard.

✅ Do: one JSON object per line with timestamp, level, message, service, trace_id, span_id.
❌ Don't: multi-line prose logs that a parser has to guess at, or logging the request headers.

✅ Do: propagate traceparent through HTTP calls and message headers.
❌ Don't: generate a new trace id in every service; the request falls apart into fragments.

✅ Do: separate latency for successful and failed requests (label or separate metric).
❌ Don't: average fast 500s into latency; it hides that the service is failing.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `metric-cardinality` | `python3 scripts/metric_cardinality.py METRICS.yaml\|scrape.prom [--max-series N] [--max-total N] [--json]` | Series per metric from declared label value counts (product × samples per label set) or counted in a scrape; labels that are identifiers or unbounded; id-like label values and raw paths in a scrape; recommended name and label character sets, `_total` and base-unit suffixes | That the declared counts are true in production; growth a single scrape has not seen yet; native histograms; the cost in your vendor's pricing |
| `log-schema` | `python3 scripts/log_schema.py LOGS.jsonl [--require FIELD ...] [--levels LIST] [--require-trace] [--json]` | Each line is a JSON object with the required fields, an RFC 3339 timestamp, an allowed level, and W3C-format trace and span ids; fields named like credentials and whole values that are e-mail addresses, Luhn-valid card numbers or Authorization credentials | Personal data inside free text (an e-mail inside `message`), personal data the patterns do not know, that the trace ids refer to real traces, or that the sample represents all log statements |

Exit codes for both: 0 pass, 1 a FAIL finding, 2 invalid input.

## Checklist

- [ ] Each user journey has an availability and a latency SLI, and alerts are on those SLIs.
- [ ] `metric_cardinality.py` passes for the declared metrics with the team's `--max-series` budget.
- [ ] No metric label holds user, session, request, trace ids, e-mails or raw paths.
- [ ] Metric names use base units, counters end in `_total`, and histograms are used for latency.
- [ ] `log_schema.py --require-trace` passes on logs captured from integration tests.
- [ ] Logs carry no credentials or personal data; the formatter uses an allow-list of fields.
- [ ] Trace context propagates across every HTTP call and message.
- [ ] Every paging alert links to a runbook with an action.

## Sharp edges

- **Histogram multiplication** — symptom: one new label adds thousands of series. Cause: each
  label set exposes every bucket plus `+Inf`, `_sum` and `_count`. Fix: fewer buckets, fewer
  labels on the histogram, or keep the detailed label on a counter only.
- **Route versus path** — symptom: series grow with traffic. Cause: the raw path (with ids) was
  used as a label. Fix: label with the framework's route template.
- **Upper-case trace ids** — symptom: logs and traces do not join. Cause: W3C Trace Context uses
  lower-case hex, and some tools compare as strings. Fix: format ids as lower-case hex everywhere.
- **Local timestamps without offsets** — symptom: events appear out of order across regions or at
  DST changes. Cause: `2026-03-09 04:15:02` has no offset. Fix: RFC 3339 with `Z` or an offset.
- **Logging the request** — symptom: tokens and e-mails in the log store. Cause: headers or
  bodies logged on error. Fix: allow-list fields; redact `Authorization` and cookies at the source.
- **Alerting on causes** — symptom: pages at night for high CPU with no user impact. Fix: page on
  SLI burn; keep causes on dashboards.

## Related skills

- `reliability-engineering` — SLOs, error budgets and incident response (original skill).
- `health-modeling` — turning these signals into a health model for mission-critical workloads.
- `azure-observability` — the same ideas on Azure Monitor and Application Insights.
- `monitoring-logging` — tooling for collection, storage and dashboards.
- `privacy-engineering` — what personal data may be logged at all.
- `background-jobs-scheduling` — staleness and queue-age signals for asynchronous work.
- `software-lifecycle` — the operate stage, SLO gate and production evidence.

## Reference files

| File | Read it when |
|---|---|
| [references/telemetry-formats.md](references/telemetry-formats.md) | You need the exact formats: RFC 3339 timestamps, W3C traceparent, OpenTelemetry log fields and HTTP metric attributes, Prometheus exposition rules |
| [assets/examples/metrics-bounded.yaml](assets/examples/metrics-bounded.yaml) | You declare metrics for the cardinality check |
| [assets/examples/logs-good.jsonl](assets/examples/logs-good.jsonl) | You want a log line that passes the schema check |

## Sources

- [Prometheus, Metric and label naming](https://prometheus.io/docs/practices/naming/) — application prefix, base units, `_total` for counters, and the caution against labels with user IDs, email addresses or other unbounded values.
- [Prometheus, Instrumentation](https://prometheus.io/docs/practices/instrumentation/) — queries, errors and latency for online-serving systems; keep cardinality low and reconsider metrics over 100; export 0 for series known in advance.
- [Google SRE book, Monitoring Distributed Systems](https://sre.google/sre-book/monitoring-distributed-systems/) — the four golden signals, symptoms versus causes, actionable pages, and separating latency of failed and successful requests.
- [W3C, Trace Context](https://www.w3.org/TR/trace-context/) — trace-id as 32 lower-case hex digits and parent-id as 16, all zeros forbidden, version ff forbidden.
- [OpenTelemetry, Semantic conventions for HTTP metrics](https://opentelemetry.io/docs/specs/semconv/http/http-metrics/) — `http.server.request.duration` as a histogram in seconds with recommended bucket boundaries, its attributes, and `http.route` as a low-cardinality template that the URI path cannot substitute.
