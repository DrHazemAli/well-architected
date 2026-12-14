# Telemetry formats

Exact formats the two checks in this skill rely on, with the page each one comes from.

## Timestamps: RFC 3339, section 5.6

```text
date-time      = full-date "T" full-time
full-date      = date-fullyear "-" date-month "-" date-mday      ; 2026-03-09
full-time      = partial-time time-offset
partial-time   = time-hour ":" time-minute ":" time-second [time-secfrac]
time-offset    = "Z" / time-numoffset                              ; Z or +01:00 / -05:00
time-second    = 2DIGIT  ; 00-58, 00-59, 00-60 based on leap second
```

- "T" and "Z" may be lower case.
- The RFC allows applications to use a space instead of "T" for readability, but the ABNF uses
  "T"; `log_schema.py` accepts only the ABNF form so one parser handles every line.
- An offset of `-00:00` means the UTC time is known but the local offset is not.

Source: [RFC 3339](https://datatracker.ietf.org/doc/html/RFC3339).

## Trace context: W3C `traceparent`

```text
traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01
             version-trace-id-parent-id-trace-flags
```

- `trace-id` = 32 lower-case hex digits (16 bytes), all zeros forbidden.
- `parent-id` = 16 lower-case hex digits (8 bytes), all zeros forbidden; in logs it is usually
  called `span_id`.
- `version` 00 is the current version; `ff` is forbidden.
- `trace-flags` = 2 hex digits; only the lowest bit (sampled) is defined.

Source: [W3C Trace Context](https://www.w3.org/TR/trace-context/).

## OpenTelemetry log records

Top-level fields of a LogRecord: Timestamp, ObservedTimestamp, TraceId, SpanId, TraceFlags,
SeverityText, SeverityNumber, Body, Resource, InstrumentationScope, Attributes, EventName.
TraceId is the W3C trace id; if SpanId is present, TraceId should be present too.

SeverityNumber ranges and the short names `log_schema.py` accepts by default:

| Range | Short name |
|---|---|
| 1–4 | TRACE |
| 5–8 | DEBUG |
| 9–12 | INFO |
| 13–16 | WARN |
| 17–20 | ERROR |
| 21–24 | FATAL |

Source: [OpenTelemetry Logs Data Model](https://opentelemetry.io/docs/specs/otel/logs/data-model/).

## OpenTelemetry HTTP server duration

`http.server.request.duration`: histogram, unit `s`, stable. Recommended bucket boundaries:
`[0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10]` (14 boundaries,
so 15 bucket series per label set including `+Inf`, plus `_sum` and `_count` when exported as a
classic Prometheus histogram).

Attributes: `http.request.method` and `url.scheme` required; `http.response.status_code`,
`http.route` and `error.type` conditionally required; `network.protocol.version` recommended;
`server.address` and `server.port` opt-in. `http.route` must be low-cardinality and the URI path
cannot substitute it.

Source: [OpenTelemetry semantic conventions for HTTP metrics](https://opentelemetry.io/docs/specs/semconv/http/http-metrics/).

## Prometheus series

- Changing any label value, or adding or removing a label, creates a new time series. A label with
  an empty value is equivalent to no label.
- Recommended name sets: metric `[a-zA-Z_:][a-zA-Z0-9_:]*`, label `[a-zA-Z_][a-zA-Z0-9_]*`; label
  names starting with `__` are reserved. Prometheus 3.0 accepts UTF-8 names, but the recommended
  set stays the most compatible.
- A classic histogram `x` exposes `x_bucket{le="..."}` for each bound plus `le="+Inf"`, `x_sum` and
  `x_count`. A summary `x` exposes `x{quantile="..."}`, `x_sum` and `x_count`.
- Summary quantiles cannot be aggregated across instances; classic histograms can, if bucket
  boundaries match.
- Text exposition: one sample per line, `name{labels} value [timestamp]`; `# TYPE` must come
  before the first sample of a metric; each name-plus-labels combination must be unique.

Sources: [Data model](https://prometheus.io/docs/concepts/data_model/),
[Metric types](https://prometheus.io/docs/concepts/metric_types/),
[Exposition formats](https://prometheus.io/docs/instrumenting/exposition_formats/),
[Histograms and summaries](https://prometheus.io/docs/practices/histograms/).
