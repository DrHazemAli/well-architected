# Azure Cosmos DB for NoSQL: design reference

Paraphrased from Microsoft Learn pages read for this skill (links at the end). Check the linked
pages before relying on a number for a production decision; limits change.

## Partitioning

| Fact | Value | Design consequence |
|------|-------|--------------------|
| Logical partition size limit | 20 GB | No single partition key value may grow past this; use a synthetic or hierarchical key if it could |
| Physical partition throughput | Up to 10,000 RU/s | A single hot key value is capped by the physical partition it lives on |
| Physical partition storage | Up to 50 GB | Containers split into more physical partitions as data grows |
| Partition key value length | 2,048 bytes with large partition keys; 101 bytes without | Keep keys short |
| Changing the partition key | Not possible in place | Changing it means moving data to a new container |
| Hierarchical partition keys | Up to three levels | Example `/tenantId/userId/sessionId` for multitenant data where a tenant can exceed 20 GB |
| Cross-partition query overhead | About 2–3 RU per physical partition checked | Include the partition key as an equality filter in hot queries |
| Many physical partitions | Expected above about 30,000 RU/s or 100 GB | Cross-partition fan-out cost grows with size |

### Choosing a key

1. List the top queries and writes by frequency.
2. Pick a property that appears in most hot queries as an equality filter.
3. Check cardinality: many distinct values, evenly spread in storage and request volume.
4. Check growth: no single value approaches 20 GB, and no single value needs more than 10,000 RU/s.
5. For read-heavy containers, the key that serves the dominant query matters most; for
   write-heavy containers, spreading writes matters most.
6. If no single property works, build a synthetic key (concatenate properties, or add a suffix
   for write spreading) or use hierarchical partition keys.
7. For a second access pattern that needs a different key, Microsoft documents global secondary
   indexes; check current availability before designing around them.

Common choices: `/customerId` or `/userId` for user-centric data; `/tenantId` (or hierarchical
`/tenantId/...`) for SaaS; `/id` for pure key-value lookups with point reads.

Avoid: low-cardinality keys (status, country, type), and time-based keys that send all current
writes to one partition.

## Consistency levels

| Level | Guarantee (summary) | Notes |
|-------|---------------------|-------|
| Strong | Reads return the most recent committed write | Reads cost 2× RU; not available with multi-region writes; by default blocked for accounts with regions more than 5,000 miles apart |
| Bounded staleness | Reads lag by at most K versions or T time | Reads cost 2× RU; with multiple regions the minimum is 100,000 operations or 300 seconds |
| Session (default) | Read-your-writes and monotonic reads within a session | Session tokens are per partition; a new client instance does not have them |
| Consistent prefix | Reads never see out-of-order writes | |
| Eventual | No ordering guarantee | Lowest latency, highest availability |

Session consistency fits most applications. Pass the session token between instances (for example
behind a load balancer) if a user's next request can land on a different client instance and must
read its own write.

## Throughput modes

| Mode | When | Key facts |
|------|------|-----------|
| Serverless | Intermittent or low traffic, dev/test, single region | Single Azure region only; billed per RU consumed |
| Provisioned, autoscale | Variable traffic | Scales between 0.1 × Tmax and Tmax; rate per RU/s is 1.5× manual; Microsoft's guidance favors autoscale when max RU/s is used for 66% of hours or less |
| Provisioned, manual | Steady, predictable traffic | Cheaper when utilization is high (66% of hours or more at full RU/s) |

With multi-region writes and more than one region, Microsoft notes the manual and autoscale rates
are the same, so autoscale is recommended there.

### RU planning steps

1. Measure the RU charge of each hot operation (the SDK returns the request charge).
2. Multiply by peak operations per second; add headroom for indexing changes and retries.
3. Prefer point reads (id + partition key) over queries for single-item lookups.
4. Re-measure after changes to the indexing policy or document shape, since both change RU charges.
5. Track rate-limited requests (HTTP 429) in monitoring; sustained throttling means the container
   needs more RU/s or a better partition key.

## Multi-region and reliability

| Topic | What the docs say (summary) |
|-------|-----------------------------|
| Availability zones | Enable zone redundancy per region; Microsoft waives the zone redundancy premium for multi-region-write accounts and for autoscale |
| Serverless and zones | Zone redundancy is set at account creation |
| Single write region, region outage | Use per-partition automatic failover (around 3 minutes) or forced (customer-initiated) failover; service-managed failover can take an hour or more |
| RPO, multi-region | Strong: zero; bounded staleness: K/T bound; session, consistent prefix, eventual: under 15 minutes |
| Multi-region writes | Concurrent writes to the same item in different regions can conflict; design for it and read unresolved conflicts from the conflict feed |

## Backup and restore

| Mode | Facts |
|------|-------|
| Continuous backup | 7-day or 30-day tier (the 7-day tier has free backup storage); point-in-time restore to a new account; deleted databases or containers can be restored into the existing account |
| Azure Backup (vaulted) | Long-term retention up to 10 years where supported |

## Security

- Use Microsoft Entra ID with the **Cosmos DB data plane** roles (for example Cosmos DB Built-in
  Data Contributor, `00000000-0000-0000-0000-000000000002`); Azure RBAC control-plane roles do not
  grant item access.
- Disable key-based auth (`disableLocalAuth: true`) once every client uses Entra ID.
- Restrict network access with private endpoints (`privatelink.documents.azure.com`) — see
  `azure-identity-security`.

C# client with Entra ID:

```csharp
using Azure.Identity;
using Microsoft.Azure.Cosmos;

var client = new CosmosClient("<account-endpoint>", new DefaultAzureCredential());
Container container = client.GetContainer("<database-name>", "<container-name>");
ItemResponse<Order> item = await container.ReadItemAsync<Order>("<id>", new PartitionKey("<customerId>"));
```

## Sources

- https://learn.microsoft.com/azure/cosmos-db/partitioning
- https://learn.microsoft.com/azure/cosmos-db/consistency-levels
- https://learn.microsoft.com/azure/cosmos-db/throughput-serverless
- https://learn.microsoft.com/azure/cosmos-db/how-to-choose-offer
- https://learn.microsoft.com/azure/reliability/reliability-cosmos-db
- https://learn.microsoft.com/azure/cosmos-db/how-to-setup-rbac
