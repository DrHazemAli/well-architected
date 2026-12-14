# HTTP payload budget facts

This reference explains the fields and policy observations in `scripts/payload_budget.py`. Every
byte limit comes from the manifest. There is no built-in industry budget, cookie-size limit or
compression-ratio target in this skill.

## Contents

- What is measured
- RFC anchors
- Manifest shape
- Failures and warnings
- No hidden limits
- Review questions

## What is measured

| Field | Meaning |
|---|---|
| `headers_bytes` | Header bytes for one route response |
| `body_bytes` | Uncompressed body bytes for one route response |
| `compressed_body_bytes` | Transferred body bytes when compression is used |
| `requests` | Number of requests for that route on the page |
| `total_bytes` | Budget for all transferred bytes on the page |

Transferred body bytes are `compressed_body_bytes` when compression is not `none` and the field is
present; otherwise they are `body_bytes`.

Transferred page bytes are:

```text
sum((headers_bytes + transferred_body) * requests)
```

Total requests are:

```text
sum(routes.requests)
```

## RFC anchors

- **RFC 9110, HTTP Semantics** defines HTTP header fields and their semantics. Header bytes are part
  of the response representation on the wire even though they are not the body.
- **RFC 9111, HTTP Caching** defines HTTP caching and cache directives. The manifest's `cache` value
  is a local label; the tool does not implement a cache.
- **RFC 9113, HTTP/2** defines HTTP/2 and states that field compression is stateful, with an HPACK
  encoder and decoder context. This is why header bytes are budgeted separately from body bytes.
- **RFC 7932, Brotli Compressed Data Format** defines the Brotli format used by `compression:
  brotli`.
- **RFC 1952, GZIP file format specification version 4.3** defines the gzip format used by
  `compression: gzip`.

The RFCs define formats and semantics, not a byte budget for a checkout page. The budgets in the
manifest are local product decisions.

## Manifest shape

```json
{
  "page": "/checkout",
  "budgets": {
    "headers_bytes": 2400,
    "body_bytes": 150000,
    "requests": 20,
    "total_bytes": 600000
  },
  "routes": [
    {
      "name": "document",
      "method": "GET",
      "headers_bytes": 800,
      "body_bytes": 90000,
      "compressed_body_bytes": 25000,
      "requests": 1,
      "compression": "brotli",
      "content_type": "text/html",
      "cache": "public",
      "static": true
    }
  ]
}
```

All four budget values are required and positive. `routes` must be a non-empty list. Headers, body,
compressed body, requests and cache/compression/static fields are validated for type and value.

## Failures and warnings

Failures are budget or value failures:

- `header-budget`: a route's header bytes exceed `budgets.headers_bytes`.
- `body-budget`: a route's body bytes exceed `budgets.body_bytes`.
- `request-budget`: total requests exceed `budgets.requests`.
- `total-budget`: transferred bytes exceed `budgets.total_bytes`.
- `duplicate-route`, `invalid-value`, `invalid-compression`, `invalid-cache` and missing fields.

Warnings are **this skill's policy observations**:

| Rule | Policy observation |
|---|---|
| `text-uncompressed` | Text content with `compression: none` is worth compressing |
| `compression-no-gain` | `compressed_body_bytes >= body_bytes`; compression is not reducing size |
| `static-uncached` | A static route with `cache: none` may be re-fetching immutable bytes |

None of these is a standard requirement. Warnings pass by default; `--strict` promotes them to
failures. A zero-byte body, a deliberately uncompressed text response, or an intentionally uncached
static asset can be valid; the warning asks for a decision.

## No hidden limits

The tool does not add:

- a default header or body byte budget;
- a cookie-size limit;
- a compression ratio or savings percentage;
- a maximum request count;
- a total transferred byte ceiling.

All limits are read from `budgets`. If the manifest omits a budget, the input is invalid (exit 2).
If a budget is zero or negative, the report fails (exit 1).

## Review questions

1. Are the budgets product decisions for this page, not copied industry numbers?
2. Are header and body bytes measured separately?
3. Does transferred body use compressed bytes when compression is active?
4. Is every text route compressed, or is the exception deliberate?
5. Does compression actually reduce the body?
6. Do static routes use a cache value that matches their immutability?
7. Is `--strict` the release policy, or is a warning acceptable for this page?
