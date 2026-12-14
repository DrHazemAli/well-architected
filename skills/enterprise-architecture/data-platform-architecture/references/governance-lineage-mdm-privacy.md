# Governance, lineage, master data and privacy

Deep reference for the `data-platform-architecture` skill. Based on the Cloud Adoption
Framework's data governance guidance, Microsoft Purview documentation and the European
Commission's summary of GDPR principles. This is architecture guidance, not legal advice:
legal and compliance owners decide which obligations apply.

## Governance operating model

Assign responsibilities by function (CAF):

| Function | Responsibility |
|----------|----------------|
| Accountable business owner | Approves the definition of each shared business concept |
| Legal or compliance | Decides which obligations apply |
| Data domains | Identify affected data and apply organizational requirements to the data they own |
| Security and compliance teams | Turn definitions into reusable classifiers and protection controls |
| Platform teams | Provide approved implementation patterns for the services they run |

Purview's federated model uses similar roles: central data office, data owners, data
stewards and data consumers.

Keep a central register of obligations. Each entry names the accountable authority,
affected data, required evidence and review frequency. Compliance tool scores are a
management indicator, not proof that an obligation is met.

## Classification

- One classification model across all platforms. Create a label only when it implies a
  different protection or handling outcome. Example: Public, General, Confidential,
  Highly Confidential.
- A safe default label for unlabelled data where risk is material, but the owning domain
  still classifies.
- Highly sensitive classifications need approval from an accountable owner or security
  authority.
- Verify enforcement. In Fabric, a sensitivity label on an item does not by itself
  enforce equivalent access restrictions; Fabric permissions control access. Test that
  protection survives export (for example into Microsoft 365 files).

## Catalog

- A catalog holds metadata, not data, and its roles do not grant access to the data.
- Start with data that supports critical processes, enterprise reporting and AI. Full
  technical coverage is not the first objective.
- Publish glossary terms only where inconsistent meaning would affect decisions across
  domains.
- Group assets into data products with owners, descriptions, use cases and access
  policies so consumers request access to a product, not to individual tables.

## Lineage

- Require lineage where an obligation or important decision needs to know origin or
  transformation, not everywhere.
- Trace to the authoritative source system when regulation requires it.
- Consumption-layer lineage (inside the analytics platform) may be enough when upstream
  evidence is sufficient; include both when transformation can change meaning or
  permitted use.
- Automate collection through supported integrations and record known gaps (for example
  custom scripts that the scanner cannot parse).

## Data quality

- Attach quality rules at product or asset level: completeness, uniqueness, validity,
  freshness, referential integrity.
- Express thresholds in the data contract so they are versioned and testable.
- Report a quality score per product and alert the owner and consumers when it drops.
- Critical data elements (for example mapping `CustID` and `CID` to one Customer ID) help
  apply the same rule across sources.

## Master data management

MDM creates a deduplicated set of master records, the golden records, that consolidate
and standardize shared entities such as customer, product, supplier or location.

Design steps:

1. Pick the entities where inconsistency causes real cost (wrong invoices, double
   counting, failed matching for AI).
2. For each entity, list the systems that create or update it and who is authoritative
   for each attribute.
3. Define match rules (how to decide two records are the same) and survivorship rules
   (which value wins per attribute).
4. Decide the integration style. Common styles in industry practice: registry (index of
   source keys only), consolidation (golden record for analytics), coexistence (golden
   record synchronized back to sources) and centralized (MDM is the system of entry).
   Start with registry or consolidation; move to coexistence only when operational
   systems need the cleaned data.
5. Publish golden records as a data product with a contract and link them to glossary
   terms. In Azure, Purview documents integrations with partner MDM tools (CluedIn,
   Profisee, Reltio, Semarchy) that write metadata back to the catalog.

## Privacy by design (GDPR principles as design inputs)

The European Commission lists seven principles. Translate each into a platform question:

| Principle | Design question |
|-----------|-----------------|
| Lawfulness, fairness and transparency | Is the lawful basis recorded for each personal data product? (Legal decides the basis) |
| Purpose limitation | Does each product state its purpose? Is a new use compatible, or does it need review? |
| Data minimisation | Which personal fields can be dropped, aggregated or pseudonymized before silver? |
| Accuracy | Which quality rules keep personal data correct, and how are corrections propagated? |
| Storage limitation | What is the retention period per class, and how are old versions and copies removed? |
| Integrity and confidentiality | Encryption, access control, monitoring per classification |
| Accountability | What evidence shows the above (contracts, access logs, retention job runs)? |

## Retention

- Set requirements from legal obligations and business needs first, then configure.
- Each major classification or record type has an approved retention period and
  disposition rule, plus rules for overrides such as legal hold.
- Distinguish retention for business or regulatory purposes from backup for operational
  recovery; they may need different controls.
- If a platform cannot meet a requirement, use an approved compensating control or move
  the records to a platform that can.

## Product status note (Microsoft)

The Purview Unified Catalog page (updated 2026-11-12) announces that Purview data
governance capabilities, including Unified Catalog and the classic governance features,
are being retired and consolidated into Microsoft Fabric. New Purview data governance
accounts can no longer be created; existing capabilities remain in maintenance mode
through 12 November 2027. Purview data security and compliance capabilities are not
affected. Design governance around capabilities (catalog, lineage, classification,
quality) so the tooling can change, and check the current transition guidance before
committing.
