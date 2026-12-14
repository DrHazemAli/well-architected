# Private endpoints and private DNS

Private endpoints give a PaaS resource a private IP in your virtual network. They only work if
name resolution returns that private IP, so DNS is the part that needs design. Summarized from the
Microsoft Learn and Cloud Adoption Framework pages listed at the end.

## Private DNS zone names (Azure commercial cloud)

| Service | Subresource (group ID) | Private DNS zone |
|---------|------------------------|------------------|
| Key Vault | `vault` | `privatelink.vaultcore.azure.net` |
| Cosmos DB for NoSQL | `Sql` | `privatelink.documents.azure.com` |
| Azure SQL Database | `sqlServer` | `privatelink.database.windows.net` |
| Blob storage | `blob`, `blob_secondary` | `privatelink.blob.core.windows.net` |
| App Service / Functions | `sites` | `privatelink.azurewebsites.net` (plus `scm.privatelink.azurewebsites.net` for Kudu) |
| Azure Container Registry | `registry` | `privatelink.azurecr.io` |
| Azure Database for PostgreSQL flexible server | `postgresqlServer` | `privatelink.postgres.database.azure.com` |
| Azure Managed Redis | `redisEnterprise` | `privatelink.redis.azure.net` |
| Service Bus | `namespace` | `privatelink.servicebus.windows.net` |

Sovereign clouds use different zone names; check the DNS zone values page. Do not put records for
several services in one zone, and do not reuse one service's zone for another service.

## Design at scale (landing zone pattern)

1. **Host `privatelink` zones centrally**, in the connectivity (hub) subscription, one zone per
   service. Workload teams do not get write access there.
2. **Stop teams from creating their own `privatelink` zones** with an Azure Policy `Deny`.
3. **Register records automatically** with a `DeployIfNotExists` policy that adds a private DNS
   zone group to each new private endpoint. Give the policy's managed identity Private DNS Zone
   Contributor on the zones' scope. Deleting the endpoint removes its record.
4. **Link the zones to the hub VNet** and point all VNets at the DNS Private Resolver in the hub
   (or at the Azure Firewall DNS proxy if you need FQDN-based network rules).
5. **On-premises:** add a conditional forwarder for each `privatelink` zone to the hub's DNS
   Private Resolver inbound endpoint. The resolver itself forwards to Azure DNS (`168.63.129.16`).
6. **Multi-region:** deploy a private endpoint per region where clients run; the per-region DNS
   records need to be maintained deliberately.
7. **Require private access** with policies that deny PaaS resources whose public network access
   is not restricted.

## Checks when "the private endpoint does not work"

- From the client, does the service FQDN resolve to the private IP? If it returns a public IP, the
  zone is missing, not linked to the client's VNet, or the client uses a different DNS server.
- Is the client in a VNet that routes to the endpoint's VNet (peering, hub)?
- For App Service or Functions calling a private endpoint from Linux: is `vnetRouteAllEnabled`
  set so outbound traffic goes through the VNet (Flex Consumption does this automatically)?
- Has public network access been disabled only after every client moved to the private path?

## Sources

- https://learn.microsoft.com/azure/private-link/private-endpoint-dns
- https://learn.microsoft.com/azure/cloud-adoption-framework/ready/azure-best-practices/private-link-and-dns-integration-at-scale
- https://learn.microsoft.com/azure/app-service/app-service-key-vault-references
- https://learn.microsoft.com/azure/key-vault/general/best-practices
