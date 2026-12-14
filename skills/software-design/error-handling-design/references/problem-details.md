# Problem Details (RFC 9457) in one page

RFC 9457 defines a JSON (and XML) format for machine-readable error details in HTTP responses. It
obsoletes RFC 7807; the member names and the `application/problem+json` media type are the same.

## Members

| Member | JSON type | Meaning | Rules worth enforcing |
|---|---|---|---|
| `type` | string (URI reference) | Identifies the problem type | Absent means `about:blank`. Absolute URIs are recommended. Clients should not dereference it automatically. |
| `status` | number | The HTTP status code of this occurrence | Advisory, but the generator must use the same code in the actual response. |
| `title` | string | Short summary of the problem type | Should not change between occurrences, except for localization. |
| `detail` | string | Explanation of this occurrence | Should help the client correct the problem, not give debugging information. |
| `instance` | string (URI reference) | Identifies this occurrence | When not dereferenceable it is a unique id for the occurrence; absolute URIs are recommended. |

A member whose value has the wrong JSON type must be ignored by consumers, so a `"status": "404"`
string is lost. Clients must ignore extension members they do not recognise.

## Extension members

Add fields that clients need to act on, such as the list of invalid fields, a balance, or a
retry time. RFC 9457 asks that extension names start with a letter, use only letters, digits and
`_`, and be three characters or longer, so they also work in formats other than JSON.

```json
{
  "type": "https://errors.example.com/validation",
  "title": "Your request is not valid",
  "status": 422,
  "detail": "2 fields need attention.",
  "instance": "urn:uuid:6f1c2a9e-4b7d-4c1e-9a55-0b8c3d2e7f10",
  "errors": [
    {"pointer": "/quantity", "detail": "must be greater than 0"},
    {"pointer": "/shippingAddress/postalCode", "detail": "is required"}
  ]
}
```

## Defining a problem type

RFC 9457 asks a new problem type definition to document:

1. a type URI (typically `https`),
2. a short title,
3. the HTTP status code it is used with,

plus any extension members. Keep the catalogue next to the API description (OpenAPI) and give each
type a page at its URI that explains causes and fixes, even though clients should not fetch it
automatically.

## `about:blank`

`about:blank` means "no meaning beyond the status code". Its title should be the status phrase
for the code (it may be localized). Use it for generic responses such as 429 or 503 from
infrastructure; give anything a client should handle differently its own type.

## Choosing a status code

| Situation | Status | Note |
|---|---|---|
| Malformed request (cannot parse) | 400 Bad Request | |
| Well-formed but invalid content (validation) | 422 Unprocessable Content | Many APIs use 400 for both; pick one and document it |
| Not authenticated | 401 Unauthorized | With a `WWW-Authenticate` header |
| Authenticated but not allowed | 403 Forbidden, or 404 to hide existence | |
| Resource absent | 404 Not Found | |
| State conflict (already paid, duplicate) | 409 Conflict | |
| Precondition (`If-Match`) failed | 412 Precondition Failed | |
| Too many requests | 429 Too Many Requests | With `Retry-After` when known |
| Bug or unexpected failure | 500 Internal Server Error | Generic body, `instance` id, cause in logs |
| Dependency unavailable | 502 Bad Gateway, 503 Service Unavailable or 504 Gateway Timeout | 503 with `Retry-After` when the outage is known to be temporary |

Status phrases above are the IANA registry descriptions, which `scripts/error_contract.py` uses
for the `about:blank` title check.

## Security

RFC 9457's security considerations warn against exposing implementation details such as stack
dumps through problem details. Keep exception messages, SQL, hostnames, file paths and internal
ids out of `title`, `detail` and extensions; log them under the occurrence id and return only that id.
