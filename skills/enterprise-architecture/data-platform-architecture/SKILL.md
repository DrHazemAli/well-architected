---
name: data-platform-architecture
description: >-
  Designs enterprise data platforms: separating operational and analytical data,
  lakehouse and medallion (bronze/silver/gold) layering, data mesh with domain-owned
  data products, data contracts, catalogs and lineage, master data, privacy and
  retention. Use when the user asks about a data lake, lakehouse, data warehouse
  modernization, data mesh, data products, data contracts, data governance, a data
  catalog, Microsoft Fabric or OneLake, Purview, master data or golden records.
license: MIT
metadata:
  category: enterprise-architecture
  version: "1.0.0"
  tags: "enterprise, data-platform, lakehouse, medallion, data-mesh, data-products, data-contracts, data-governance, lineage, master-data, fabric"
---

# Data Platform Architecture

An enterprise data platform turns data produced by operational systems into trusted,
discoverable, governed data that analytics, reporting and AI can use, without slowing
down or endangering the systems that produce it. Good looks like this: operational
stores stay optimized for transactions; analytical data has one authoritative copy per
dataset; every shared dataset has an owner, a contract, a classification and a retention
rule; consumers find data in a catalog instead of asking around; and the central team
builds a platform that domains use, rather than a queue that every change waits in.

## When to use

- Designing or reviewing a lake, lakehouse, warehouse or "single source of truth" programme.
- Deciding between a central data team and a data mesh, or something in between.
- Defining data products, data contracts, ownership, quality rules or SLAs for shared data.
- Planning a catalog, lineage, classification, master data or retention approach.
- Mapping these ideas onto Microsoft Fabric, OneLake, Azure Databricks or Purview.

## When not to use

- Designing a single application's schema or tables: use `data-design` and `database`.
- Choosing an individual Azure database or storage service: use `azure-data-services`.
- Replicating data across regions for availability: use `multi-region-data`.
- Integration messaging between operational systems: use `enterprise-integration-patterns`.
- Identity and access design for the whole estate: use `enterprise-identity-access`.

## Core principles

1. **Keep operational and analytical data apart.** Operational systems stay optimized
   for transactions. Publish selected data to the analytical platform (CDC, mirroring,
   events) instead of running analytics against production databases.
2. **One authoritative copy per dataset.** Copies are fine for performance; competing
   "masters" are not. Every dataset names its system of record.
3. **Ownership sits with the domain that understands the data.** Dehghani's data mesh
   principles: domain-oriented ownership, data as a product, self-serve data platform,
   federated computational governance. Adopt them by degree, not as a big bang.
4. **Treat shared data as a product with a contract.** Schema, semantics, quality rules,
   freshness, owner, version and terms of use are published and machine-checkable.
5. **Layer by quality, not by tool.** Raw (bronze) is kept as it arrived; cleansed and
   conformed (silver); curated for consumption (gold). Each layer has a clear contract.
6. **Govern by default, centrally defined, automatically enforced.** Classification,
   access, retention and lineage are platform capabilities, not per-team heroics.
7. **Collect only what a purpose needs, keep it only as long as needed.** Privacy
   principles (purpose limitation, minimisation, storage limitation) are design inputs.

## Workflow

1. **Ask the framing questions** before drawing anything:
   - Which decisions, reports, ML or AI use cases need this data, and how fresh?
   - Which operational systems are sources? Who owns each? Can they publish change events or support CDC?
   - How many domains and teams produce and consume data? Is there a central data team today, and is it a bottleneck?
   - What regulatory, residency, retention and privacy obligations apply (ask the user's legal or compliance team; do not infer)?
   - What platform is already in place or mandated (Fabric, Databricks, Synapse, Snowflake, on-premises)?
2. **Inventory and classify.** List candidate datasets with source, owner, sensitivity
   (for example Public / General / Confidential / Highly Confidential), volume, change
   rate and current consumers. Flag personal data and data with legal holds.
3. **Choose the operating model** with the decision guide below: centralized,
   hub-and-spoke (central platform, domain-owned products) or full mesh. Record the
   choice and the trigger that would move you to the next model.
4. **Design the ingestion path per source.** Prefer CDC, mirroring or domain events
   over nightly full extracts; never query OLTP databases for heavy analytics.
5. **Define the layers.** For each domain: bronze (as-arrived, immutable, append-only
   where possible), silver (cleansed, deduplicated, conformed keys), gold (consumer-shaped
   models, aggregates, semantic models). State who may read each layer.
6. **Define data products.** For each shared output: owner, consumers, output ports
   (tables, files, APIs, semantic models), contract, SLOs (freshness, completeness),
   classification and retention. Use [assets/data-product-canvas.md](assets/data-product-canvas.md).
7. **Write the data contracts** for the first products, version them in Git next to the
   pipeline code, and add CI checks for breaking changes. Start from
   [assets/data-contract.yaml](assets/data-contract.yaml).
8. **Plan governance capabilities:** catalog coverage (start with critical data, not
   everything), lineage where an obligation or risk needs it, quality rules, access
   request workflow, retention and disposition, master data for shared entities.
9. **Produce the deliverables:** a context diagram (sources → layers → consumers), a
   domain and product map, the contract set, a governance RACI and a phased roadmap
   that starts with one or two domains.

## Decision guide

| If… | Prefer… | Because… |
|-----|---------|----------|
| One or two data-producing teams, small central team that keeps up | Centralized platform with layered lakehouse | Mesh overhead (federated governance, many owners) is not repaid at this scale |
| Central data team is a bottleneck; many domains with distinct semantics | Data mesh principles: domain-owned data products on a shared self-serve platform | Ownership moves to people who understand the data; the platform removes duplicated plumbing |
| Domains vary in maturity | Hybrid: platform team runs shared capacity; mature domains own products and capacity | CAF unified data platform guidance describes isolated, shared and hybrid capacity models |
| Analytics needs fresh operational data | CDC or mirroring into the lake (Fabric mirroring for supported databases) | Keeps load off OLTP and avoids nightly batch windows |
| Source can change schema without notice | Bronze as-arrived plus a data contract with breaking-change checks | You keep raw history and detect breaks before consumers do |
| Consumers are BI users | Gold layer modeled for reporting (dimensional or semantic model) | Report authors should not untangle silver tables |
| Consumers are ML or AI | Curated, documented features or gold tables with provenance | Model risk depends on knowing where data came from |
| Same entity (customer, product) mastered in several systems | Master data management with golden records and survivorship rules | Without it, every gold table reconciles keys differently |
| Personal data with no clear purpose | Do not ingest it, or pseudonymize at bronze → silver | Minimisation is cheaper than protecting data you do not need |
| Lineage requested "for everything" | Lineage where an obligation, critical report or AI provenance needs it | CAF guidance: lineage should not become an objective in itself |

## Patterns and anti-patterns

```text
✅ Source-aligned product: "orders.order-events" owned by the Orders team, immutable
   time-stamped events, contract v2.1, freshness SLO 15 min, Confidential.
✅ Consumer-aligned product: "finance.monthly-revenue" built from source-aligned
   products, regenerable, owned by Finance analytics.
❌ "Data swamp": everything copied to one lake, no owners, no contracts, no catalog.
   Consumers cannot tell which of five "customers" tables is right.
```

```text
✅ Pipeline split by domain: each domain owns ingest → silver → gold for its products.
❌ Pipeline split by technical stage owned by one central team (ingest team, cleansing
   team, serving team): every small change crosses every team.
```

```text
✅ Consumer selects named columns and pins contract major version 2.
❌ Consumer does SELECT * from a silver table with no contract; a renamed column
   silently breaks a board report.
```

```text
✅ Retention set per classification and record type, implemented with VACUUM/lifecycle
   rules and documented exceptions for legal hold.
❌ "Keep everything forever, storage is cheap": Delta time travel and copies make
   erasure requests and storage-limitation obligations hard to meet.
```

## Azure mapping (apply after the vendor-neutral design)

| Concern | Microsoft option | Notes |
|---------|------------------|-------|
| Unified lakehouse storage | Microsoft Fabric OneLake | Delta tables for silver and gold; shortcuts to ADLS Gen2, S3 and others instead of copying |
| Medallion layers | One lakehouse (or warehouse for gold) per layer, ideally in separate workspaces | Fabric guidance recommends separate workspaces per layer for layer-level governance |
| Ingest from operational databases | Fabric mirroring (Azure databases, SAP, Oracle), CDC | Keeps operational systems independent |
| Spark engineering at scale | Azure Databricks reading/writing OneLake or ADLS Gen2 | CAF: pick one system of record (OneLake or ADLS Gen2) |
| Catalog, glossary, data products, quality | Microsoft Purview Unified Catalog, Fabric governance features | See the product-status sharp edge below |
| Classification and labels | Purview sensitivity labels | A label on a Fabric item does not by itself enforce access; use Fabric permissions |
| Master data | Partner MDM (for example Profisee, CluedIn, Reltio, Semarchy) integrated with Purview | Microsoft's MDM page describes integration with these partner solutions; publish golden records back to the catalog as a data product |

Details and layout options: [references/lakehouse-medallion.md](references/lakehouse-medallion.md).

## Checklist

- [ ] Every shared dataset has a named owning team and a system of record.
- [ ] Analytics does not run heavy queries against operational databases.
- [ ] Bronze keeps data as it arrived; silver and gold are reproducible from bronze.
- [ ] Each data product has a published contract (schema, semantics, quality, SLOs, owner, version, terms of use) in Git.
- [ ] CI blocks breaking contract changes without a major version and a deprecation window.
- [ ] Each dataset carries a classification from one organization-wide scheme.
- [ ] Access is granted per product through a request and approval workflow, least privilege.
- [ ] Retention and disposition are defined per classification or record type, including legal holds and Delta history cleanup.
- [ ] Personal data has a stated purpose; data not needed for it is excluded or pseudonymized.
- [ ] Lineage exists for critical reports, regulated data and AI training data.
- [ ] Shared entities (customer, product, supplier) have an MDM approach and survivorship rules.
- [ ] Catalog coverage started with critical data; coverage targets are stated.
- [ ] Platform costs and capacity are attributable to domains.

## Sharp edges

- **Mesh by decree.** Symptom: every team now "owns" data but nobody has time, skills or
  tooling. Cause: decentralizing ownership before the self-serve platform and governance
  exist. Fix: start with one or two willing domains, build the platform with them, then
  expand.
- **Medallion as bureaucracy.** Symptom: three copies of every table, no added value in
  silver. Cause: layers applied mechanically. Fix: each layer must add a guarantee
  (immutability, conformance, consumer shape); skip or merge layers that add none.
- **Labels that do not protect.** Symptom: data labelled Highly Confidential is readable
  by a broad workspace group. Cause: assuming a sensitivity label enforces access. Fix:
  enforce with platform permissions or protection policies, and test that protection
  survives export.
- **Erasure you cannot perform.** Symptom: a deletion request cannot be honoured because
  data sits in Delta history, copies and backups. Cause: retention not designed in. Fix:
  define retention per classification, run VACUUM or lifecycle rules, minimise copies,
  and know which stores hold personal data. Get the legal requirement from counsel.
- **Contract theatre.** Symptom: contracts exist as wiki pages, out of date. Cause: not
  versioned or tested. Fix: keep contracts in Git with pipeline code, lint and test in
  CI, run scheduled checks in production that alert the owner and consumers.
- **Product status drift.** Microsoft's Unified Catalog page (updated 2026-11-12) states
  that Purview data governance capabilities are being consolidated into Microsoft Fabric,
  that new Purview data governance accounts can no longer be created, and that existing
  capabilities stay in maintenance mode through 12 November 2027. Purview data security
  and compliance are not affected. Check current status before designing around a
  specific governance product.
- **Compliance score mistaken for compliance.** A tool's compliance score is a management
  indicator, not proof that a legal obligation is met (CAF data governance guidance).

## Related skills

- `data-design` — table and schema modelling inside a product.
- `azure-data-services` — choosing and configuring individual Azure data services.
- `strategic-ddd` — finding domain boundaries that data domains should follow.
- `platform-engineering` — building the self-serve platform as a product.
- `threat-modeling-compliance` — mapping data controls to GDPR, ISO/IEC 27001 and others.
- `architecture-governance` — decision records and review boards for platform choices.
- `ai-ml-integration` — consuming curated data in ML and AI workloads.

## Reference files

| File | Read it when |
|------|--------------|
| [references/data-mesh-and-data-products.md](references/data-mesh-and-data-products.md) | Deciding on mesh vs central, designing data products, ownership, the self-serve platform planes |
| [references/lakehouse-medallion.md](references/lakehouse-medallion.md) | Laying out bronze/silver/gold, file and table maintenance, Fabric and Databricks layout |
| [references/governance-lineage-mdm-privacy.md](references/governance-lineage-mdm-privacy.md) | Planning catalog, classification, lineage, quality, master data, retention and privacy |
| [assets/data-contract.yaml](assets/data-contract.yaml) | Writing a first data contract |
| [assets/data-product-canvas.md](assets/data-product-canvas.md) | Describing a data product for review |

## Sources

- [Data Mesh Principles and Logical Architecture — Zhamak Dehghani, martinfowler.com](https://martinfowler.com/articles/data-mesh-principles.html) — four principles, data product as architectural quantum, platform planes.
- [How to Move Beyond a Monolithic Data Lake to a Distributed Data Mesh — Zhamak Dehghani, martinfowler.com](https://martinfowler.com/articles/data-monolith-to-mesh.html) — data product attributes, source- vs consumer-aligned data, central-lake failure modes.
- [Data Contracts — Simon Harrer and Arif Wider, martinfowler.com](https://martinfowler.com/articles/data-contracts.html) — contract contents, versioning, CI enforcement, costs.
- [Implement medallion lakehouse architecture in Fabric — Microsoft Learn](https://learn.microsoft.com/en-us/fabric/onelake/onelake-medallion-lakehouse-architecture) — layer definitions, Delta, workspace layout, maintenance.
- [Architecture for a unified data platform — Cloud Adoption Framework](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/data/architecture-azure-landing-zones-unify-data-platform) — operational vs analytical separation, single authoritative copy, capacity models.
- [Data governance in a unified data platform — Cloud Adoption Framework](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/data/data-governance-unified-data-platform) — classification, catalog, lineage, retention, compliance scores.
- [Learn about data governance with Microsoft Purview — Microsoft Learn](https://learn.microsoft.com/en-us/purview/data-governance-overview) — governance domains, data products, roles.
- [Learn about Microsoft Purview Unified Catalog — Microsoft Learn](https://learn.microsoft.com/en-us/purview/unified-catalog) — catalog concepts and the retirement notice.
- [Master data management in Microsoft Purview — Microsoft Learn](https://learn.microsoft.com/en-us/purview/data-governance-master-data-management) — golden records, partner MDM integration.
- [Principles of personal data processing under the GDPR — European Commission](https://commission.europa.eu/law/law-topic/data-protection/information-business-and-organisations/principles-gdpr_en) — purpose limitation, minimisation, storage limitation, accountability.
