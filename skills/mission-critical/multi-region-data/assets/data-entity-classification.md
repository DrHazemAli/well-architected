# Data entity classification: <workload>

Fill one row per entity (aggregate, table, container, topic). Decide topology per class, not per
store.

| Entity | Owner | Writers (services, regions) | Read:write | Size / growth | Max staleness for readers | RPO | RTO | Conflict tolerance | Residency constraint | Class |
|--------|-------|-----------------------------|-----------|---------------|---------------------------|-----|-----|--------------------|----------------------|-------|
| Order | | | | | | | | Append-only, no conflicts | | A |
| Customer profile | | | | | | | | Last writer wins acceptable | | B |
| Inventory count | | | | | | | | Needs merge (commutative) | | C |
| Product catalog | | | | | | | | Single writer | | D |
| Session / cart | | | | | | | | Loss acceptable | | E |

## Classes

| Class | Description | Topology | Store / setting | Conflict policy | Resulting RPO / RTO |
|-------|-------------|----------|-----------------|-----------------|---------------------|
| A | Business-critical, append-only | Multi-region writes | | n/a (unique IDs) | |
| B | Important, overwritten | Multi-region writes or home region | | Last writer wins on version field | |
| C | Concurrent updates | Home region or merge | | Custom merge | |
| D | Reference data, rarely written | Single write region, read everywhere | | n/a | |
| E | Ephemeral | Regional cache, no replication | | n/a | Loss accepted |

## Decisions

| Decision | Choice | Reason | ADR |
|----------|--------|--------|-----|
| Default consistency | | | |
| Write regions | | | |
| Failover trigger | | | |
| Backup tier and retention | | | |
