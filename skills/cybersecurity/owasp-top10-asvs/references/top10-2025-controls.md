# OWASP Top 10:2025 and ASVS 5.0 register

A register is evidence that a system has considered every OWASP Top 10:2025 category, chosen a
target ASVS level, and recorded who owns each decision. `scripts/top10_review.py` validates the
shape and the evidence rules; it does not test the system.

## Register shape

```yaml
system: Payments API
asvs:
  level: 2
  chapters: [V1, V2, V3, V4, V5, V6, V7, V8, V9, V10, V11, V12, V13, V14, V15, V16, V17]
controls:
  - {id: A01, status: mitigate, owner: platform-security, evidence: "https://example.com/a01"}
  - {id: A02, status: accept, owner: ciso-office, approver: CISO, review_by: "2026-12-31"}
  - {id: A03, status: transfer, owner: procurement, evidence: "https://example.com/a03"}
  - {id: A04, status: avoid, owner: app-security}
  - {id: A05, status: mitigate, owner: product-security, evidence: "https://example.com/a05"}
  - {id: A06, status: mitigate, owner: product-security, evidence: "https://example.com/a06"}
  - {id: A07, status: mitigate, owner: identity-team, evidence: "https://example.com/a07"}
  - {id: A08, status: transfer, owner: supply-chain, evidence: "https://example.com/a08"}
  - {id: A09, status: mitigate, owner: observability, evidence: "https://example.com/a09"}
  - {id: A10, status: avoid, owner: platform-security}
```

- `system` is a non-empty string.
- `asvs.level` is `1`, `2` or `3`.
- `asvs.chapters` is a non-empty list of `V1`-`V17`, with no duplicates.
- `controls` is a list with `A01`-`A10` exactly once, no unknown ids and no duplicates.
- `status` is `mitigate`, `accept`, `transfer` or `avoid`.
- `owner` is required on every control.
- `mitigate` and `transfer` need `evidence`: an `http(s)` URL or a path that exists next to the
  register.
- `accept` needs `approver` and `review_by` in `YYYY-MM-DD` form; the date must be real.
- `avoid` needs only `owner`; `evidence` and `approver` are not required.

`--min-chapters N` produces the `thin-coverage` WARN when the register lists fewer than N distinct
chapters. The default is 0, so the gate applies no coverage threshold of its own; `--strict` promotes
the warning to a failure.

## OWASP Top 10:2025 categories

The names below are the published 2025 category names.

| ID | Name | Evidence the register should point to | ASVS anchor used here |
|---|---|---|---|
| A01 | Broken Access Control | Access matrix, object-level tests, cross-tenant negative tests | V8 8.2.1 and 8.2.2 |
| A02 | Security Misconfiguration | Hardening baseline, configuration diff, secret rotation record | V13 13.1.4 and 13.2.1 |
| A03 | Software Supply Chain Failures | SBOM, pinned dependencies, supplier review, provenance | No single chapter asserted |
| A04 | Cryptographic Failures | Crypto inventory, key management, algorithm review | No single chapter asserted |
| A05 | Injection | Parameterized-query tests, command argument tests, encoder tests | V1 1.2.4 |
| A06 | Insecure Design | Threat model, abuse cases, business-logic limits | No single chapter asserted |
| A07 | Authentication Failures | Authentication tests, MFA and recovery review | No single chapter asserted |
| A08 | Software or Data Integrity Failures | Signing, provenance, integrity checks for updates | No single chapter asserted |
| A09 | Security Logging and Alerting Failures | Log inventory, alert routing test, retention decision | V16 16.1.1, 16.2.1 and 16.2.5 |
| A10 | Mishandling of Exceptional Conditions | Error-path tests, fail-closed review, exception handling | No single chapter asserted |

## ASVS 5.0 chapters cited

The register can list any V1-V17 chapters; this skill verifies claims only from these four chapter
files.

- **V1 Encoding and Sanitization** — 1.2.4 requires data selection or database queries to use
  parameterized queries, ORMs, entity frameworks, or equivalent protection against SQL Injection
  and other database injection attacks.
- **V8 Authorization** — 8.2.1 requires function-level access to be restricted to consumers with
  explicit permissions. 8.2.2 requires data-specific access to be restricted to explicit
  permissions to mitigate IDOR and BOLA.
- **V13 Configuration** — 13.1.4 requires documentation of critical secrets and a rotation
  schedule. 13.2.1 requires backend component communication to be authenticated with individual
  service accounts, short-term tokens or certificates, not unchanging shared credentials.
- **V16 Security Logging and Error Handling** — 16.1.1 requires a logging inventory that records
  what is logged, formats, storage, use, access control and retention. 16.2.1 requires log metadata
  for timeline investigation, and 16.2.5 requires logging to respect the data protection level.

## Status semantics

| Status | Meaning | Required fields |
|---|---|---|
| `mitigate` | A control reduces the risk | `owner`, `evidence` |
| `accept` | The organisation accepts the residual risk | `owner`, `approver`, `review_by` |
| `transfer` | Another party carries the risk | `owner`, `evidence` |
| `avoid` | The risky activity is not performed | `owner` |

## Review questions

1. Does every A01-A10 row have an owner who can answer for it?
2. Is the ASVS level appropriate for the data and the exposure?
3. Are the listed chapters the ones the team actually assessed?
4. Does every mitigate or transfer row point to evidence a reviewer can open?
5. Does every accepted risk have a named approver and a near-term review date?
6. Would the register still be true after the next release?
