---
name: internal-leak-scan
description: >-
  Scans build outputs, source maps, API responses, logs and error payloads for project-scoped
  internal material: internal paths and folders, object keys, literal values and patterns defined
  in .well-architected/internal-leaks.yaml. Use when the user asks whether an internal file, key or
  value leaks to clients, checks a build or response for internal fields, reviews a stack trace or
  source map, or sets up an internal-leak gate or edit hook. Deterministic, masks matched values,
  and requires a reason for every suppression.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  author_github: "DrHazemAli"
  tags: "internal leak, data leak, leak scan, internal files, internal folders, internal keys, internal values, source map leak, stack trace leak, api response leak, build output leak, confidential, data exposure, leak prevention, redaction"
---

# Internal Leak Scan

Internal material escapes in ordinary places: a serializer includes `internal_cost`, a source map
points at `src/internal/pricing.ts`, a stack trace exposes a server path, a callback URL carries an
internal hostname, or a debug log prints a value that only the internal team should see. Secret
scanners catch credentials and PII scanners catch personal data; this skill catches the project's
own internal files, folders, keys, values and patterns.

## When to use

- Checking build output, source maps, bundles, public files or a release artifact for internal paths or fields.
- Checking API responses, GraphQL payloads, webhook bodies, logs or error traces for internal keys or values.
- Defining a project-scoped list of internal paths, keys, values and patterns before a public release.
- Adding a commit, branch or CI gate that prevents internal material from being published.
- Enabling the optional edit hook so a write containing an internal key or value is blocked before it lands.

## When not to use

- Live credentials, tokens, private keys or connection-string passwords: use the `secret-scan` hook and `security-practices`.
- Personal data such as emails, phones, cards, IBANs or IP addresses: use `privacy-engineering` and `pii-scan`.
- Authorization and tenant isolation: use `authorization-design` and `multi-tenancy-architecture`.
- Binary analysis, encrypted data or a proof that nothing leaks: this scanner checks text and JSON it can read.

## Core principles

1. **The project defines internal.** There is no universal list of internal names. The manifest is
   the contract; an empty manifest would either miss everything or flag everything.
2. **Scan the outbound surface.** Build outputs, source maps, responses, logs and error payloads are
   the targets. Scanning source trees will flag the internal source itself, which is not a leak.
3. **Point at the rule and the location.** Every finding carries a `rule` and a `locator`:
   `file:line:column` for text, `file:$.path` for JSON keys.
4. **Never echo the internal value.** Reports mask values and hashes where needed; CI logs are not a
   second leak.
5. **Suppression needs a reason.** Inline `internal-leak-scan: allow reason=<why>` and manifest
   `allow` entries both need a reason; a reasonless marker is itself a FAIL.
6. **Static and runtime are different layers.** The scanner is deterministic on files or captured
   payloads. Capturing a live response is a smoke test. A middleware that checks every response is a
   runtime guardrail.

## Workflow

1. **Write the manifest** at `.well-architected/internal-leaks.yaml` (or pass `--manifest`). Start
   from `assets/examples/manifest.yaml` and `wa leaks init`.
2. **Name the rules.** Add internal path globs, exact object keys, literal values and named regex
   patterns. Keep values at least four characters and keys specific.
3. **Decide review exceptions.** Add `allow` entries with a reason for directories that intentionally
   carry fixtures, or use an inline marker with a reason on a single line.
4. **Scan artifacts and captures.**
   `python3 scripts/internal_leak_scan.py scan build dist response.json --manifest .well-architected/internal-leaks.yaml`
   or `wa leaks scan build dist response.json`.
5. **Capture runtime output** with a smoke test or test run: hit the endpoint or command and save
   the response, log or trace to a temporary file, then scan that file. Use `-` to scan a piped
   payload as `<stdin>`.
6. **Fix findings at the source.** Remove the internal field from the serializer, exclude the
   internal path from the build, strip source maps from public artifacts, redact the value before
   logging. Do not blanket-suppress.
7. **Gate it.** Add an `internal-leak-scan` entry to `.well-architected/gate.yaml` for build outputs
   and released trees, and optionally enable the edit hook.

## Decision guide

| If... | Rule |
|---|---|
| An internal folder is copied into `dist/` or a bundle | `paths` glob plus `files` / scan target; fix the build copy step |
| A source map references `src/internal/...` | `paths` literal prefix catches it in the `.map` or bundle comment; do not publish maps for internal code |
| An API response contains `_debug` or `internal_cost` | Add the key to `keys`; fix the serializer or response projection |
| A log line prints `payments.internal` | Add the value to `values`; redact the log at the source |
| A stack trace shows a server path | Scan error payloads with the internal path prefixes; map errors before returning them |
| A test fixture must contain an internal value | Put it under a path matched by an `allow` entry with a reason, or use `tests/**` |
| A single reviewed false positive remains | Inline `internal-leak-scan: allow reason=<specific>` on the same line |
| You need to know whether the running app leaks it | Capture the response in a smoke test, then run the scanner on the capture |
| The payload is binary, encrypted or larger than 5 MB | The scanner skips it; inspect it with the right parser or a targeted probe |

## Examples

Manifest:

```yaml
version: 1

paths: ["src/internal/**", "docs/private/**"]
keys: ["internal_cost", "_debug"]
values: ["payments.internal", "proj-orion"]

patterns:
  - rule: internal-hostname
    regex: '\b[a-z0-9.-]+\.(?:internal|corp|intranet)\b'
    description: "internal hostname"

allow:
  - path: "tests/**"
    reason: "fixtures use reserved example values"
```

Scan a build plus a captured response:

```bash
python3 scripts/internal_leak_scan.py scan dist response.json \
  --manifest .well-architected/internal-leaks.yaml
```

Finding shape:

```json
{
  "rule": "internal-key",
  "severity": "FAIL",
  "locator": "response.json:$.order.internal_cost",
  "message": "internal object key"
}
```

## Patterns and anti-patterns

- **Do** scan the build output and captured responses, not the whole source tree.
- **Do** keep the manifest small and specific; add each name when it becomes internal.
- **Do** redact at the source (serializer, logger, build step), not only in the scan output.
- **Do** capture a live response through a smoke test and scan the capture; do not make the
  deterministic check perform network calls.
- **Do** give every exception a reason and an owner.
- **Do not** put raw internal values in CI annotations or pull-request comments.
- **Do not** suppress a key globally because one endpoint legitimately needs it; scope the allow path
  or fix that endpoint.
- **Do not** rely on minification as redaction; strings and keys still appear.

## Verification

Run the check with its fixtures:

```bash
python3 tools/repo/run_checks.py --only internal-leak-scan
```

Expected behaviour:

- Clean response and log pass with zero findings.
- Leaky output reports `internal-key`, `internal-value`, `internal-path`, `internal-hostname`,
  `private-ip` and `suppression-without-reason` with locators, without printing raw values.
- `tests/**` allow entries suppress reviewed fixtures.
- A manifest allow entry without a reason is invalid input (exit 2).

## Checklist

- [ ] `.well-architected/internal-leaks.yaml` exists and is reviewed with the release owner.
- [ ] Every internal path, key, value and pattern has a clear owner and purpose.
- [ ] Build output, source maps, response captures and error payloads are scanned.
- [ ] Findings are fixed at the serializer, logger or build step.
- [ ] Every allow entry and inline suppression has a reason and a narrow scope.
- [ ] The gate or optional hook runs on the project's release path.

## Sharp edges

- The scanner only reads text and JSON. Minified, encrypted, compressed or binary payloads may hide
  a value; decode them with the appropriate tool first.
- Short values and common keys cause noise. Keep `values` specific, use `min_value_length`, and
  choose keys that are truly internal.
- A clean scan proves nothing about runtime code paths you did not execute or capture.
- A leak scanner is evidence and a gate, not an authorization boundary. Fix the control that allowed
  the data to be returned.

## Related skills

- `privacy-engineering` for personal data and inventory rules.
- `security-practices` for credentials and secure coding.
- `ai-application-security` for model and agent data boundaries.
- `observability-engineering` for log redaction.
- `software-supply-chain` for artifact integrity.

## Reference files

- [references/manifest-and-runtime.md](references/manifest-and-runtime.md)
- [assets/examples/manifest.yaml](assets/examples/manifest.yaml)
