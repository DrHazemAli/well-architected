# Breaking change catalog and deprecation policy

"Breaking" means a client that worked against the old contract can fail against the new one
without changing its code. Direction matters: requests are written by clients, responses are read
by them.

## Requests (what clients send)

| Change | Classification | `openapi_diff.py` rule |
|---|---|---|
| New optional parameter or field | Additive | `added-optional-param` (INFO) |
| New required parameter, or optional → required | Breaking | `new-required-param` |
| New required body property, or optional → required | Breaking | `new-required-field` |
| Request body becomes required | Breaking | `new-required-body` |
| Parameter or property removed | Risky: breaks clients if the server rejects unknown inputs | `removed-param`, `removed-request-field` (WARN) |
| Type narrowed (number → integer, string → enum, nullable → non-null) | Breaking | `type-changed`, `enum-value-removed` |
| Type widened (integer → number, value added to an enum) | Additive | INFO or nothing |
| Request media type removed | Breaking | `removed-media-type` |
| New validation rule (max length, pattern) on an existing field | Breaking for clients that send values outside it | Not detected; review |

## Responses (what clients read)

| Change | Classification | `openapi_diff.py` rule |
|---|---|---|
| New property | Additive for tolerant readers | `added-response-field` (INFO) |
| Property removed | Breaking | `removed-response-field` |
| Required → optional (may be absent) | Breaking | `response-field-optional` |
| Type changed, or `null` now possible | Breaking | `type-changed` |
| Enum value added | Risky: breaks exhaustive switches and strict deserialisers | `enum-value-added` (WARN, FAIL with `--strict-enums`) |
| Enum value removed | Additive for readers | INFO |
| Success status code removed | Breaking | `removed-success-response` |
| New success status code (for example 202 next to 200) | Risky | `added-success-response` (WARN) |
| Documented error status removed | Risky | `removed-error-response` (WARN) |
| Response media type removed | Breaking | `removed-media-type` |
| `format` changed (int32 → int64) | Risky: overflows 32-bit clients | `format-changed` (WARN) |

## Operations and security

| Change | Classification | Rule |
|---|---|---|
| Path or method removed | Breaking (WARN with `--allow-deprecated-removal` if it was deprecated) | `removed-path`, `removed-operation` |
| Path variable renamed (`{id}` → `{orderId}`) | Not a change for clients | none |
| `operationId` changed | Risky: generated SDK method names change | `operation-id-changed` (WARN) |
| Auth added where anonymous access worked | Breaking | `changed-auth` |
| Scope added to the only accepted requirement | Breaking | `changed-auth` |
| New alternative way to authenticate | Additive | none |

## Versioning strategies

| Strategy | Example | Notes |
|---|---|---|
| Major version in the path | `/v2/orders` | Visible in logs and routing; old and new deploy side by side |
| Version in a header or media type | `Accept: application/vnd.example.orders.v2+json` | Same URL, so caches must `Vary` on the header |
| Version in a query parameter | `?api-version=2026-01-01` | Easy to add; date-based values make the timeline explicit |
| No versions, additive only, plus new resources | `/orders` forever, `/orders-v2` only if forced | Works when breaking changes are truly rare |

Whichever you choose: version the contract, not each endpoint independently; one major version is
one OpenAPI document; and breaking changes never ship inside an existing major version.

## Deprecation policy template

1. **Announce**: mark `deprecated: true` in the OpenAPI document; publish migration notes.
2. **Signal**: every response from the deprecated operation carries
   `Deprecation: @<unix-seconds>` (RFC 9745), `Sunset: <HTTP-date>` (RFC 8594, not earlier than the
   deprecation) and `Link: <migration-doc>; rel="deprecation"`.
3. **Measure**: calls per client id to deprecated operations, weekly.
4. **Contact**: owners of remaining clients at fixed points before the sunset.
5. **Sunset**: remove with `openapi_diff.py --allow-deprecated-removal`; return a clear error
   (for example 410 Gone with a link) for a grace period if your platform allows it.

Choose the minimum window per audience (internal, partner, public) and write it down; the RFCs do
not set one.

## Sources

- [RFC 9745, The Deprecation HTTP Response Header Field](https://www.rfc-editor.org/rfc/rfc9745.html)
- [RFC 8594, The Sunset HTTP Header Field](https://rfc-editor.org/rfc/rfc8594.html)
- [Ian Robinson, Consumer-Driven Contracts](https://www.martinfowler.com/articles/consumerDrivenContracts.html)
- [OpenAPI Specification v3.1.1](https://spec.openapis.org/oas/v3.1.1)
