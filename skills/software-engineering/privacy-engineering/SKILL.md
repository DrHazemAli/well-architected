---
name: privacy-engineering
description: >-
  Builds privacy into systems that handle personal data: a data inventory with classification,
  purpose, legal basis, retention and owner per field, data minimisation, retention jobs,
  pseudonymisation versus anonymisation, erasure and access requests (DSAR) across every copy, and
  keeping personal data out of logs, fixtures and repositories, with a deterministic tool that
  validates the inventory and scans files for emails, phone numbers, IPs, Luhn-valid card numbers
  and mod-97-valid IBANs, printing masked values only. Use when the user mentions PII, personal
  data, GDPR, data inventory, record of processing, retention policy, right to be forgotten, DSAR,
  pseudonymisation, anonymisation, data minimisation or "is there PII in this repo/log".
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "privacy, pii, personal data, gdpr, data inventory, retention, pseudonymisation, anonymisation, dsar, erasure, data minimisation"
---

# Privacy Engineering

Privacy engineering turns data-protection principles into properties you can check in code and
data: every personal field is known, has a reason to exist, a lawful basis, an owner and an expiry;
nothing is collected or copied that the purpose does not need; personal data never leaks into
logs, test fixtures or repositories; and a request to erase a person reaches every copy. This
skill is engineering guidance, **not legal advice**: lawyers and your data protection officer
decide legal bases, retention periods and exemptions; engineers make those decisions enforceable
and provable.

## When to use

- Designing a schema, event, log line or analytics pipeline that touches personal data.
- Building or reviewing a data inventory (record of processing) or retention policy.
- Implementing erasure or access requests, or a retention purge job.
- Choosing between pseudonymisation and anonymisation for analytics, testing or sharing.
- Checking a repository, fixture set or log sample for personal data before it spreads.

## When not to use

- Access control to personal data (who may read which record): use `authorization-design`.
- Compliance programmes, threat models and control mapping: use `threat-modeling-compliance`.
- Secret scanning, encryption and secure coding in general: use `security-practices`.
- Structured logging and telemetry pipelines: use `observability-engineering` (apply this skill's
  redaction rules there).

## Core principles

1. **Inventory first.** You cannot minimise, retain, secure or erase what you have not listed. Each
   field gets a classification; each personal field gets a purpose, legal basis, retention period
   and owner.
2. **Collect and keep the minimum.** GDPR Article 5(1)(c): adequate, relevant and limited to what
   is necessary for the purpose. Drop fields, coarsen values (year not birth date, region not
   address) and aggregate before storing.
3. **Every personal field expires.** Article 5(1)(e) storage limitation: identifiable no longer than
   necessary. Retention is a number of days enforced by a job, not a sentence in a policy.
4. **Pseudonymised is still personal.** Pseudonymisation (Art. 4(5)) means data can no longer be
   attributed to a person *without additional information kept separately*; Recital 26 says such
   data is still personal data. Only truly anonymous data falls outside the GDPR, and anonymity
   must hold against linkage with other data, which is hard.
5. **Erasure reaches every copy.** Primary stores, replicas, caches, search indexes, analytics,
   exports, processors, logs and backups. Article 17 requires erasure without undue delay when a
   ground applies, with listed exceptions (legal obligation, legal claims and others).
6. **Keep personal data out of logs, tests and repos.** Redact at the source, use synthetic or
   reserved test data (`example.com`, `192.0.2.0/24`), and scan for leaks in CI.
7. **Privacy decisions are recorded and testable.** Accountability (Art. 5(2)) means you can show
   compliance: the inventory is versioned, the checks run in CI, the purge job has metrics.

## Workflow

1. **Build the inventory** per dataset and field in the format of
   `assets/examples/inventory-good.yaml` (classification, purpose, legal_basis, retention_days,
   owner, and per dataset an `erasure` method). Legal basis and retention come from your DPO or
   legal team.
2. **Validate it:** `python3 scripts/pii_scan.py inventory data-inventory.yaml --max-retention-days 3650`
   (or `wa check run privacy-engineering pii-scan -- inventory data-inventory.yaml`). Fix every FAIL.
3. **Minimise.** For each personal field ask: does the purpose need it, at this precision, for this
   long? Remove or coarsen what fails, and update the inventory.
4. **Enforce retention** with a scheduled purge (or partition drop, or TTL) per dataset, driven by
   the inventory's `retention_days`, with a metric for rows deleted and rows overdue.
5. **Pseudonymise for internal analytics** with a keyed hash or tokenisation whose key lives in a
   secrets manager away from the data; treat the output as personal data.
6. **Implement erasure and access requests** as a workflow that fans out to every system in the
   inventory, records completion per system, and handles exemptions (`legal-hold`) explicitly
   (see [references/dsar-and-retention.md](references/dsar-and-retention.md)).
7. **Scan for leaks** in CI: `python3 scripts/pii_scan.py scan . --exclude 'docs/*'`; suppress a
   reviewed false positive with `pii-scan: ignore` and a reason on that line.
8. **Re-run both modes** whenever a schema, event or log format changes.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| Analysts need to join records about the same person | Keyed hash (HMAC) or tokenisation, key held separately | Stable join key without raw identifiers; still personal data |
| Data leaves the organisation or is published | Aggregation or anonymisation reviewed for re-identification | Pseudonymised data is still personal and linkable |
| Tests need realistic data | Synthetic data with reserved domains and documentation IP ranges | Copies of production data multiply erasure and breach scope |
| A field is "nice to have" | Do not collect it | Data minimisation; every field adds retention and erasure work |
| Finance must keep invoices but the customer asks for erasure | Keep the record under a legal-obligation exemption, erase the rest | Article 17(3) exceptions; decided by legal, recorded per dataset |
| Logs need to correlate a user's requests | Log a pseudonymous id, never email or name | Logs are copied widely and kept long |
| Backups cannot delete single records | Short backup retention plus re-applying erasures after any restore | Restores must not resurrect erased people |
| A plain hash of an email or phone number is proposed | A keyed hash (HMAC) instead | The input space is small enough to guess and hash every candidate |

## Examples

### Pseudonymisation with a separately kept key

Python, TypeScript and Go produce the same pseudonym for the same key and input
(`b79266b9…39ed` for `ada@example.com` with the demo key), so services in different stacks can
join on it.

```python
import hashlib
import hmac

def pseudonymise(value: str, key: bytes) -> str:
    normalised = value.strip().lower().encode("utf-8")
    return hmac.new(key, normalised, hashlib.sha256).hexdigest()
```

```typescript
import { createHmac } from "node:crypto";

export function pseudonymise(value: string, key: Buffer): string {
  return createHmac("sha256", key).update(value.trim().toLowerCase(), "utf8").digest("hex");
}
```

```go
func Pseudonymise(key []byte, value string) string {
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(strings.ToLower(strings.TrimSpace(value))))
	return hex.EncodeToString(mac.Sum(nil))
}
```

The key is the "additional information" of Article 4(5): keep it in a secrets manager, never in
the same store as the pseudonyms. Rotating it breaks old joins, which is sometimes the point.

### Retention purge driven by the inventory (SQL via Python)

```python
RETENTION_DAYS = 30                        # from the inventory, not a constant in code review
run_date = "2026-12-13"                    # passed in by the scheduler, so the rule is testable
db.execute("DELETE FROM web_events WHERE created_at < date(?, ?)",
           (run_date, f"-{RETENTION_DAYS} days"))
```

On a table with rows from 2026-01-01, 2026-11-30 and 2026-12-10 it deletes one row and keeps two.
On large tables, delete in batches or drop time partitions instead.

### Validating the inventory

```text
$ python3 scripts/pii_scan.py inventory assets/examples/inventory-gaps.yaml
FAIL: inventory clinic-portal: 2 datasets, 4 personal fields, 7 fail, 1 warn
dataset                fields  personal  max-retention  erasure
patients                    3         2          3650d  legal-hold
web_analytics               2         2           400d  -
[FAIL] missing-article9: patients.diagnosis_notes: special-category data without an article9_condition
[FAIL] missing-legal-basis: web_analytics.device_fingerprint: personal data without a legal_basis
[FAIL] missing-owner: web_analytics.device_fingerprint: no owner on the field or its dataset
[FAIL] missing-owner: web_analytics.ip_address: no owner on the field or its dataset
[FAIL] missing-purpose: web_analytics.device_fingerprint: personal data without a stated purpose
[FAIL] missing-retention: web_analytics.ip_address: personal data without retention_days
[FAIL] unclassified: patients.referral_source: no classification; every field needs one
[WARN] no-erasure-path: web_analytics: holds personal data but declares no erasure method (delete, anonymise or legal-hold)
```

### Scanning files (masked output)

```text
$ python3 scripts/pii_scan.py scan assets/examples/repo-leaky
FAIL: 8 possible personal-data values in 2 files (limit 0)
by type: card 2, email 0, iban 2, ipv4 2, phone 2
[phone] fixtures/customers.csv:2:31: ***58
[card] fixtures/customers.csv:2:48: ****1111
[iban] fixtures/customers.csv:2:68: DE****************3000
[phone] fixtures/customers.csv:3:36: ***47
[card] fixtures/customers.csv:3:51: ****5559
[iban] fixtures/customers.csv:3:71: GB****************5432
[ipv4] logs/app.log:1:32: 10.x.x.x
[ipv4] logs/app.log:3:25: 172.x.x.x
```

The fixture's third row holds a card number that fails Luhn and an IBAN that fails mod-97; neither
is reported. Emails at `example.com`/`example.org` are skipped as reserved unless
`--include-reserved` is given. The report never contains a full value, so it is safe to paste into
a ticket.

## Patterns and anti-patterns

```text
✅ Do: one inventory entry per personal field with purpose, legal basis, retention_days and owner.
❌ Don't: "we keep customer data as long as needed" with no number and no job enforcing it.

✅ Do: log user_ref=<pseudonym>; keep email and name out of logs, traces and error messages.
❌ Don't: log full request bodies "for debugging"; logs outlive and outnumber the database.

✅ Do: HMAC with a key from a secrets manager for analytics join keys.
❌ Don't: sha256(email) and call it anonymous; anyone can hash a list of emails and match.

✅ Do: synthetic fixtures with example.com addresses and 192.0.2.0/24 addresses.
❌ Don't: copy a production table into tests "with a few columns masked".

✅ Do: an erasure workflow that records completion per system and re-applies after restores.
❌ Don't: DELETE FROM users and forget the search index, the warehouse and the CRM export.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `pii-scan` (inventory) | `python3 scripts/pii_scan.py inventory FILE.yaml [--max-retention-days N] [--json]` | Every field is classified; every personal field has purpose, a recognised legal basis, retention and an owner; special categories name an Article 9 condition; retention within your gate; datasets declare an erasure method | That the inventory matches the real schemas, that the legal basis or retention period is correct in law, or that purge and erasure jobs actually run |
| `pii-scan` (scan) | `python3 scripts/pii_scan.py scan PATH [--types ...] [--max-findings N] [--exclude GLOB] [--json]` | Text files contain no values in the detected formats (emails, phones, IPv4, Luhn-valid cards, mod-97-valid IBANs) beyond the limit; locations with masked values | Absence of names, addresses, dates of birth, national ids, free text or data in binary files; regexes can miss formats and flag look-alikes such as version strings |

Exit codes: 0 pass, 1 a FAIL rule or the findings gate, 2 invalid input (unknown classification
or legal basis, bad retention value, unknown detector, missing path). Run `inventory` on every
change to the inventory file and `scan` on every pull request.

## Checklist

- [ ] `pii_scan.py inventory` passes for the inventory, with your retention gate.
- [ ] Every personal field in schemas, events and logs appears in the inventory.
- [ ] Each dataset has a running retention job with a metric for overdue rows.
- [ ] Analytics uses keyed pseudonyms; the key is stored apart from the data.
- [ ] Erasure requests fan out to every system and record completion per system, including processors.
- [ ] Restores from backup re-apply pending erasures.
- [ ] `pii_scan.py scan` passes in CI; each suppression has a reason on the line.
- [ ] Legal basis, retention periods and exemptions are signed off by legal or the DPO.

## Sharp edges

- **Quasi-identifiers** — symptom: "anonymous" data re-identified. Cause: postcode, birth date and
  gender together single people out. Fix: generalise or aggregate, and review before release.
- **Hashing is not anonymising** — symptom: hashed emails matched back to people. Cause: unkeyed
  hash over a guessable input. Fix: keyed HMAC and treat output as personal data.
- **Free-text fields** — symptom: support notes full of health details. Cause: unstructured input.
  Fix: classify the field at its most sensitive possible content, and minimise its retention.
- **Erasure forgets derived data** — symptom: an erased customer still appears in recommendations
  or ML features. Fix: list derived stores in the inventory and include them in the fan-out.
- **Retention by `created_at` only** — symptom: active customers' data deleted, or dormant data
  kept forever. Fix: define the retention trigger (last activity, contract end) per dataset.
- **Scanner as proof** — a clean `scan` only means no matching formats; review new fields and log
  lines by hand as well.

## Related skills

- `authorization-design` — who may read which personal record.
- `threat-modeling-compliance` — compliance programmes and control mapping.
- `security-practices` — encryption, secrets and secure coding (original skill).
- `observability-engineering` — logging and tracing pipelines that must apply redaction.
- `data-design` — schema design where minimisation starts (original skill).

## Reference files

| File | Read it when |
|---|---|
| [references/dsar-and-retention.md](references/dsar-and-retention.md) | You implement erasure or access requests, retention jobs, or choose a pseudonymisation technique |
| [assets/examples/inventory-good.yaml](assets/examples/inventory-good.yaml) | You start a data inventory for the checker |

## Sources

- [GDPR Article 4, Definitions (gdpr-info.eu)](https://gdpr-info.eu/art-4-gdpr/) — personal data (1) and pseudonymisation (5): not attributable without additional information kept separately.
- [GDPR Article 5, Principles (gdpr-info.eu)](https://gdpr-info.eu/art-5-gdpr/) — purpose limitation, data minimisation, storage limitation, accountability.
- [GDPR Recital 26 (gdpr-info.eu)](https://gdpr-info.eu/recitals/no-26/) — pseudonymised data is personal data; data protection principles do not apply to anonymous information.
- [GDPR Article 17, Right to erasure (gdpr-info.eu)](https://gdpr-info.eu/art-17-gdpr/) — erasure without undue delay, informing other controllers of made-public data, exceptions.
- [GDPR Article 6, Lawfulness of processing](https://gdpr-info.eu/art-6-gdpr/) and [Article 9, Special categories](https://gdpr-info.eu/art-9-gdpr/) — the six lawful bases in Article 6(1)(a)–(f); processing of special categories is prohibited unless one of the conditions in Article 9(2) applies.
