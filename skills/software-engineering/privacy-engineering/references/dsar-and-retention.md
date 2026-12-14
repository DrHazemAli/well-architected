# Erasure and access requests, retention jobs, pseudonymisation techniques

Engineering patterns only. Which requests must be honoured, by when, and with which exemptions is
decided by your legal team or data protection officer, not by this file.

## Erasure request (right to erasure) workflow

1. **Verify identity** of the requester through your normal account recovery strength; an erasure
   request is also an account-takeover vector.
2. **Resolve identifiers**: user id, emails, phone numbers, device ids, pseudonyms (recompute the
   keyed hash), external ids held by processors.
3. **Fan out** one task per system listed in the data inventory: primary database, replicas (by
   replication), caches, search indexes, data warehouse and lake, analytics tools, CRM and support
   tools, email platforms, ML feature stores, exports and file shares, logs (by retention expiry
   or redaction), processors (by their deletion API or contract process).
4. **Apply the dataset's erasure method** from the inventory:
   - `delete` — remove the rows or documents.
   - `anonymise` — remove or replace every identifying field so the remaining record (for example
     an order total for finance) cannot be linked back; check quasi-identifiers, not only names.
   - `legal-hold` — keep only what the documented exemption covers, restrict access, and erase when
     the hold ends.
5. **Record completion per system** with timestamps, without storing the erased data in the record
   (keep the request id and a pseudonymous reference).
6. **Backups**: if single-record deletion is impossible, keep backup retention short and keep a
   list of erased references that is re-applied after any restore.
7. **Confirm** to the requester when every task is complete or exempted.

Article 17(2) adds a duty, when the controller made the data public, to take reasonable steps to
inform other controllers processing it; your fan-out list is where those parties are recorded.

## Access request (copy of data) workflow

Use the same identifier resolution and fan-out, but read instead of delete. Produce a structured,
machine-readable export (JSON or CSV per dataset), exclude other people's personal data that
appears in the same records, and deliver it through an authenticated channel.

## Retention jobs

| Store | Mechanism | Notes |
|---|---|---|
| Relational tables | Scheduled batched `DELETE ... WHERE <trigger> < run_date - retention` | Batch to avoid long locks; index the trigger column |
| Time-series or event tables | Partition by day or month and drop whole partitions | Cheapest and fastest; align partition size with retention |
| Document and key-value stores | Native TTL where the store offers it | Check how promptly expired items are actually removed |
| Object storage | Lifecycle rules on prefixes | Separate prefixes per retention class |
| Logs | Retention setting of the log platform per index or stream | Keep personal data out of logs in the first place |

Drive every job from the inventory's `retention_days`, pass the run date in (testable, no hidden
clock), emit metrics for rows deleted and rows overdue, and alert when overdue is not zero.

## Pseudonymisation and de-identification techniques

| Technique | Reversible? | Linkable across tables? | Typical use |
|---|---|---|---|
| Keyed hash (HMAC-SHA-256) | No, but guessable inputs can be confirmed by anyone holding the key | Yes, with the same key | Analytics join keys, log correlation |
| Tokenisation (random token, vault maps back) | Yes, through the vault | Yes | Payment and support flows that occasionally need the real value |
| Encryption (field-level) | Yes, with the key | Only if deterministic | Storing values that must be read back |
| Generalisation (year instead of date, region instead of address) | No | Partly | Reporting, research extracts |
| Aggregation (counts and sums over groups) | No | No | Dashboards, published statistics; suppress small groups |

All rows except aggregation (and generalisation carried far enough) leave the data personal under
GDPR Recital 26. Unkeyed hashes of emails, phone numbers or national ids are not pseudonymisation
in practice: the input space can be enumerated.
