---
name: http-payload-optimization
description: >-
  Checks an HTTP page payload plan against manifest budgets for headers, body, requests and
  transferred bytes, and reviews compression, caching and static-content policy warnings.
  Use when the user tunes a page weight, reviews response headers, adds Brotli or gzip,
  reduces request count, audits an uncached static asset, or needs a deterministic payload
  budget without copied byte limits.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "HTTP payload, page weight, header optimization, byte optimization, payload budget, headers, body bytes, Brotli, gzip, compression, caching, static assets, request budget"
---

# HTTP Payload Optimization

A page budget is a product decision about bytes and requests. This skill checks one manifest that
states those decisions: header bytes per route, body bytes per route, request count and total
transferred bytes. It reports compression and caching observations as policy warnings. It adds no
industry byte budget, no cookie-size limit and no compression-ratio target.

**All limits are input.** `budgets.headers_bytes`, `budgets.body_bytes`, `budgets.requests` and
`budgets.total_bytes` come from the manifest. The tool has no default ceiling.

## When to use

- A checkout, search or landing page needs a byte and request budget.
- A response has large headers, a large body or too many requests.
- A team adds Brotli or gzip and needs to show the transferred size.
- A static asset is served with no cache policy.
- A review asks why a page is heavier than its previous release.
- A CI job needs a deterministic payload check with local budgets.
- A route's headers are larger than the body it carries.
- A static asset is repeated on every page request.
- A previous release has measured counts that can anchor a new budget.

## When not to use

- You need runtime performance profiling: use `performance-engineering`.
- You need cache architecture and eviction design: use `caching-strategies`.
- You need API contract design: use `api-design`.
- You need front-end framework optimization: use `performance-optimization`.
- You need delivery metrics: use `devops-delivery-metrics`.
- You have no measured byte counts; measure first.

## Core principles

1. **The budget is local.** A page's header, body, request and total limits come from the manifest,
   not from a copied industry number.
2. **Headers and body are different costs.** Header bytes are paid on every response and are
   compressed differently in HTTP/2; budget them separately.
3. **Compression must show its transfer size.** A route with compression should report
   `compressed_body_bytes`; a compressed size at or above the body is not a gain.
4. **Requests multiply bytes.** A route's transferred cost is `(headers + transferred body) *
   requests`, not a single response.
5. **Static and cache belong together.** A static route with `cache: none` is a policy WARN.
6. **WARN is an observation.** Uncompressed text, no-gain compression and uncached static content
   pass by default; `--strict` makes them a release failure.
7. **No hidden limits.** The tool does not invent a 1 KB compression threshold, an 800-byte cookie
   limit, a percentage saving or a maximum request count.

## Workflow

1. **Write the page budgets.** Set header, body, request and total byte limits.
2. **List every route.** Record method, header bytes, body bytes, requests and content type.
3. **Record compression.** Set `compression` and `compressed_body_bytes` when compression is used.
4. **Record cache and static.** Mark static assets and their cache value.
5. **Run the report.** The gate compares each route and the page total against the manifest.
6. **Review warnings.** Treat text-uncompressed, no-gain and static-uncached as policy decisions.
7. **Decide the release policy.** Use `--strict` only when warnings must block the release.

## Decision guide

| Situation | Prefer | Because |
|---|---|---|
| New page budget | Manifest values owned by the product | The tool has no default ceiling |
| Large headers | Reduce or compress them separately | Headers are paid per response |
| Text response | Brotli or gzip with a measured transferred size | Compression should reduce bytes |
| Static asset | A cache value other than none | Immutable bytes should be reusable |
| Many small requests | Count requests as well as bytes | Connection and header overhead add up |
| Warning in the report | Read it and record a decision | WARN is policy, not a standard violation |
| Release gate | `--strict` only if warnings must block | The default report passes warnings |

## Examples

Python: run the complete manifest and consume its JSON.

```python
import json
import subprocess
import sys

result = subprocess.run(
    [sys.executable, "scripts/payload_budget.py", "assets/examples/checkout-complete.json", "--json"],
    capture_output=True, text=True, check=True)
report = json.loads(result.stdout)
assert report["tool"] == "payload-budget" and report["status"] == "PASS"
print("python", report["status"], int(report["total_bytes"]), int(report["total_requests"]))
```

TypeScript: total transferred bytes multiply each route by its request count.

```ts
const routes = [
  { headers: 800, body: 25000, requests: 1 },
  { headers: 400, body: 18000, requests: 1 },
  { headers: 600, body: 6000, requests: 10 },
  { headers: 300, body: 60000, requests: 1 },
];
const total = routes.reduce((sum, r) => sum + (r.headers + r.body) * r.requests, 0);
if (total !== 170500) throw new Error("total");
console.log("typescript", total);
```

Go: compression that does not reduce the body is a warning, not a gain.

```go
package main

import "fmt"

func main() {
	body := 10000.0
	compressed := 10000.0
	if compressed < body {
		panic("expected no gain")
	}
	fmt.Println("go", "no-gain")
}
```

Rust: compare the request count with the request budget.

```rust
fn main() {
    let requests: u32 = 100;
    let budget: u32 = 5;
    assert!(requests > budget, "request budget should be exceeded");
    println!("rust {}", requests - budget);
}
```

## Patterns and anti-patterns

```text
✅ Do: state every page budget in the manifest.
  "budgets": {"headers_bytes": 2400, "body_bytes": 150000, "requests": 20, "total_bytes": 600000}
❌ Don't: rely on a hidden default ceiling.
  "budgets": {"headers_bytes": 2400}

✅ Do: budget headers and body separately.
  {"name": "document", "headers_bytes": 800, "body_bytes": 90000}
❌ Don't: fold header bytes into the body and lose the header cost.
  {"name": "document", "body_bytes": 90800}

✅ Do: record the compressed transfer size.
  {"name": "document", "body_bytes": 90000, "compressed_body_bytes": 25000, "compression": "brotli"}
❌ Don't: claim compression without a transferred size.
  {"name": "document", "body_bytes": 90000, "compression": "brotli"}

✅ Do: multiply each route's bytes by its request count.
  total_bytes += (headers + transferred_body) * requests
❌ Don't: count a route once when it is requested many times.
  total_bytes += headers + transferred_body

✅ Do: read a policy WARN and decide whether it is acceptable.
  python3 scripts/payload_budget.py assets/examples/checkout-warning.json
❌ Don't: make every WARN a release failure unless that is the stated policy.
  python3 scripts/payload_budget.py assets/examples/checkout-warning.json --strict
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Complete page | `python3 scripts/payload_budget.py assets/examples/checkout-complete.json` | Header, body, request and total budgets pass | That the page feels fast |
| Budget fail | `python3 scripts/payload_budget.py assets/examples/checkout-budget-fail.json` | Header, body, request, total, duplicate and negative rules fail | That every regression is caught |
| Warning page | `python3 scripts/payload_budget.py assets/examples/checkout-warning.json` | Three policy WARNs pass by default | That the warnings are unimportant |
| Strict gate | `python3 scripts/payload_budget.py assets/examples/checkout-warning.json --strict` | The policy WARNs fail the release gate | That every warning is a defect |
| JSON contract | `python3 scripts/payload_budget.py PATH --json` | CI can read `schema_version`, `tool`, `ok` and counts | The quality of the budgets |

## Checklist

- [ ] Header, body, request and total byte budgets are present.
- [ ] Every route has a method, headers, body, requests and content type.
- [ ] Transferred body uses compressed bytes only when compression is active.
- [ ] Each route's bytes are multiplied by its request count.
- [ ] Text routes have a deliberate compression decision.
- [ ] Static routes have a deliberate cache decision.
- [ ] Every WARN is reviewed and accepted or fixed.
- [ ] The report states total requests and total transferred bytes.
- [ ] The budgets are attached to the page and the release.
- [ ] A previous period or release is available for comparison.
- [ ] Every measured value is traceable to the route that produced it.
- [ ] `--strict` is used only when the release policy requires it.

## Sharp edges

- **Headers are not free.** Header bytes repeat per response; HTTP/2 field compression is stateful
  but does not make headers zero-cost.
- **Compression can lose.** A compressed size at or above the body is a WARN, not a gain.
- **Cache is a label here.** The manifest records `cache`; the tool does not implement HTTP caching.
- **Requests multiply everything.** A small route requested many times can dominate the page.
- **WARN is policy.** Text without compression, no-gain compression and uncached static content are
  observations, not standard violations.
- **No hidden limits.** There is no default byte budget, cookie limit or compression percentage.
- **Compressed bytes only count when compression is active.** A `compressed_body_bytes` value on a
  route with `compression: none` is ignored for the transfer calculation.
- **A route can carry several findings.** It can exceed a budget and still produce policy WARNs.
- **A passing budget is not a performance test.** It proves the measured bytes fit the stated limits.

## Related skills

- `performance-engineering` — runtime latency and profiling.
- `performance-optimization` — front-end and application-level optimization.
- `caching-strategies` — cache architecture and eviction.
- `api-design` — response contract and representation design.
- `observability-engineering` — real-user and transfer telemetry.
- `devops-delivery-metrics` — release flow and change performance.

## Reference files

| File | Read it when |
|---|---|
| [references/payload-budget-facts.md](references/payload-budget-facts.md) | You need the transfer formula, RFC anchors or WARN policy definitions |

## Sources

- [RFC 9110: HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110): defines HTTP semantics,
  including header fields and their meaning.
- [RFC 9111: HTTP Caching](https://www.rfc-editor.org/rfc/rfc9111): defines HTTP caching and cache
  directives.
- [RFC 9113: HTTP/2](https://www.rfc-editor.org/rfc/rfc9113): states that field compression is
  stateful, with an HPACK encoder context and an HPACK decoder context.
- [RFC 7932: Brotli Compressed Data Format](https://www.rfc-editor.org/rfc/rfc7932): “This
  specification defines a lossless compressed data format.”
- [RFC 1952: GZIP file format specification version 4.3](https://www.rfc-editor.org/rfc/rfc1952):
  defines the gzip compressed data format.
