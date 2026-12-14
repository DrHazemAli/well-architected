# Network topology for landing zones

## Choosing the topology (CAF criteria)

| Choose **Virtual WAN** if any apply | Choose **traditional hub-and-spoke** if any apply |
|-------------------------------------|---------------------------------------------------|
| Resources in several Azure regions needing global connectivity between VNets and multiple on-premises locations | One or a few regions; some cross-region traffic but no full mesh needed |
| SD-WAN integration of a large branch network, or more than 30 branch sites with native IPsec termination | Few remote or branch sites per region; fewer than 30 IPsec site-to-site tunnels |
| Transitive routing between VPN and ExpressRoute (for example branches over VPN reaching an ExpressRoute-connected datacenter) | Need full control and granularity to configure routing manually |

Source: [Define an Azure network topology](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/azure-best-practices/define-an-azure-network-topology).

## Hub-and-spoke recommendations

From [Traditional Azure networking topology](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/azure-best-practices/traditional-azure-networking-topology):

**Hub contents**
- Put ExpressRoute gateways, VPN gateways (if needed) and Azure Firewall or partner NVAs in the
  central hub as shared services. Keep the hub minimal.
- Do **not** put Layer 7 inbound appliances such as Application Gateway in the shared hub; deploy
  them in the workload landing zone with the application.
- Use one regional hub per region with spokes; organize each region's hub resources in their own
  resource groups.

**Peering and routing**
- VNet peering is the preferred connection; it is not transitive (global peering included).
- Peer spokes to their regional hub; directly peered spokes bypass hub NVAs.
- Use UDRs pointing to the hub firewall/NVA for spoke-to-spoke traffic.
- With ExpressRoute cross-region connectivity, spokes can learn remote-hub routes through BGP and
  bypass the firewall; add more specific UDRs or disable BGP route propagation on spoke route tables.
- Use Azure Route Server to simplify dynamic routing between NVAs and VNets, and when you need
  transit between ExpressRoute and VPN.

**Hybrid**
- Deploy ExpressRoute into two peering locations for resiliency; ExpressRoute Metro is an option
  for dual-homed peering within one city.
- Gateway SKUs cap bandwidth and connections; plan for limits on prefixes advertised over
  private peering.

**Multi-region**
- Two regions: global peering between hubs.
- Three or more regions: connect hubs to the same ExpressRoute circuits; consider Virtual WAN if
  you need global transit across more than two regions with low management overhead.

**DDoS and management**
- One DDoS Protection plan in the connectivity subscription, shared across VNets in the tenant;
  it protects resources with public IPs.
- Use Azure Virtual Network Manager to manage connectivity and security configuration across
  subscriptions, and Network Watcher for end-to-end monitoring.
- Watch the peerings-per-VNet limit as spokes grow.

## Private endpoints and DNS at scale

From [Azure Private Endpoint DNS integration](https://learn.microsoft.com/azure/private-link/private-endpoint-dns-integration)
and [Private endpoint private DNS zone values](https://learn.microsoft.com/azure/private-link/private-endpoint-dns):

- Create each `privatelink.*` private DNS zone **once** (in the connectivity subscription for a
  hub design) and link it to every VNet whose clients need to resolve it (hub and spokes).
- Use one private DNS zone per service zone name; do not create duplicates per spoke.
- Do not mix records for different services in one zone.
- For on-premises clients, use Azure DNS Private Resolver (or a DNS forwarder in a linked VNet)
  and configure on-premises conditional forwarders for the **public** zone name (for example
  `database.windows.net`), not the `privatelink.` name.
- Common zone names: `privatelink.blob.core.windows.net`, `privatelink.vaultcore.azure.net`,
  `privatelink.database.windows.net`, `privatelink.documents.azure.com`,
  `privatelink.azurewebsites.net`, `privatelink.azurecr.io`. Check the zone values page for others.

## IP address planning

From [Subscription vending](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/landing-zone/design-area/subscription-vending):

- Never use overlapping IP ranges inside one routing domain.
- Use an IP address management (IPAM) tool and allocate ranges through the vending process.
- Platform team creates the VNets that peer to the hub; workload teams can be allowed to create
  subnets.
- Enforce network governance with Azure Policy, or with Azure Virtual Network Manager security
  admin rules.
