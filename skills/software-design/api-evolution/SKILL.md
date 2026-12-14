---
name: api-evolution
description: >-
  Evolves HTTP APIs without breaking the clients that already depend on them: what counts as a
  breaking change in requests versus responses, additive-first design, tolerant readers,
  versioning strategies, deprecation and sunset with the Deprecation (RFC 9745) and Sunset
  (RFC 8594) headers, and consumer-driven contract tests, with a deterministic OpenAPI 3.x diff that
  classifies changes as breaking, risky or additive. Use when the user changes an existing API or
  OpenAPI spec, asks "is this a breaking change", plans v2 of an API, adds an enum value, removes a
  field or endpoint, deprecates or sunsets an endpoint, or sets up contract testing or a breaking
  change gate in CI.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "api evolution, breaking changes, openapi, versioning, deprecation, sunset, backward compatibility, consumer-driven contracts, tolerant reader, api diff"
---

# API Evolution

Once an API has clients, its contract belongs to them as much as to you. Good API evolution makes
almost every change additive, detects breaking changes mechanically before they merge, ships the
unavoidable ones as a new version that runs beside the old one, and retires old versions on a
published schedule that clients can see in every response.

## When to use

- Changing an endpoint, schema, parameter, status code or auth requirement of a published API.
- Reviewing an OpenAPI diff in a pull request, or adding a breaking-change gate to CI.
- Planning a new major version, a deprecation or a sunset.
- Setting up contract tests between services owned by different teams.

## When not to use

- Designing a new API from scratch (resources, naming, errors, pagination): use `api-design`.
- Versioning libraries and packages (SemVer, changelogs): use `release-versioning`.
- Choosing between REST, gRPC and messaging between services: use `service-communication`.
- Changing database schemas behind the API: use `schema-migrations`.

## Core principles

1. **Direction decides what breaks.** A request may accept more than before, never less: new
   required inputs, removed enum values or narrower types break senders. A response may promise
   less variety, never more, and must keep what it promised: removed fields, newly optional fields,
   new types (including `null`) and new enum values break readers.
2. **Additive first.** New optional parameters, new response fields, new endpoints and new
   operations do not break correct clients. Design every change to fit this shape before
   considering a version.
3. **Clients must be tolerant readers.** Consumers ignore fields they do not recognise and handle
   unknown enum values; the consumer-driven contracts article calls this "must ignore". Publish it
   as a client requirement, and still treat new response enum values as risky.
4. **Detect breaking changes mechanically.** Diff the proposed OpenAPI document against the
   published one in CI with `scripts/openapi_diff.py`; a reviewer's eye misses a type change three
   `$ref`s deep.
5. **Version only for breaking changes, and run versions side by side.** A new major version is a
   new contract; the old one keeps working until its sunset date.
6. **Deprecate loudly, sunset on schedule.** Mark the operation `deprecated: true` in OpenAPI,
   send `Deprecation` and `Sunset` headers with a link to migration documentation, watch who still
   calls it, and contact them before the sunset.
7. **Let consumers state what they rely on.** Consumer-driven contracts turn each consumer's
   expectations into tests the provider runs before it ships.

## Workflow

1. **Keep the published contract in the repository** as one bundled OpenAPI file per major
   version (the diff needs local `$ref`s only).
2. **Make the change additive if at all possible** (decision guide below).
3. **Diff.** `python3 scripts/openapi_diff.py published.yaml proposed.yaml` (or
   `wa check run api-evolution openapi-diff -- published.yaml proposed.yaml`). Every FAIL is a
   breaking change; every WARN needs a decision written in the pull request.
4. **If breaking is unavoidable,** add the new shape next to the old (new field, new operation or
   new major version), keep the old one working, and mark the old one `deprecated: true`.
5. **Announce the deprecation.** Send `Deprecation` and `Sunset` headers and a `Link` with
   `rel="deprecation"` on every response from the old operation; publish the timeline.
6. **Measure usage** of deprecated operations per client (API keys, OAuth client ids) and contact
   the remaining callers.
7. **Remove at the sunset date** with `--allow-deprecated-removal`, which turns removal of
   operations already marked deprecated into a WARN, not a silent pass.
8. **Run consumer contract tests** in the provider's pipeline for every consumer that published one.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| You need a new input | An optional parameter or field with a server-side default | New required inputs break every existing sender |
| A field must change type or meaning | A new field with a new name; deprecate the old one | Clients parse the old field with the old type |
| You must remove a field from a response | Deprecate, keep returning it until the sunset, then remove in a new major version | Readers that use it fail the moment it disappears |
| You add an enum value to a response | Document "clients must accept unknown values" first; announce the addition | Exhaustive switches and strict deserialisers reject unknown values |
| Many breaking changes are pending | One new major version, run side by side with the old | Clients migrate once, on their schedule |
| Choosing where the version lives | A major version in the path (`/v2/...`) unless your platform already standardises on headers or media types | Visible in logs, caches and routing; easy for clients |
| Internal clients, all known | Consumer-driven contract tests plus the diff gate | You learn exactly which consumer a change breaks |
| Public clients, unknown | Long deprecation windows, headers, usage metrics | You cannot ask them; you can only warn and measure |

## Examples

### Diff a proposed version against the published one

```text
$ python3 scripts/openapi_diff.py assets/examples/orders-v1.yaml assets/examples/orders-v2-breaking.yaml
FAIL: 10 breaking, 7 risky, 4 additive change(s) (info.version 1.4.0 -> 2.0.0)
[FAIL] removed-path: /orders/{id}/legacy-receipt: path removed (GET) [was deprecated]
[FAIL] changed-auth: GET /orders: clients authenticating with oauth['orders.read'] no longer satisfy any requirement
[FAIL] removed-response-field: GET /orders 200 application/json.items[].note: response property removed
[FAIL] type-changed: GET /orders 200 application/json.items[].total: response type ['number'] -> ['string']: may now return string
[FAIL] new-required-param: GET /orders query:limit: parameter became required
...
[FAIL] new-required-field: POST /orders body application/json.currency: new required request property
[WARN] enum-value-added: GET /orders 200 application/json.items[].status: response may now return ["cancelled"]; clients with exhaustive handling must accept unknown values
[WARN] format-changed: GET /orders query:limit: format int32 -> int64
[WARN] operation-id-changed: GET /orders/{id}: operationId getOrder -> fetchOrder
...
```

The same old document against `orders-v1.5-additive.yaml` passes with five additive changes,
including a renamed path variable (`/orders/{id}` to `/orders/{orderId}`), which is the same URL
for clients. The 3.0 `nullable: true` and the 3.1 `type: [string, 'null']` compare as equal.

### Deprecation and Sunset headers (TypeScript, Node)

```typescript
// Deprecation (RFC 9745): structured-field Date, "@" + Unix seconds.
// Sunset (RFC 8594): HTTP-date. The sunset must not be earlier than the deprecation.
const deprecatedAt = new Date("2026-03-01T00:00:00Z");
const sunsetAt = new Date("2026-09-01T00:00:00Z");

export function deprecationHeaders(): Record<string, string> {
  if (sunsetAt < deprecatedAt) throw new Error("Sunset must not be earlier than Deprecation");
  return {
    Deprecation: `@${Math.floor(deprecatedAt.getTime() / 1000)}`,
    Sunset: sunsetAt.toUTCString(),
    Link: '<https://developer.example.com/orders-v1-migration>; rel="deprecation"; type="text/html"',
  };
}
```

A request to a `/v1/` route then carries `Deprecation: @1772323200` and
`Sunset: Tue, 01 Sep 2026 00:00:00 GMT`.

### The same in Python

```python
from datetime import datetime, timezone
from email.utils import format_datetime

DEPRECATED_AT = datetime(2026, 3, 1, tzinfo=timezone.utc)
SUNSET_AT = datetime(2026, 9, 1, tzinfo=timezone.utc)

def deprecation_headers() -> dict[str, str]:
    assert SUNSET_AT >= DEPRECATED_AT, "Sunset must not be earlier than Deprecation"
    return {
        "Deprecation": f"@{int(DEPRECATED_AT.timestamp())}",            # RFC 9745 structured Date
        "Sunset": format_datetime(SUNSET_AT, usegmt=True),              # RFC 8594 HTTP-date
        "Link": '<https://developer.example.com/orders-v1-migration>; rel="deprecation"; type="text/html"',
    }
```

## Patterns and anti-patterns

```text
✅ Do: add "currency" as an optional request field with a server-side default.
❌ Don't: make a new request field required in a minor release; every existing caller gets 400.

✅ Do: add "totalAmount" (string) next to "total" (number), deprecate "total", remove it in v2.
❌ Don't: change "total" from number to string in place.

✅ Do: state in the docs that clients must ignore unknown fields and accept unknown enum values.
❌ Don't: assume clients do; generated SDKs often fail on unknown enum values.

✅ Do: send Deprecation, Sunset and Link rel="deprecation" on every response of a deprecated operation.
❌ Don't: announce a sunset only in a blog post that the integrating team never reads.

✅ Do: run openapi_diff.py in CI against the published spec of the same major version.
❌ Don't: diff against the previous commit only; a series of small changes can add up to a break.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `openapi-diff` | `python3 scripts/openapi_diff.py OLD NEW [--allow RULE] [--allow-deprecated-removal] [--strict-enums] [--json]` | Structural contract changes between two OpenAPI 3.x documents with local `$ref`s resolved: removed paths, operations, success responses and media types; new required parameters, bodies and fields; removed or newly optional response fields; type, format and enum changes by direction; auth requirement changes | Behaviour changes with an unchanged schema (new validation rules, different defaults, changed semantics, error format changes), response headers, callbacks, webhooks, `pattern`/`min`/`max` constraints, readOnly/writeOnly; that the spec matches the implementation |

Exit codes: 0 no breaking change, 1 at least one, 2 invalid input (not OpenAPI 3.x, external or
unresolvable `$ref`, unknown `--allow` rule). Pair the diff with contract tests that run against
the real implementation.

## Checklist

- [ ] The published OpenAPI document for each live major version is in the repository and bundled.
- [ ] CI runs `openapi_diff.py` against it, and every WARN has a written decision.
- [ ] Breaking changes ship only as a new major version running beside the old one.
- [ ] Deprecated operations are marked `deprecated: true` and send `Deprecation`, `Sunset` and `Link` headers.
- [ ] Sunset dates are published and are not earlier than the deprecation dates.
- [ ] Usage of deprecated operations is measured per client, and remaining callers are contacted.
- [ ] Client guidance requires ignoring unknown fields and accepting unknown enum values.
- [ ] Consumer contract tests run in the provider pipeline for every internal consumer.

## Sharp edges

- **Generated clients are strict** — many SDK generators produce enums that throw on unknown
  values and models that fail on missing required fields. Response enum additions and
  required-to-optional changes break them even when hand-written clients would cope.
- **Defaults are part of the contract** — changing a parameter's default (page size, sort order)
  changes behaviour without any schema change. The diff cannot see it; call it out in review.
- **Error responses are contract too** — clients parse error bodies and branch on status codes.
  Changing 404 to 410, or the error schema, breaks them.
- **Auth scope creep** — adding a required scope locks out every existing token without that
  scope. Ship the scope as optional first, migrate clients, then require it.
- **`Deprecation` is a signal, not a behaviour change** — RFC 9745 says deprecation does not
  change the resource's behaviour; the operation must keep working until the sunset.
- **Unbundled specs** — the diff resolves only local `#/...` references; bundle multi-file specs
  before diffing so that a change in a shared schema file is not missed.

## Related skills

- `api-design` — designing the contract in the first place (original skill).
- `release-versioning` — versions, changelogs and release notes for the API and its SDKs.
- `service-communication` — choosing sync or async contracts between services.
- `reuse-and-compatibility` — compatibility rules for shared libraries.
- `test-architecture` — where contract tests sit in the test suite.
- `schema-migrations` — the database side of the same expand/contract approach.
- `software-lifecycle` — deprecation, sunset and the retirement stage.

## Reference files

| File | Read it when |
|---|---|
| [references/breaking-change-catalog.md](references/breaking-change-catalog.md) | You need the full list of change types by direction, or a versioning and deprecation policy template |
| [assets/examples/orders-v1.yaml](assets/examples/orders-v1.yaml) | You want a compact OpenAPI 3.0 example with `$ref`, `allOf`, recursion and security |

## Sources

- [RFC 9745, The Deprecation HTTP Response Header Field](https://www.rfc-editor.org/rfc/rfc9745.html) — Standards Track (March 2025); value is a structured-field Date; deprecation does not change behaviour; Sunset must not be earlier than Deprecation; `deprecation` link relation.
- [RFC 8594, The Sunset HTTP Header Field](https://rfc-editor.org/rfc/rfc8594.html) — Informational (May 2019); HTTP-date when the resource is likely to become unresponsive; `sunset` link relation.
- [Ian Robinson, Consumer-Driven Contracts: A Service Evolution Pattern](https://www.martinfowler.com/articles/consumerDrivenContracts.html) — provider, consumer and consumer-driven contracts; "must ignore" for unknown elements; providers check changes against consumer expectations.
- [OpenAPI Specification v3.1.1](https://spec.openapis.org/oas/v3.1.1) — parameters identified by name and location; path-level parameters overridden at operation level; operation-level security overrides top-level; `deprecated` on operations and parameters; request body `required` defaults to false.
