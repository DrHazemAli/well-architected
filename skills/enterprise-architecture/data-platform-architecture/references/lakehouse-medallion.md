# Lakehouse and medallion layering

Deep reference for the `data-platform-architecture` skill. The layer definitions follow
Microsoft Fabric's medallion guidance; the principles apply to any lakehouse engine that
uses open table formats.

## Layers

| Layer | Quality | Contains | Rules |
|-------|---------|----------|-------|
| Bronze (raw) | Lowest | Data exactly as it arrived from sources | No changes. Append-only where possible. Keep source format, Parquet or Delta. Use shortcuts instead of copies when the source is already in a lake |
| Silver (enriched) | Middle | Cleansed data: errors fixed, formats standardized, duplicates removed, keys matched across systems | Delta tables. Reproducible from bronze. Conformed identifiers |
| Gold (curated) | Highest | Consumer-ready tables for reports, dashboards, ML features | Delta tables or a warehouse. Modeled for the consumer (dimensional, aggregates, semantic model) |

Each layer must add a guarantee. If silver adds nothing over bronze for a source, say so
and skip it for that source rather than copying for the sake of the pattern.

## Layout options in Microsoft Fabric

- Keep each layer in its own lakehouse (or warehouse) in OneLake.
- Fabric guidance recommends each lakehouse in its own workspace for layer-level control
  and governance, though one workspace is possible.
- Two documented patterns:
  1. A lakehouse per layer; business users read gold through the SQL analytics endpoint.
  2. Bronze and silver as lakehouses, gold as a data warehouse.
- For larger organizations, give each domain its own medallion layers (a mesh of
  medallions) rather than one enterprise-wide bronze/silver/gold.

## Choosing the system of record (Fabric with Azure Databricks)

The CAF unified data platform guidance gives two options:

| Option | Choose when |
|--------|-------------|
| OneLake as system of record; Databricks reads and writes OneLake | New platforms or consolidation onto Fabric |
| ADLS Gen2 as system of record; Fabric reads through OneLake shortcuts | Speed and continuity matter more than consolidation |

Either way, define one authoritative copy per dataset.

## Ingestion from operational systems

- Do not run analytics directly against operational databases. Publish selected data into
  the lakehouse.
- Use Fabric mirroring for supported sources (Azure databases, SAP, Oracle) to replicate
  near real time with little change to the source.
- Where mirroring is not available, use change data capture or domain events.
- Land everything in bronze first, even when a transformation seems trivial.

## Table maintenance (Fabric guidance)

- Target file sizes of roughly 128 MB to 1 GB: smaller in bronze, moderate in silver,
  larger files and row groups in gold.
- Prefer Liquid Clustering to partitioning in silver and gold; partitioning bronze is
  acceptable but discouraged for new implementations.
- Use `MERGE` for upserts; include a partition filter when the target is partitioned.
- Materialized lake views can define transformations declaratively with dependency
  ordering and refresh.
- Delta keeps history. Run `VACUUM` with a retention period based on business and legal
  needs. By default it will not delete files newer than seven days; the property
  `delta.deletedFileRetentionDuration` changes that.

## Retention and erasure across layers

Personal data copied through three layers exists three times, plus Delta history, plus
backups. Before go-live:

1. List which tables in each layer hold personal data (tag them).
2. Decide where erasure is applied (usually bronze and silver by key, gold rebuilt).
3. Make sure `VACUUM` or storage lifecycle rules remove old versions within the window
   your legal team specifies.
4. Pseudonymize identifiers in silver when consumers do not need identity.

## Example: domain-scoped medallion

```text
sales-bronze  (workspace)  lakehouse: raw web orders (JSON), CRM export (CSV, shortcut)
sales-silver  (workspace)  lakehouse: orders (Delta, deduplicated, USD), customers (conformed id)
sales-gold    (workspace)  warehouse: fact_sales, dim_customer, daily_sales_summary
                           data product: sales.daily-revenue  (contract v1.3, Confidential)
```

## Anti-patterns

- One enterprise bronze/silver/gold owned by a central team for all domains, which
  recreates the bottleneck the mesh articles describe.
- Gold tables built straight from bronze, bypassing silver for "speed": every gold
  model re-implements cleansing differently.
- Mutating bronze to "fix" source errors: you lose the ability to reprocess.
- BI users granted access to silver because gold is late: they build reports on
  unstable shapes.
