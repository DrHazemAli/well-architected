# Network planning facts

This reference separates sourced Azure and IETF constraints from the policy choices in
`scripts/cidr_plan.py`. A recommendation is labelled as a recommendation; a requirement is
labelled as a requirement.

## Contents

- Address space
- Sizes and reserved addresses
- Reserved subnet names
- Hub, spoke and peering
- Names and resolution
- Zero trust
- Plan shape
- Review questions

## Address space

Azure Virtual Network FAQ recommends the RFC 1918 ranges and also supports the RFC 6598 shared
address space as private:

| Range | Source |
|---|---|
| `10.0.0.0/8` | RFC 1918 |
| `172.16.0.0/12` | RFC 1918 |
| `192.168.0.0/16` | RFC 1918 |
| `100.64.0.0/10` | RFC 6598, treated as private by Azure |

The FAQ also notes that Azure can use public IP addresses in a virtual network. **This skill's
policy** is stricter: VNet and subnet spaces must be private IPv4 or IPv6 ULA. That is a review
choice, not an Azure prohibition.

IPv6 spaces must be ULA (`fc00::/7`, defined by RFC 4193) here, and the FAQ states that IPv6
subnets must be exactly `/64`.

## Sizes and reserved addresses

The Azure Virtual Network FAQ states:

- The smallest supported IPv4 subnet is `/29`; the largest is `/2`.
- Azure reserves the first four addresses and the last address in every subnet, five in total.

The validator therefore accepts IPv4 prefixes from `/2` through `/29`, rejects IPv6 prefixes other
than `/64`, and computes IPv4 usable addresses as:

```text
usable = 2^(32 - prefix) - 5
```

It compares that number with an optional `hosts_needed` value. There is no percentage headroom
rule and no minimum number of subnets.

## Reserved subnet names

| Name | Purpose | Sourced constraint |
|---|---|---|
| `GatewaySubnet` | VPN or ExpressRoute virtual network gateway | Must be named `GatewaySubnet`; `/27` or larger is recommended |
| `AzureFirewallSubnet` | Azure Firewall | `/26` is the documented subnet requirement |
| `AzureBastionSubnet` | Azure Bastion | `/26` or larger is the minimum for resources deployed on or after 2 November 2021 |

The VPN Gateway tutorial says the virtual network gateway requires a specific subnet named
`GatewaySubnet` and that it is best to specify `/27` or larger. That is a recommendation, so a
smaller `GatewaySubnet` is a WARN, not a FAIL.

The Azure Firewall FAQ explains why Azure Firewall needs a `/26` and states that a `/26` is
sufficient for scaling. The Azure Bastion FAQ states the `/26` minimum for current deployments.
Those two are requirements in this validator.

## Hub, spoke and peering

The Azure Cloud Adoption Framework landing-zone guidance places platform networking resources such
as Azure Virtual WAN, Virtual Network Gateways, Azure Firewall and Azure DNS private zones in the
connectivity subscription. It describes virtual networks in the Online management group optionally
peered with virtual networks in the Corp management group, directly or indirectly via the hub and
routing through Azure Firewall or an NVA.

The validator's peering rules are **policy**: both endpoint names must exist, a VNet cannot peer
with itself, and VNets with overlapping spaces cannot be peered. The overlap restriction follows
from the addressing model; the exact YAML shape is this skill's policy.

## Names and resolution

RFC 1034 defines the domain name space and its concepts. RFC 1035 specifies the implementation and
data formats. A name is not proof of a route: the packet-path principle treats a hostname, an
address, a route, a resolved next hop, a transport connection and an application result as separate
evidenced transitions.

RFC 8200 specifies IPv6. The plan validates the Azure `/64` subnet requirement, not the full IPv6
routing design.

## Zero trust

NIST SP 800-207 defines zero trust as a shift from static network perimeters toward protection
focused on users, assets and resources. The networking principle used here says not to infer trust
from location: infer authorization from identity and context, then preserve bounded evidence.

The private-networking chapter adds: “A service name is not a network path.” Private connectivity
changes reachability; it does not replace identity or authorization.

## Plan shape

```yaml
vnets:
  - name: hub
    spaces: [10.0.0.0/16]
    subnets:
      - {name: GatewaySubnet, prefix: 10.0.0.0/27, purpose: gateway}
      - {name: AzureFirewallSubnet, prefix: 10.0.1.0/26, purpose: firewall}
      - {name: AzureBastionSubnet, prefix: 10.0.2.0/26, purpose: bastion}
      - {name: app, prefix: 10.0.3.0/24, purpose: workload, hosts_needed: 200}
peerings:
  - {from: hub, to: spoke}
```

- `vnets` is required and non-empty. Each VNet has a unique name and at least one space.
- `subnets` and `peerings` are optional lists. Missing or empty subnets are not an error; this skill
  does not impose a minimum subnet count.
- `purpose` is one of `workload`, `gateway`, `firewall`, `bastion` or `management`; the reserved
  names must match their purpose.
- `hosts_needed` is optional. When present, it is checked against the five-reserved-address usable
  count.
- `--strict` turns the `GatewaySubnet` recommendation WARN into a failure.

## Review questions

1. Are all VNet and subnet spaces private and free of host bits?
2. Do VNet spaces avoid overlap, and does every subnet sit inside its VNet?
3. Are reserved subnet names and sizes correct?
4. Does every subnet with `hosts_needed` fit after the five reserved addresses?
5. Do peerings connect existing, distinct, non-overlapping VNets?
6. Is DNS resolution recorded separately from routing and authorization?
