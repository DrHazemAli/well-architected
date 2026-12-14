#!/usr/bin/env python3
"""Validate an internal IPv4/IPv6 address plan for Azure virtual networks.

Usage:
    python3 scripts/cidr_plan.py PLAN [--strict] [--json] [--report]

    PLAN is one YAML file with vnets, spaces, subnets and peerings.
    --strict   treat WARN findings as failures (exit 1).
    --json     print one JSON object with schema_version, tool and ok.
    --report   print RESULT and exit 0 even when findings exist.

Rules:
    * vnets is a non-empty list; every vnet has a unique name and at least one
      space. Subnets and peerings are optional lists and are validated when present.
    * spaces and subnet prefixes must parse as CIDR with no host bits.
    * IPv4 spaces must be RFC 1918 or RFC 6598; IPv6 spaces must be ULA.
    * IPv4 prefixes must be between /2 and /29; IPv6 must be exactly /64.
    * VNet spaces must not overlap; a subnet must sit inside its VNet and must
      not overlap another subnet in that VNet; subnet names are unique per VNet.
    * purposes are workload, gateway, firewall, bastion or management. A
      GatewaySubnet, AzureFirewallSubnet or AzureBastionSubnet must use its
      reserved name and purpose.
    * GatewaySubnet /27 is a recommendation: a smaller subnet is a WARN.
      AzureFirewallSubnet and AzureBastionSubnet need /26 or larger: smaller is
      a FAIL. These are the only sourced size rules in this skill.
    * five Azure-reserved IPv4 addresses per subnet are removed before comparing
      usable hosts with an optional hosts_needed value.
    * peering endpoints must exist, cannot point at the same VNet, and cannot
      connect VNets whose spaces overlap.
    * Only standard-library modules and PyYAML are used. No clock, network or
      randomness; the same plan always produces the same output.

Exit codes:
    0  PASS, or RESULT with --report
    1  FAIL: at least one failure, or a warning under --strict
    2  invalid input: missing file, unreadable file or malformed YAML
"""

from __future__ import annotations

import argparse
import ipaddress
import json
import sys
from dataclasses import dataclass
from pathlib import Path

import yaml

TOOL = "cidr-plan"
SCHEMA_VERSION = 1

PURPOSES = {"workload", "gateway", "firewall", "bastion", "management"}
RESERVED = {
    "gateway": "GatewaySubnet",
    "firewall": "AzureFirewallSubnet",
    "bastion": "AzureBastionSubnet",
}
PRIVATE_V4 = tuple(
    ipaddress.ip_network(cidr)
    for cidr in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10")
)
ULA_V6 = ipaddress.ip_network("fc00::/7")


class InputProblem(Exception):
    """The plan cannot be read or parsed."""


@dataclass(frozen=True)
class Finding:
    rule: str
    severity: str
    message: str


@dataclass
class Plan:
    path: str
    vnets: int
    subnets: int
    peerings: int
    findings: list[Finding]


def parse_cidr(value: object, label: str) -> ipaddress._BaseNetwork | None:
    if not isinstance(value, str):
        return None
    try:
        return ipaddress.ip_network(value, strict=True)
    except ValueError:
        try:
            ipaddress.ip_network(value, strict=False)
        except ValueError:
            return None
        raise ValueError(f"{label}: host bits set in {value}") from None


def is_private(network: ipaddress._BaseNetwork) -> bool:
    if network.version == 4:
        return any(network.subnet_of(private) for private in PRIVATE_V4)
    return network.subnet_of(ULA_V6)


def usable_ipv4(network: ipaddress.IPv4Network) -> int:
    return max(network.num_addresses - 5, 0)


def load(path: Path) -> dict:
    if not path.exists():
        raise InputProblem(f"{path} does not exist")
    if not path.is_file():
        raise InputProblem(f"{path} is not a regular file")
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise InputProblem(f"{path}: cannot read ({exc})") from exc
    try:
        data = yaml.safe_load(text)
    except yaml.YAMLError as exc:
        raise InputProblem(f"{path}: not valid YAML: {exc}") from exc
    if not isinstance(data, dict):
        raise InputProblem(f"{path}: plan must be a YAML mapping")
    return data


def validate(data: dict, path: Path) -> Plan:
    findings: list[Finding] = []
    vnets_raw = data.get("vnets")
    if not isinstance(vnets_raw, list) or not vnets_raw:
        findings.append(Finding("missing-vnets", "FAIL", "vnets must be a non-empty list"))
        return Plan(str(path), 0, 0, 0, findings)

    vnets: list[dict] = []
    seen_names: set[str] = set()
    all_spaces: list[tuple[str, ipaddress._BaseNetwork]] = []
    subnet_total = 0

    for entry in vnets_raw:
        if not isinstance(entry, dict):
            findings.append(Finding("vnet-not-object", "FAIL", "each vnet must be a mapping"))
            continue
        name = entry.get("name")
        name_value = name if isinstance(name, str) else ""
        label = name_value or "(no vnet name)"
        if not name_value:
            findings.append(Finding("missing-vnet-name", "FAIL", "vnet name is required"))
        elif name_value in seen_names:
            findings.append(
                Finding("duplicate-vnet", "FAIL", f"vnet {name_value} appears more than once")
            )
        seen_names.add(name_value)

        spaces_raw = entry.get("spaces")
        spaces: list[ipaddress._BaseNetwork] = []
        if not isinstance(spaces_raw, list) or not spaces_raw:
            findings.append(
                Finding("missing-spaces", "FAIL", f"{label}: spaces must be a non-empty list")
            )
        else:
            for raw in spaces_raw:
                try:
                    network = parse_cidr(raw, label)
                except ValueError as exc:
                    findings.append(Finding("host-bits", "FAIL", str(exc)))
                    continue
                if network is None:
                    findings.append(
                        Finding("invalid-cidr", "FAIL", f"{label}: invalid CIDR {raw!r}")
                    )
                    continue
                if not is_private(network):
                    findings.append(
                        Finding(
                            "non-private-space",
                            "FAIL",
                            f"{label}: {network} is not RFC 1918, RFC 6598 or IPv6 ULA",
                        )
                    )
                if network.version == 4 and not 2 <= network.prefixlen <= 29:
                    findings.append(
                        Finding(
                            "invalid-ipv4-prefix",
                            "FAIL",
                            f"{label}: IPv4 {network} must be between /2 and /29",
                        )
                    )
                if network.version == 6 and network.prefixlen != 64:
                    findings.append(
                        Finding(
                            "invalid-ipv6-prefix",
                            "FAIL",
                            f"{label}: IPv6 {network} must be exactly /64",
                        )
                    )
                spaces.append(network)
                all_spaces.append((name_value, network))

        for index, first in enumerate(spaces):
            for second in spaces[index + 1 :]:
                if first.overlaps(second):
                    findings.append(
                        Finding(
                            "space-overlap",
                            "FAIL",
                            f"{label}: spaces {first} and {second} overlap",
                        )
                    )

        subnets_raw = entry.get("subnets", [])
        subnets: list[ipaddress._BaseNetwork] = []
        seen_subnets: set[str] = set()
        if not isinstance(subnets_raw, list):
            findings.append(
                Finding("invalid-subnets", "FAIL", f"{label}: subnets must be a list")
            )
        else:
            subnet_total += len(subnets_raw)
            for subnet in subnets_raw:
                if not isinstance(subnet, dict):
                    findings.append(
                        Finding("subnet-not-object", "FAIL", f"{label}: subnet must be a mapping")
                    )
                    continue
                subnet_name = subnet.get("name")
                subnet_name_value = subnet_name if isinstance(subnet_name, str) else ""
                subnet_label = f"{label}/{subnet_name_value or '(no name)'}"
                if not subnet_name_value:
                    findings.append(
                        Finding("missing-subnet-name", "FAIL", f"{label}: subnet name is required")
                    )
                elif subnet_name_value in seen_subnets:
                    findings.append(
                        Finding(
                            "duplicate-subnet",
                            "FAIL",
                            f"{subnet_label}: duplicate subnet name",
                        )
                    )
                seen_subnets.add(subnet_name_value)

                try:
                    prefix = parse_cidr(subnet.get("prefix"), subnet_label)
                except ValueError as exc:
                    findings.append(Finding("host-bits", "FAIL", str(exc)))
                    prefix = None
                if prefix is None:
                    findings.append(
                        Finding(
                            "invalid-cidr",
                            "FAIL",
                            f"{subnet_label}: invalid prefix {subnet.get('prefix')!r}",
                        )
                    )
                else:
                    if not is_private(prefix):
                        findings.append(
                            Finding(
                                "non-private-space",
                                "FAIL",
                                f"{subnet_label}: {prefix} is not private",
                            )
                        )
                    if prefix.version == 4 and not 2 <= prefix.prefixlen <= 29:
                        findings.append(
                            Finding(
                                "invalid-ipv4-prefix",
                                "FAIL",
                                f"{subnet_label}: IPv4 {prefix} must be between /2 and /29",
                            )
                        )
                    if prefix.version == 6 and prefix.prefixlen != 64:
                        findings.append(
                            Finding(
                                "invalid-ipv6-prefix",
                                "FAIL",
                                f"{subnet_label}: IPv6 {prefix} must be exactly /64",
                            )
                        )
                    if not any(
                        prefix.version == space.version and prefix.subnet_of(space)
                        for space in spaces
                    ):
                        findings.append(
                            Finding(
                                "subnet-outside-vnet",
                                "FAIL",
                                f"{subnet_label}: {prefix} is outside the VNet spaces",
                            )
                        )
                    for other in subnets:
                        if prefix.version == other.version and prefix.overlaps(other):
                            findings.append(
                                Finding(
                                    "subnet-overlap",
                                    "FAIL",
                                    f"{subnet_label}: {prefix} overlaps {other}",
                                )
                            )
                    subnets.append(prefix)

                purpose = subnet.get("purpose")
                if purpose not in PURPOSES:
                    findings.append(
                        Finding(
                            "unknown-purpose",
                            "FAIL",
                            f"{subnet_label}: unknown purpose {purpose!r}",
                        )
                    )
                else:
                    expected = RESERVED.get(purpose)
                    if expected and subnet_name_value != expected:
                        findings.append(
                            Finding(
                                "purpose-name-mismatch",
                                "FAIL",
                                f"{subnet_label}: purpose {purpose} needs name {expected}",
                            )
                        )
                    if subnet_name_value in RESERVED.values():
                        matching = [key for key, value in RESERVED.items() if value == subnet_name_value][0]
                        if purpose != matching:
                            findings.append(
                                Finding(
                                    "purpose-name-mismatch",
                                    "FAIL",
                                    f"{subnet_label}: reserved name needs purpose {matching}",
                                )
                            )

                if subnet_name_value == "GatewaySubnet" and prefix is not None and prefix.version == 4:
                    if prefix.prefixlen > 27:
                        findings.append(
                            Finding(
                                "gateway-subnet-small",
                                "WARN",
                                f"{subnet_label}: /27 or larger is recommended for GatewaySubnet",
                            )
                        )
                if subnet_name_value in ("AzureFirewallSubnet", "AzureBastionSubnet") and prefix is not None:
                    if prefix.version == 4 and prefix.prefixlen > 26:
                        findings.append(
                            Finding(
                                "reserved-subnet-too-small",
                                "FAIL",
                                f"{subnet_label}: {subnet_name_value} needs /26 or larger",
                            )
                        )

                hosts_needed = subnet.get("hosts_needed")
                if hosts_needed is not None:
                    if type(hosts_needed) is not int or hosts_needed <= 0:
                        findings.append(
                            Finding(
                                "invalid-hosts-needed",
                                "FAIL",
                                f"{subnet_label}: hosts_needed must be a positive integer",
                            )
                        )
                    elif prefix is not None and prefix.version == 4:
                        if usable_ipv4(prefix) < hosts_needed:
                            findings.append(
                                Finding(
                                    "insufficient-hosts",
                                    "FAIL",
                                    f"{subnet_label}: {usable_ipv4(prefix)} usable hosts "
                                    f"(five reserved) < {hosts_needed}",
                                )
                            )

        vnets.append({"name": name_value, "spaces": spaces})

    for index, first in enumerate(all_spaces):
        for second in all_spaces[index + 1 :]:
            if first[0] != second[0] and first[1].version == second[1].version:
                if first[1].overlaps(second[1]):
                    findings.append(
                        Finding(
                            "vnet-overlap",
                            "FAIL",
                            f"{first[0]} and {second[0]} spaces overlap",
                        )
                    )

    peerings_raw = data.get("peerings", [])
    peering_count = 0
    if not isinstance(peerings_raw, list):
        findings.append(Finding("invalid-peerings", "FAIL", "peerings must be a list"))
    else:
        peering_count = len(peerings_raw)
        by_name = {vnet["name"]: vnet for vnet in vnets}
        for peering in peerings_raw:
            if not isinstance(peering, dict):
                findings.append(
                    Finding("peering-not-object", "FAIL", "each peering must be a mapping")
                )
                continue
            source = peering.get("from")
            target = peering.get("to")
            if source not in by_name or target not in by_name:
                findings.append(
                    Finding(
                        "unknown-peering",
                        "FAIL",
                        f"peering {source!r} -> {target!r} references an unknown VNet",
                    )
                )
                continue
            if source == target:
                findings.append(
                    Finding("self-peering", "FAIL", f"peering {source} -> {target} is self")
                )
                continue
            for first in by_name[source]["spaces"]:
                for second in by_name[target]["spaces"]:
                    if first.version == second.version and first.overlaps(second):
                        findings.append(
                            Finding(
                                "peering-overlap",
                                "FAIL",
                                f"peering {source} -> {target} connects overlapping spaces",
                            )
                        )

    return Plan(
        path=str(path),
        vnets=len(vnets),
        subnets=subnet_total,
        peerings=peering_count,
        findings=findings,
    )


def effective(findings: list[Finding], strict: bool) -> list[tuple[Finding, str]]:
    return [
        (item, "FAIL" if item.severity == "FAIL" or strict else "WARN")
        for item in findings
    ]


def render(plan: Plan, strict: bool, status: str) -> str:
    items = effective(plan.findings, strict)
    fail = sum(1 for _, severity in items if severity == "FAIL")
    warn = sum(1 for _, severity in items if severity == "WARN")
    first = (
        f"{status}: {Path(plan.path).name}: {plan.vnets} vnets, {plan.subnets} subnets, "
        f"{plan.peerings} peerings, {fail} fail, {warn} warn"
    )
    lines = [first]
    lines.extend(
        f"{Path(plan.path).name}: [{severity}] [{item.rule}] {item.message}"
        for item, severity in items
    )
    return "\n".join(lines)


def payload(plan: Plan, strict: bool, status: str) -> dict:
    items = effective(plan.findings, strict)
    fail = sum(1 for _, severity in items if severity == "FAIL")
    warn = sum(1 for _, severity in items if severity == "WARN")
    return {
        "schema_version": SCHEMA_VERSION,
        "tool": TOOL,
        "ok": status != "FAIL",
        "status": status,
        "path": plan.path,
        "vnets": plan.vnets,
        "subnets": plan.subnets,
        "peerings": plan.peerings,
        "fail": fail,
        "warn": warn,
        "strict": strict,
        "findings": [
            {"rule": item.rule, "severity": severity, "message": item.message}
            for item, severity in items
        ],
    }


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("plan", help="YAML CIDR plan")
    parser.add_argument("--strict", action="store_true", help="treat WARN as failure")
    parser.add_argument("--report", action="store_true", help="print RESULT and exit 0")
    parser.add_argument("--json", action="store_true", help="print one JSON object")
    args = parser.parse_args(argv)

    try:
        data = load(Path(args.plan))
        plan = validate(data, Path(args.plan))
    except InputProblem as exc:
        if args.json:
            print(
                json.dumps(
                    {
                        "schema_version": SCHEMA_VERSION,
                        "tool": TOOL,
                        "ok": False,
                        "status": "ERROR",
                        "error": str(exc),
                    },
                    indent=2,
                )
            )
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    fail = any(
        item.severity == "FAIL" or (args.strict and item.severity == "WARN")
        for item in plan.findings
    )
    status = "RESULT" if args.report else ("FAIL" if fail else "PASS")
    if args.json:
        print(json.dumps(payload(plan, args.strict, status), indent=2))
    else:
        print(render(plan, args.strict, status))
    return 1 if status == "FAIL" else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
