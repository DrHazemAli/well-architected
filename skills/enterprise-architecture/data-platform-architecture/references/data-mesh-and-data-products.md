# Data mesh and data products

Deep reference for the `data-platform-architecture` skill. Based on Zhamak Dehghani's two
articles on martinfowler.com (2019 and 2020) and the Data Contracts article by Harrer and
Wider (2026).

## Why central lakes and warehouses stall

Dehghani describes four failure modes of the centralized, monolithic data platform:

| Failure mode | What you see |
|--------------|--------------|
| Centralized and monolithic | One platform ingests, cleanses and serves every domain's data and ignores domain boundaries |
| Pressure from growth | New sources and new consumers both grow; one central team cannot keep up |
| Coupled pipeline decomposition | The platform is split by technical stage (ingest, cleanse, serve) rather than by what changes, so a small feature touches every stage |
| Siloed, hyper-specialized ownership | Data engineers sit between source and consumer teams without domain knowledge and with an overstretched backlog |

Use this table in discovery interviews: if the user recognizes three or four of these,
mesh principles are worth considering. If they recognize none, keep it central.

## The four principles

1. **Domain-oriented decentralized data ownership and architecture.** Analytical data,
   its metadata and the code that serves it are owned by the business domain closest to
   it. Change stays local.
2. **Data as a product.** Consumers are customers. A data product owner is accountable
   for quality, usability and lifecycle.
3. **Self-serve data infrastructure as a platform.** A platform hides the complexity of
   provisioning and running data products so domains can work autonomously.
4. **Federated computational governance.** Domain and platform owners agree global
   interoperability rules; the platform enforces them automatically; domains keep local
   decisions.

The principles reinforce each other. Ownership without a platform creates duplicated
plumbing; a platform without governance creates incompatible products; governance
without ownership falls back to a central bottleneck.

## Data product: the architectural quantum

A data product is the smallest independently deployable unit. It bundles:

- **Code** — ingestion, transformation, serving, quality tests, access policies.
- **Data and metadata** — the data itself, schema, semantics, lineage, quality metrics.
- **Infrastructure** — what is needed to build, store and serve it.

### Baseline usability attributes

| Attribute | Test you can apply |
|-----------|--------------------|
| Discoverable | Listed in the catalog with owner, origin, lineage and sample data |
| Addressable | Has a unique, stable address consumers can use programmatically |
| Trustworthy and truthful | Owner commits to SLOs for accuracy and integrity; automated tests and provenance exist |
| Self-describing | A new consumer can use it without a meeting: schema, semantics, samples |
| Interoperable, governed by global standards | Uses shared conventions for identifiers, types and metadata |
| Secure, governed by global access control | Access enforced per product from centrally defined policy |

### Source-aligned and consumer-aligned products

| Kind | Content | Change rate | Rebuildable? |
|------|---------|-------------|--------------|
| Source-aligned | Immutable, time-stamped business events and periodic snapshots, close to the operational facts | Low | Should be kept as a permanent foundation |
| Consumer-aligned | Aggregates and structures for a group of use cases | Higher | Should be easy to regenerate from source-aligned data |

Rule of thumb: source-aligned products are owned by the operational domain; consumer-
aligned products are owned by the domain that uses them (for example Finance analytics).

## Self-serve platform planes

Dehghani's logical architecture describes three planes. Use them to scope the platform
team's backlog.

| Plane | Provides | Examples of capabilities |
|-------|----------|--------------------------|
| Data infrastructure provisioning | Low-level infrastructure | Storage, compute, access control, orchestration, networking |
| Data product developer experience | The main interface for domain teams | Declarative product templates, CI/CD for pipelines, contract validation, quality test runner |
| Data mesh supervision | Mesh-wide capabilities | Discovery across products, cross-product queries, governance reporting |

Hand the design of the developer-experience plane to the `platform-engineering` skill:
golden paths, templates and product thinking apply directly.

## Federated governance in practice

- Form a small council of domain data product owners plus platform owners. Decide only
  what must be global: identifiers for shared entities, classification scheme, contract
  format, minimum quality metrics, access policy model, retention classes.
- Encode each global rule as a platform check (contract lint, policy, tag requirement)
  rather than a document. A rule that cannot be checked automatically should be rare.
- Track governance health per domain: products with contracts, products meeting SLOs,
  products with classification, open access requests older than N days.

## Roles

| Role | Accountable for |
|------|-----------------|
| Data product owner | Vision and roadmap of the domain's products, consumer satisfaction, quality, lifecycle and deprecation |
| Domain data engineers | Building and running products on the platform |
| Platform team | The self-serve platform as a product (see `platform-engineering`) |
| Governance council | Global interoperability rules and their automation |
| Data stewards | Glossary consistency, quality follow-up, lineage completeness |
| Central data office (where present) | Policies, compliance oversight, governance health reporting |

## Data contracts

From Harrer and Wider: a data contract is a structured, machine-readable description of
a dataset's contents and guarantees, typically YAML following the Open Data Contract
Standard (ODCS). It should cover:

- Schema and semantics, ideally linked to shared definitions.
- Quality rules with measurable thresholds.
- Service levels such as freshness and retention.
- Ownership and support channels.
- Version and lifecycle status (draft, active, deprecated, retired), using semantic
  versioning: removing or renaming a column is a major change; adding a column is minor.
- Terms of use, location (without credentials) and access roles.

Enforcement:

1. Keep the contract in Git with the pipeline code.
2. In CI: lint the contract, compare with the previous version for breaking changes, test
   the data against it in each environment.
3. In production: run scheduled checks and alert the owner and known consumers.

Costs: contracts take time to write and maintain. Start where pain is highest or with new
interfaces; do not mandate them for every dataset on day one. Consumer-driven contracts
(consumers publish their expectations) help the provider know what not to break.

## Adoption path

1. Pick one or two domains with a willing owner and a real consumer.
2. Build the thinnest platform that lets them publish one product end to end, with a
   contract, a catalog entry and access workflow.
3. Measure time for a new consumer to find and use the product.
4. Add domains; promote repeated work into the platform; formalize global rules only
   when two domains need the same thing.
