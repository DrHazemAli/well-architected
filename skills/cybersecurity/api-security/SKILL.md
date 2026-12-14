---
name: api-security
description: >-
  Reviews an API authorization and abuse-resistance matrix for object-level and field-level
  authorization, public endpoints and writes, signatures, rate limits, mass assignment,
  duplicate endpoints, method allowlists and versioning. Use when the user designs or reviews
  API endpoints, asks about BOLA, BOPLA or API1/API3/API4 risk, wants a public-endpoint policy,
  or needs a deterministic gate for an API security register.
license: MIT
metadata:
  category: cybersecurity
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "API security, API authorization, object level authorization, broken object level authorization, BOLA, BOPLA, IDOR, object authorization, mass assignment, rate limiting, SSRF, CWE-639"
---

# API Security
An API is a set of authorization decisions attached to paths and methods. The dangerous default is
an endpoint that authenticates the caller but does not decide whether this caller may touch this
object, this field or this volume of work. This skill validates a written matrix that makes those
decisions explicit before the endpoint ships.

**Policy, not a standard.** The exact rate-limit numbers, the `sensitive_fields` list and the
`object_scope` values are this skill's policy; ASVS 5.0 requires authorization and method control,
not these particular values.

## When to use

- A service exposes an object by id, such as `/orders/{orderId}` or `/users/{userId}`.
- A writable endpoint accepts a request body that might include role, tenant or owner fields.
- A login, token, OTP, export or other expensive endpoint needs abuse limits.
- An endpoint is public, or a public endpoint writes data and needs a signature.
- A review asks about OWASP API Security Top 10:2023 API1, API3, API4 or API7.
- A team needs a versioned API security matrix that can run in CI.

## When not to use

- The concern is SQL, shell or template injection: use `injection-defense`.
- The concern is the wider OWASP Top 10 register: use `owasp-top10-asvs`.
- The concern is authorization design from scratch: use `authorization-design`.
- The concern is an AI agent tool boundary: use `ai-application-security`.
- The concern is resilience, retries or timeouts: use `resilience-patterns`.
- The concern is SSRF egress control: this matrix only records the risk; test the URL fetcher separately.

## Core principles

1. **Authenticate the caller, authorize the object.** A valid token does not prove access to the
   order, invoice or user named in the path. The object id needs a scope decision.
2. **Authorize fields separately from objects.** A caller allowed to update an order is not
   automatically allowed to update its owner, tenant, role or total.
3. **Every public endpoint has a reason.** Public is a deliberate exception, not a missing auth
   check. Public writes need a signature and a rate limit.
4. **Limits belong on expensive paths.** Login, token, OTP, writes and costly reads need a positive
   rate limit. A number is policy; the requirement is that a limit exists.
5. **One path and method has one row.** Duplicate rows hide which decision is current and make the
   matrix impossible to review.
6. **Methods are an allowlist.** Only methods the API actually implements are usable; everything
   else is blocked.
7. **Version the contract, not just the docs.** An unversioned path is a warning because it makes a
   breaking change harder to reason about.

## Workflow

1. **Name the service and `policy.sensitive_fields`.** The policy list drives the mass-assignment check.
2. **Enumerate paths and methods.** One row per path and method; do not use one row for a whole
   resource with five verbs.
3. **Set object scope.** Use `none`, `user`, `tenant` or `global`; an object-id path cannot be
   `none` or `global`.
4. **Mark writes and request fields.** A writable row that accepts a sensitive field fails.
5. **Set public and signature.** A public row needs a reason; a public write needs a signature.
6. **Set rate limits.** Add a positive requests-per-minute value to login, token, OTP, write and
   expensive rows.
7. **Run the matrix gate.** Default warnings are visible; use `--strict` for a release gate.

## Decision guide

| Situation | Prefer | Because |
|---|---|---|
| `/orders/{orderId}` | `object_scope: user` or `tenant` | The caller is checked against the object |
| Admin collection | `object_scope: global` only with an explicit admin review | Global scope is broad |
| Writable order update | `writable: true` with `request_fields: [note, quantity]` | Role, owner and total stay server-controlled |
| Public login | `public: true`, `reason`, low `rate_limit` | The exception is intentional and bounded |
| Public webhook | `public: true`, `signature: hmac-sha256` and a reason | The sender can be authenticated |
| Expensive report | `expensive: true` and a `rate_limit` | Cost and queueing are bounded |

## Examples

TypeScript: an object-id path needs a scope narrower than none or global.

```ts
type Scope = "none" | "user" | "tenant" | "global";
const objectId = /\{[^}]*(?:id|Id|ID|uuid|UUID|key|Key)[^}]*\}/;
function safeScope(path: string, scope: Scope): boolean {
  return !objectId.test(path) || (scope !== "none" && scope !== "global");
}
const cases: Array<[string, Scope, boolean]> = [
  ["/v1/orders/{orderId}", "user", true],
  ["/v1/orders/{orderId}", "none", false],
  ["/v1/users/{userId}", "global", false],
  ["/v1/health", "none", true],
];
for (const [path, scope, expected] of cases) {
  if (safeScope(path, scope) !== expected) throw new Error(path);
}
console.log("typescript", cases.length);
```

Go: the same object-scope decision at the gateway.

```go
package main

import (
	"fmt"
	"regexp"
)

var objectID = regexp.MustCompile(`\{[^}]*(?:id|Id|ID|uuid|UUID|key|Key)[^}]*\}`)

func safeScope(path, scope string) bool {
	return !objectID.MatchString(path) || (scope != "none" && scope != "global")
}

func main() {
	cases := []struct {
		path, scope string
		want        bool
	}{
		{"/v1/orders/{orderId}", "user", true},
		{"/v1/orders/{orderId}", "none", false},
		{"/v1/users/{userId}", "global", false},
		{"/v1/health", "none", true},
	}
	for _, c := range cases {
		if safeScope(c.path, c.scope) != c.want {
			panic(c.path)
		}
	}
	fmt.Println("go", len(cases))
}
```

Rust: keep the object-id policy close to the route table.

```rust
fn object_id(path: &str) -> bool {
    path.split('/').any(|s| {
        let n = s.trim_matches(|c| c == '{' || c == '}');
        ["id", "Id", "ID", "uuid", "UUID", "key", "Key"].iter().any(|x| n.ends_with(x))
    })
}
fn safe_scope(path: &str, scope: &str) -> bool {
    !object_id(path) || (scope != "none" && scope != "global")
}
fn main() {
    let cases = [
        ("/v1/orders/{orderId}", "user", true),
        ("/v1/orders/{orderId}", "none", false),
        ("/v1/users/{userId}", "global", false),
        ("/v1/health", "none", true),
    ];
    for (path, scope, want) in cases {
        assert_eq!(safe_scope(path, scope), want, "{path}");
    }
    println!("rust {}", cases.len());
}
```

Python: run the full matrix gate and consume its JSON contract.

```python
import json
import subprocess
import sys

result = subprocess.run(
    [sys.executable, "scripts/api_authz_matrix.py", "assets/examples/orders-safe.yaml", "--json"],
    capture_output=True, text=True, check=True)
report = json.loads(result.stdout)
assert report["tool"] == "api-authz-matrix" and report["ok"] is True
print("python", report["status"], report["endpoints"])
```

## Patterns and anti-patterns

Snippets show only the fields under discussion; the reference has the full shape.
```text
✅ Do: scope an object-id path to the caller or tenant.
  - path: /v1/orders/{orderId}
    object_scope: user
❌ Don't: leave an object-id path at none or global.
  - path: /orders/{orderId}
    object_scope: none

✅ Do: keep role and owner out of the writable request fields.
  request_fields: [note, quantity]
❌ Don't: accept a documented sensitive field in a writable row.
  request_fields: [status, role, note]

✅ Do: put a positive rate limit on login.
  - path: /v1/login
    rate_limit: 10
❌ Don't: leave a login or write endpoint unlimited.
  - path: /login
    writable: true

✅ Do: sign a public write and say why it is public.
  - path: /v1/webhooks/payments
    public: true
    reason: signed payment callback
    signature: hmac-sha256
❌ Don't: expose a public write with no signature.
  - path: /v1/admin/export
    public: true
    writable: true
    signature: none

✅ Do: give each path and method one versioned row.
  - path: /v1/orders/{orderId}
    methods: [PATCH]
❌ Don't: repeat the same path and method.
  - path: /orders/{orderId}
    methods: [PATCH]
  - path: /orders/{orderId}
    methods: [PATCH]
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Safe matrix | `python3 scripts/api_authz_matrix.py assets/examples/orders-safe.yaml` | Object scope, write fields, login reason and limits pass | That the implementation enforces them |
| Risky matrix | `python3 scripts/api_authz_matrix.py assets/examples/orders-risky.yaml` | Object, mass-assignment, limit, duplicate, public and method rules fail | Exploitability |
| Signed webhook | `python3 scripts/api_authz_matrix.py assets/examples/webhook-signed.yaml` | A signed public write is a visible WARN and passes by default | That the signature check is correct |
| Strict gate | `python3 scripts/api_authz_matrix.py assets/examples/webhook-signed.yaml --strict` | The signed-public-write WARN fails the release gate | That every warning is a defect |
| JSON contract | `python3 scripts/api_authz_matrix.py PATH --json` | CI can read `schema_version`, `tool`, `ok` and `endpoints` | The quality of the review |

## Checklist

- [ ] Every object-id path has a scope narrower than none or global.
- [ ] Every writable row that lists `request_fields` contains none from `policy.sensitive_fields`.
- [ ] Every public row has a reason.
- [ ] Every public write has a signature; unsigned public writes fail.
- [ ] Login, token, OTP, write and expensive rows have a positive rate limit.
- [ ] Each path and method appears once.
- [ ] Methods, auth, scopes and signatures use the documented vocabularies.
- [ ] The release gate runs with `--strict`.

## Sharp edges

- **The matrix is a policy record.** It does not execute the authorization code; the service still
  has to enforce the decision.
- **A signature is not a vulnerability scan.** A signed public write is a warning because it still
  needs replay, timestamp and key-rotation checks.
- **Global scope is sometimes legitimate.** The warning is a prompt for an admin review, not an
  automatic breach.
- **Rate limits are policy.** The gate checks that a positive limit exists for the risky paths; it
  does not choose the right number for your traffic.
- **SSRF is not modelled here.** API7 needs a separate review of URL fetchers and egress policy.
- **Unversioned paths are a warning.** The default run passes; `--strict` is the release gate.

## Related skills

- `authorization-design` — the authorization model behind object and field scope.
- `injection-defense` — injection sinks that may sit behind an endpoint.
- `owasp-top10-asvs` — the wider Top 10 and ASVS register.
- `ai-application-security` — agent tool calls and model output boundaries.
- `resilience-patterns` — timeouts, retries and bulkheads around expensive calls.

## Reference files

| File | Read it when |
|---|---|
| [references/api-top10-2023.md](references/api-top10-2023.md) | You need the API1/API3/API4/API7 mapping, rule table or matrix field policy |

## Sources

- [OWASP API Security Top 10:2023](https://owasp.org/API-Security/editions/2023/en/0x11-t10/):
  lists API1:2023 Broken Object Level Authorization, API3:2023 Broken Object Property Level
  Authorization, API4:2023 Unrestricted Resource Consumption and API7:2023 Server Side Request
  Forgery among the ten categories.
- [API1:2023 Broken Object Level Authorization](https://owasp.org/API-Security/editions/2023/en/0xa1-broken-object-level-authorization/):
  an API is vulnerable when an attacker manipulates the ID of an object sent within the request.
- [API3:2023 Broken Object Property Level Authorization](https://owasp.org/API-Security/editions/2023/en/0xa3-broken-object-property-level-authorization/):
  an endpoint is vulnerable when it exposes sensitive object properties or lets a user change a
  sensitive property they should not access.
- [API4:2023 Unrestricted Resource Consumption](https://owasp.org/API-Security/editions/2023/en/0xa4-unrestricted-resource-consumption/):
  an API is vulnerable when limits such as execution timeouts, allocable memory, file descriptors,
  processes, upload size or operations per request are missing or inappropriate.
- [API7:2023 Server Side Request Forgery](https://owasp.org/API-Security/editions/2023/en/0xa7-server-side-request-forgery/):
  SSRF involves an API endpoint that accesses a URI provided by the client.
- [ASVS 5.0 V4 API and Web Service](https://github.com/OWASP/ASVS/blob/master/5.0/en/0x13-V4-API-and-Web-Service.md):
  4.1.4 requires only explicitly supported HTTP methods to be usable and unused methods to be
  blocked; 4.1.5 requires per-message digital signatures for highly sensitive requests or
  transactions that traverse multiple systems.
- [ASVS 5.0 V8 Authorization](https://github.com/OWASP/ASVS/blob/master/5.0/en/0x17-V8-Authorization.md):
  8.2.1 requires function-level permissions, 8.2.2 data-specific permissions to mitigate IDOR and
  BOLA, and 8.2.3 field-level permissions to mitigate BOPLA.
- [CWE-639: Authorization Bypass Through User-Controlled Key](https://cwe.mitre.org/data/definitions/639.html):
  names authorization bypass through a user-controlled key, the weakness behind BOLA.
