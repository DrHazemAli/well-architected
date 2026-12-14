# Data product canvas

Fill one canvas per data product before building it. Review with the product owner, one
real consumer and the platform team.

## Identity

| Field | Value |
|-------|-------|
| Product id | `<domain>.<name>` |
| Name | |
| Domain | |
| Kind | Source-aligned / Consumer-aligned |
| Product owner | |
| Engineering team | |
| Status | Proposed / Active / Deprecated |

## Purpose and consumers

- Business questions it answers:
- Known consumers (team, use case, required freshness):
- Out of scope (what it must not be used for):

## Inputs

| Upstream source or product | System of record? | Ingestion (CDC, mirroring, events, batch) | Contract version |
|----------------------------|-------------------|-------------------------------------------|------------------|
| | | | |

## Output ports

| Port | Type (table, file, API, semantic model) | Address | Consumers |
|------|------------------------------------------|---------|-----------|
| | | | |

## Guarantees

| Guarantee | Target | How measured |
|-----------|--------|--------------|
| Freshness | | |
| Completeness | | |
| Accuracy rules | | |
| Availability | | |

## Governance

- Classification:
- Contains personal data? Which fields? Lawful basis recorded by (team):
- Minimisation applied (dropped, aggregated, pseudonymized fields):
- Retention and disposition rule:
- Access model (roles, approval):
- Lineage required? Why:
- Glossary terms linked:

## Usability attributes (tick when true)

- [ ] Discoverable: catalog entry with owner, lineage and sample
- [ ] Addressable: stable address per port
- [ ] Trustworthy: SLOs published, automated quality tests
- [ ] Self-describing: schema and semantics documented in the contract
- [ ] Interoperable: shared identifiers and conventions used
- [ ] Secure: access enforced from central policy

## Success measures

- Time for a new consumer to discover and use the product:
- Consumer satisfaction (survey or interview):
- SLO attainment over the last 30 days:
