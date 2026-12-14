---
name: owasp-top10-asvs
description: >-
  Reviews one system against the OWASP Top 10:2025 and ASVS 5.0 by validating a written
  register: the system name, target ASVS level, V1-V17 chapter coverage, one decision for
  each A01-A10 category, status, owner, evidence, accepted-risk approver and review date.
  Use when the user needs an OWASP Top 10 review, an ASVS gap assessment, a security
  register for a release or audit, or a repeatable gate that rejects missing controls,
  unknown ids, duplicates and reason-free accepted risk.
license: MIT
metadata:
  category: cybersecurity
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "OWASP Top 10 2025, ASVS 5.0, security register, risk acceptance, access control, injection, security logging, compliance"
---

# OWASP Top 10 and ASVS review

A security review is only as good as the record it leaves. This skill validates that record: one
system, a target ASVS level, the chapters in scope, and a decision for every OWASP Top 10:2025
category. The register does not prove the controls work; it proves that each risk has an owner,
a status and evidence a reviewer can open.

## When to use

- A release, audit or customer questionnaire needs an OWASP Top 10:2025 position.
- A team is choosing an ASVS 5.0 level and recording which chapters it assessed.
- Security wants one register that shows mitigate, accept, transfer or avoid for A01-A10.
- A reviewer needs to see evidence and accepted-risk approvals in one file.
- You want a CI gate that rejects an incomplete or malformed register.

## When not to use

- You need to test the controls, not record them: use `injection-defense` or a DAST/SAST tool.
- The question is authorization design rather than a review: use `authorization-design`.
- The question is archive handling: use `compression-and-archive-security`.
- The question is an AI agent boundary: use `ai-application-security`.
- The question is a general secure-coding baseline: use `security-practices`.
- You need a penetration-test report or exploit evidence: this register records decisions only.

## Core principles

1. **One system, one register.** A register that mixes services cannot answer who owns a risk or
   which ASVS level applies.
2. **Every category gets a decision.** A01-A10 appear exactly once. Missing is not the same as
   accepted, and a duplicate hides which decision is current.
3. **The level is a target, not a badge.** Record the ASVS level the system is being assessed
   against, then list the chapters actually in scope.
4. **Evidence must be openable.** A mitigate or transfer row points to a path or URL a reviewer can
   reach; an accepted risk needs an approver and a review date.
5. **Coverage is an explicit policy.** The register lists the chapters assessed; set
   `--min-chapters N` to make a shortfall visible, and `--strict` to fail a release gate. The
   standard defines the chapters, not a minimum count.
6. **Unknown ids fail closed.** A typo such as `A11` or `V18` is rejected rather than ignored.
7. **A register is not a test result.** It records ownership and evidence; the evidence still has
   to be true.

## Workflow

1. **Name the system and the target level.** Use one system and an ASVS level of 1, 2 or 3.
2. **List the ASVS chapters in scope.** Use V1-V17, no duplicates; `--min-chapters N` produces a
   WARN when the list is shorter than the project minimum.
3. **Record one row per Top 10 category.** A01-A10, each exactly once, with an owner and a status.
4. **Attach evidence for mitigate and transfer.** Use an `http(s)` URL or a path next to the
   register; the path must exist.
5. **Record accepted risk properly.** Use an approver and `review_by: YYYY-MM-DD` with a real date.
6. **Run the gate.** Default warnings are visible; use `--strict` for a release or audit gate.
7. **Re-review on change.** Re-run the register after a release, a scope change or an expiry.

## Decision guide

| Situation | Prefer | Because |
|---|---|---|
| Control is in place | `status: mitigate` plus evidence | The reviewer can verify the claim |
| Risk is contracted away | `status: transfer` plus the contract or supplier evidence | Ownership is explicit |
| Risk is accepted | `status: accept` plus approver and review date | Acceptance is time-bound and owned |
| Activity is not performed | `status: avoid` plus owner | The decision is recorded without false evidence |
| Fewer chapters than the project minimum | Set `--min-chapters N` and treat the WARN as a decision | The threshold is the project's, not the standard's |
| Release gate | `--strict` | A warning is not silently shipped |
| Evidence is a URL | Store the URL without fetching it in the gate | The gate has no network dependency |

## Examples

TypeScript: check that the register has one row for every Top 10 category.

```ts
type Control = { id: string; status: "mitigate" | "accept" | "transfer" | "avoid" };
const required = Array.from({ length: 10 }, (_, i) => `A${String(i + 1).padStart(2, "0")}`);
export function gaps(controls: Control[]): string[] {
  const seen = new Set(controls.map((control) => control.id));
  return required.filter((id) => !seen.has(id));
}
const controls: Control[] = required.map((id) => ({ id, status: "mitigate" }));
if (gaps(controls).length !== 0) throw new Error("register incomplete");
console.log("typescript", controls.length);
```

Go: the same completeness check at build time.

```go
package main

import "fmt"

func gaps(controls []string) []string {
	seen := map[string]bool{}
	for _, id := range controls {
		seen[id] = true
	}
	var missing []string
	for i := 1; i <= 10; i++ {
		id := fmt.Sprintf("A%02d", i)
		if !seen[id] {
			missing = append(missing, id)
		}
	}
	return missing
}

func main() {
	controls := []string{"A01", "A02", "A03", "A04", "A05", "A06", "A07", "A08", "A09", "A10"}
	if len(gaps(controls)) != 0 {
		panic("register incomplete")
	}
	fmt.Println("go", len(controls))
}
```

YAML register: one system, level 2, all 17 chapters and all 10 categories.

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

Run the register gate:

```bash
python3 scripts/top10_review.py assets/examples/register-complete.yaml
```

## Patterns and anti-patterns

```text
✅ Do: record a valid ASVS level.
  asvs:
    level: 2
❌ Don't: invent a level outside the scale.
  asvs:
    level: 4

✅ Do: list the chapters actually assessed.
  asvs:
    chapters: [V1, V2, V3, V4, V5, V6, V7, V8, V9, V10, V11, V12, V13, V14, V15, V16, V17]
❌ Don't: list only two chapters and call the review complete.
  asvs:
    chapters: [V1, V2]

✅ Do: give every Top 10 category exactly one row.
  controls:
    - {id: A01, status: mitigate, owner: platform-security, evidence: "https://example.com/a01"}
    - {id: A10, status: avoid, owner: platform-security}
❌ Don't: omit a category or repeat one.
  controls:
    - {id: A01, status: mitigate, owner: platform-security, evidence: "https://example.com/a01"}
    - {id: A01, status: avoid, owner: platform-security}

✅ Do: attach evidence to mitigate and transfer.
  - {id: A05, status: mitigate, owner: product-security, evidence: "https://example.com/a05"}
❌ Don't: leave a mitigate row without evidence.
  - {id: A05, status: mitigate, owner: product-security}

✅ Do: give accepted risk an approver and a real review date.
  - {id: A02, status: accept, owner: ciso-office, approver: CISO, review_by: "2026-12-31"}
❌ Don't: accept risk with a loose date and no approver.
  - {id: A02, status: accept, owner: ciso-office, review_by: "next year"}
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Complete register | `python3 scripts/top10_review.py assets/examples/register-complete.yaml` | All categories, chapters, owners, evidence and approvals validate | That the evidence is true |
| Incomplete register | `python3 scripts/top10_review.py assets/examples/register-incomplete.yaml` | Missing, duplicate, unknown and invalid rows fail by rule | That a fixed register is accurate |
| Thin coverage | `python3 scripts/top10_review.py assets/examples/register-thin.yaml --min-chapters 12` | Six chapters produce a visible `thin-coverage` WARN and exit 0 | That the excluded chapters are unnecessary |
| Strict gate | `python3 scripts/top10_review.py assets/examples/register-thin.yaml --min-chapters 12 --strict` | The same WARN fails the gate | That every warning is a defect |
| JSON contract | `python3 scripts/top10_review.py PATH --json` | CI can read `schema_version`, `tool` and `ok` | The quality of the decision |

## Checklist

- [ ] One system and one target ASVS level are recorded.
- [ ] Chapters are valid V1-V17 ids, with no duplicates.
- [ ] A01-A10 appear exactly once, with no unknown ids.
- [ ] Every row has an owner and a status from the four allowed values.
- [ ] Every mitigate and transfer row has an openable evidence path or URL.
- [ ] Every accepted risk has an approver and a real YYYY-MM-DD review date.
- [ ] The release gate runs with `--strict`.
- [ ] The register is re-reviewed after a release or scope change.

## Sharp edges

- **A register is not a control test.** It records evidence and ownership; the evidence can still be
  stale or wrong.
- **URLs are not fetched.** The gate accepts an `http(s)` URL but has no network; a link check is a
  separate job.
- **Paths are relative to the register.** A relative evidence path must exist next to the YAML file,
  not next to your shell.
- **A coverage shortfall is only a WARN.** The default has no minimum; `--min-chapters N` sets one,
  and `--strict` fails it for a release or audit gate.
- **Duplicate YAML keys are invisible to PyYAML.** Duplicate *list entries* are rejected; do not rely
  on the parser to catch a repeated mapping key.
- **`accept` is time-bound.** The validator checks the date format and that the date is real; it does
  not compare it with today.
- **Quote `review_by`.** PyYAML may parse an unquoted date as a date object; the register expects a
  string in `YYYY-MM-DD` form.
- **The Top 10 is a category map, not a test plan.** A row is a decision, not proof that the
  category is eliminated.

## Related skills

- `security-practices` — the wider secure-coding baseline.
- `injection-defense` — testing injection sinks behind A05.
- `authorization-design` — access-control design behind A01.
- `ai-application-security` — agent and model boundaries.
- `compression-and-archive-security` — archive upload controls.
- `test-architecture` — where evidence-producing tests live.

## Reference files

| File | Read it when |
|---|---|
| [references/top10-2025-controls.md](references/top10-2025-controls.md) | You need the A01-A10 evidence map, ASVS chapter claims or register field rules |

## Sources

- [OWASP Top 10:2025](https://owasp.org/Top10/2025/): lists A01 Broken Access Control, A02 Security
  Misconfiguration, A03 Software Supply Chain Failures, A04 Cryptographic Failures, A05 Injection,
  A06 Insecure Design, A07 Authentication Failures, A08 Software or Data Integrity Failures, A09
  Security Logging and Alerting Failures, and A10 Mishandling of Exceptional Conditions.
- [OWASP Application Security Verification Standard](https://owasp.org/www-project-application-security-verification-standard/):
  the project page identifies ASVS 5.0.
- [ASVS 5.0 V1 Encoding and Sanitization](https://github.com/OWASP/ASVS/blob/master/5.0/en/0x10-V1-Encoding-and-Sanitization.md):
  1.2.4 requires parameterized queries, ORMs, entity frameworks or equivalent protection against
  SQL Injection and other database injection attacks.
- [ASVS 5.0 V8 Authorization](https://github.com/OWASP/ASVS/blob/master/5.0/en/0x17-V8-Authorization.md):
  8.2.1 requires function-level access for consumers with explicit permissions; 8.2.2 requires
  data-specific access to mitigate IDOR and BOLA.
- [ASVS 5.0 V13 Configuration](https://github.com/OWASP/ASVS/blob/master/5.0/en/0x22-V13-Configuration.md):
  13.1.4 requires a critical-secrets inventory and rotation schedule; 13.2.1 requires authenticated
  backend communication with individual service accounts, short-term tokens or certificates.
- [ASVS 5.0 V16 Security Logging and Error Handling](https://github.com/OWASP/ASVS/blob/master/5.0/en/0x25-V16-Security-Logging-and-Error-Handling.md):
  16.1.1 requires a logging inventory; 16.2.1 requires log metadata for timeline investigation; and
  16.2.5 requires logging to respect the data protection level.
