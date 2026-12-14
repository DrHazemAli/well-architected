---
name: internal-network-design
description: >-
  Designs and reviews internal IPv4 and IPv6 address plans for Azure virtual networks:
  private spaces, subnet sizing, the five reserved addresses, GatewaySubnet, AzureFirewallSubnet
  and AzureBastionSubnet names and sizes, VNet and subnet overlap, peering and name resolution.
  Use when the user plans a hub-and-spoke network, allocates CIDR ranges, reviews a VNet
  address plan, checks peering or private DNS, or needs a deterministic gate for overlaps,
  host bits and reserved subnet mistakes.
license: MIT
metadata:
  category: networking
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "internal network design, Azure VNet, CIDR, subnetting, hub and spoke, peering, private DNS, RFC 1918, RFC 6598, IPv6 ULA"
---

# Internal Network Design

An address plan is a set of promises about overlap, capacity and reachability. The expensive
mistakes are quiet: a subnet one bit too small, a VNet space that collides with an acquired network,
a GatewaySubnet with the wrong name, or a peering that cannot work because both sides use the same
addresses. This skill validates the plan before deployment.

**Policy labels.** Private-only spaces, unique names, the purpose vocabulary, the peering shape and
the optional `hosts_needed` check are this skill's policy. Azure recommendations and requirements
are labelled as such below.

## When to use

- You are allocating IPv4 or IPv6 spaces for a new VNet or a hub-and-spoke estate.
- A merger, acquisition or VPN connection adds a range that might overlap yours.
- You need to size subnets and account for the five Azure-reserved addresses.
- A plan uses GatewaySubnet, AzureFirewallSubnet or AzureBastionSubnet.
- You are reviewing VNet peering or private DNS before deployment.
- You need a repeatable gate for host bits, overlap and reserved subnet mistakes.

## When not to use

- You need dynamic routing design (BGP, route servers, SD-WAN): this is not a routing protocol guide.
- You need application authorization or API security: use `api-security`.
- You need the wider security register: use `owasp-top10-asvs`.
- You need cross-region resilience and failover design: use `mission-critical-architecture`.
- You need performance tuning or telemetry: use `observability-engineering`.

## Core principles

1. **A hostname is not an address, and an address is not a route.** Prove each transition
   separately; do not treat a DNS answer, a ping or a TLS handshake as proof of the next layer.
2. **Parse the CIDR, do not pattern-match it.** Reject host bits. `10.0.0.1/24` is not a network.
3. **Use private space deliberately.** RFC 1918 and RFC 6598 are the private IPv4 choices here;
   IPv6 uses ULA. Public ranges are a policy rejection even though Azure can carry public IPs.
4. **Respect Azure's reserved addresses.** Every IPv4 subnet loses five addresses; capacity is
   `2^(32-prefix) - 5`.
5. **Use the sourced sizes.** IPv4 is `/2` to `/29`, IPv6 subnets are exactly `/64`. GatewaySubnet
   `/27` is a recommendation; firewall and bastion `/26` are requirements.
6. **Reserved names are contracts.** GatewaySubnet, AzureFirewallSubnet and AzureBastionSubnet
   must match their purpose.
7. **Peering needs distinct space.** Two VNets cannot peer successfully when their spaces overlap;
   self-peerings and unknown endpoints are configuration errors.

## Workflow

1. **Inventory the spaces.** List every VNet, including acquired, on-premises and partner ranges.
2. **Allocate non-overlapping private blocks.** Prefer contiguous summaries so a future merger has
   room; label the allocation policy explicitly.
3. **Carve subnets inside each VNet.** Reject host bits, overlaps and names that collide.
4. **Apply the sourced size rules.** IPv4 `/2`-`/29`, IPv6 `/64`, firewall and bastion `/26` or
   larger, GatewaySubnet `/27` recommendation.
5. **Size for hosts.** Subtract the five reserved addresses and compare with `hosts_needed`.
6. **Add peerings and DNS.** Peer only distinct spaces; record private DNS zones and resolvers
   separately from routes and authorization.
7. **Run the gate.** Default warnings are visible; use `--strict` for a release gate.

## Decision guide

| Situation | Prefer | Because |
|---|---|---|
| New hub VNet | A private `/16` or similar, documented allocation | Leaves room without inventing a percentage rule |
| Workload subnet | A prefix that fits `hosts_needed` after five reserved addresses | Azure reserves five IPv4 addresses |
| GatewaySubnet | `/27` or larger | The VPN Gateway tutorial recommends `/27` or larger |
| AzureFirewallSubnet | `/26` or larger | The Azure Firewall FAQ documents the `/26` requirement |
| AzureBastionSubnet | `/26` or larger | The Bastion FAQ states the `/26` minimum |
| Two VNets need connectivity | Non-overlapping spaces plus a peering | Overlapping spaces cannot be peered |
| DNS name resolves | Record the zone and resolver, then test the route | Resolution is not reachability |

## Examples

Python: parse the network and compute usable hosts after the five reserved addresses.

```python
import ipaddress

network = ipaddress.ip_network("10.0.0.0/24")
usable = network.num_addresses - 5
assert usable == 251
print("python", network, usable)
```

TypeScript: the same capacity arithmetic for a subnet picker.

```ts
function usable(prefix: number): number {
  return 2 ** (32 - prefix) - 5;
}
const cases: Array<[number, number]> = [[24, 251], [27, 27], [26, 59]];
for (const [prefix, expected] of cases) {
  if (usable(prefix) !== expected) throw new Error(String(prefix));
}
console.log("typescript", usable(24));
```

Go: capacity checks before a subnet is accepted into the plan.

```go
package main

import "fmt"

func usable(prefix int) int {
	return (1 << (32 - prefix)) - 5
}

func main() {
	cases := []struct {
		prefix, want int
	}{{24, 251}, {27, 27}, {26, 59}}
	for _, c := range cases {
		if usable(c.prefix) != c.want {
			panic(c.prefix)
		}
	}
	fmt.Println("go", usable(24))
}
```

Rust: the five reserved addresses are part of the capacity contract.

```rust
fn usable(prefix: u32) -> u32 {
    (1u32 << (32 - prefix)) - 5
}
fn main() {
    let cases = [(24u32, 251u32), (27, 27), (26, 59)];
    for (prefix, want) in cases {
        assert_eq!(usable(prefix), want, "{}", prefix);
    }
    println!("rust {}", usable(24));
}
```

## Patterns and anti-patterns

```text
✅ Do: use a private RFC 1918 space.
  vnets:
    - name: hub
      spaces: [10.0.0.0/16]
❌ Don't: allocate a public range as an internal VNet.
  vnets:
    - name: hub
      spaces: [8.8.8.0/24]

✅ Do: write the network address with no host bits.
  subnets:
    - {name: app, prefix: 10.0.3.0/24, purpose: workload}
❌ Don't: put a host address in the prefix field.
  subnets:
    - {name: app, prefix: 10.0.3.1/24, purpose: workload}

✅ Do: use the reserved name and the sourced size.
  subnets:
    - {name: GatewaySubnet, prefix: 10.0.0.0/27, purpose: gateway}
❌ Don't: call a gateway subnet by another name or shrink it below the recommendation.
  subnets:
    - {name: data, prefix: 10.0.0.0/28, purpose: gateway}

✅ Do: peer two VNets with distinct spaces.
  peerings:
    - {from: hub, to: spoke}
❌ Don't: peer a VNet to itself or to an unknown name.
  peerings:
    - {from: hub, to: hub}
    - {from: hub, to: missing}

✅ Do: check capacity after the five reserved addresses.
  subnets:
    - {name: app, prefix: 10.0.3.0/24, purpose: workload, hosts_needed: 200}
❌ Don't: claim 300 usable hosts from a /24.
  subnets:
    - {name: app, prefix: 10.0.3.0/24, purpose: workload, hosts_needed: 300}
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Hub and spoke | `python3 scripts/cidr_plan.py assets/examples/hub-spoke.yaml` | Private spaces, subnet sizes, reserved names and peering validate | That the deployed routes work |
| Overlap | `python3 scripts/cidr_plan.py assets/examples/overlapping.yaml` | Overlap, host bits, prefixes, names and peering errors fail | That every possible conflict is listed |
| Gateway WARN | `python3 scripts/cidr_plan.py assets/examples/gateway-small.yaml` | A small GatewaySubnet is a visible WARN and passes by default | That `/28` is acceptable |
| Strict gate | `python3 scripts/cidr_plan.py assets/examples/gateway-small.yaml --strict` | The recommendation WARN fails the release gate | That every warning is a defect |
| JSON contract | `python3 scripts/cidr_plan.py PATH --json` | CI can read `schema_version`, `tool`, `ok` and counts | The quality of the allocation |

## Checklist

- [ ] Every VNet space is private and free of host bits.
- [ ] VNet spaces do not overlap, including acquired and partner ranges.
- [ ] Every subnet sits inside its VNet and does not overlap a sibling.
- [ ] IPv4 prefixes are `/2`-`/29`; IPv6 subnets are `/64`.
- [ ] `hosts_needed` fits after the five reserved IPv4 addresses.
- [ ] GatewaySubnet, AzureFirewallSubnet and AzureBastionSubnet have the right name and size.
- [ ] Peerings use existing, distinct, non-overlapping VNets.
- [ ] Private DNS zones and resolvers are recorded separately from routes and authorization.

## Sharp edges

- **Recommendation versus requirement.** GatewaySubnet `/27` is a recommendation; firewall and
  bastion `/26` are requirements. Do not turn one into the other.
- **Five reserved addresses are IPv4.** The formula applies to IPv4 subnets; do not copy it to IPv6.
- **Private-only is policy.** Azure can use public IP addresses in a VNet; this plan refuses them
  as an internal design choice.
- **No growth percentage.** The plan does not invent 30% headroom. Size from a documented demand
  figure; `hosts_needed` is optional.
- **No minimum subnet count.** A VNet entry with no subnets is allowed; this skill does not impose a
  subnet count.
- **A DNS answer is not a route.** Name resolution, next-hop selection, policy and authorization
  fail independently.
- **Peering is not transit.** A hub-and-spoke peering does not automatically provide spoke-to-spoke
  routing or gateway transit; design those explicitly.

## Related skills

- `azure-landing-zones` — VNet topology inside a landing zone.
- `global-traffic-routing` — public ingress and regional failover.
- `service-communication` — protocols and retries across the hops.
- `kubernetes-workloads` — CNI, network policy and cluster egress.
- `mission-critical-architecture` — multi-region and stamp design.
- `threat-modeling-compliance` — trust boundaries and their evidence.

## Reference files

| File | Read it when |
|---|---|
| [references/network-planning-facts.md](references/network-planning-facts.md) | You need the sourced Azure ranges, reserved addresses, subnet size rules or policy labels |

## Sources

- [Azure Virtual Network FAQ](https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-faq):
  recommends the RFC 1918 ranges, supports the RFC 6598 `100.64/10` shared space as private, says
  Azure reserves the first four and last address (five) in each subnet, states the smallest IPv4
  subnet is `/29` and the largest is `/2`, and states IPv6 subnets must be exactly `/64`.
- [Azure VPN Gateway site-to-site tutorial](https://learn.microsoft.com/en-us/azure/vpn-gateway/tutorial-site-to-site-portal):
  the virtual network gateway requires a specific subnet named `GatewaySubnet`; it is best to
  specify `/27` or larger.
- [Azure Firewall FAQ](https://learn.microsoft.com/en-us/azure/firewall/firewall-faq): explains why
  Azure Firewall needs a `/26` subnet and states that a `/26` is sufficient for scaling.
- [Azure Bastion FAQ](https://learn.microsoft.com/en-us/azure/bastion/bastion-faq): for resources
  deployed on or after 2 November 2021, the minimum `AzureBastionSubnet` size is `/26` or larger.
- [Azure CAF network topology and connectivity](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/ready/landing-zone/design-area/network-topology-and-connectivity):
  the connectivity subscription hosts Azure Virtual WAN, Virtual Network Gateways, Azure Firewall
  and Azure DNS private zones; virtual networks can be peered directly or indirectly via the hub.
- [RFC 1918](https://www.rfc-editor.org/rfc/rfc1918): “Address Allocation for Private Internets.”
- [RFC 6598](https://www.rfc-editor.org/rfc/rfc6598): “IANA-Reserved IPv4 Prefix for Shared Address
  Space.”
- [RFC 1034](https://www.rfc-editor.org/rfc/rfc1034): “Domain names - concepts and facilities.”
- [RFC 1035](https://www.rfc-editor.org/rfc/rfc1035): “Domain names - implementation and
  specification.”
- [RFC 8200](https://www.rfc-editor.org/rfc/rfc8200): “Internet Protocol, Version 6 (IPv6)
  Specification.”
- [RFC 4193](https://www.rfc-editor.org/rfc/rfc4193): defines the `fc00::/7` unique local IPv6
  address space used by the private-only policy.
- [NIST SP 800-207](https://csrc.nist.gov/pubs/sp/800/207/final): “Zero Trust Architecture.”
- [Packet path and forwarding evidence](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/networking/01-packet-path-and-forwarding-evidence.md):
  “Prove reachability as an ordered chain of independently evidenced state transitions.”
- [Zero-trust network observability](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/networking/05-zero-trust-network-observability.md):
  “Do not infer trust from location, infer authorization from identity and context.”
- [Private networking and VNet injection](https://github.com/DrHazemAli/enterprise-system-design/blob/main/reference/07-security-and-safety/36-private-networking-and-vnet-injection.md):
  “A service name is not a network path”; private networking changes reachability but does not
  replace identity or authorization.
