#!/usr/bin/env python3
"""Check transport/wire protocol claims and nominal TCP/TLS/WebSocket wire arithmetic.

Usage:
    python3 scripts/wire_contract.py TRANSPORT.yaml [--json]

Rules:
  * WebSocket: handshake version 13, clients mask, servers do not mask, forbidden close codes
    (1004/1005/1006/1015), 3000-3999 IANA-registered, 4000-4999 private-use (cannot be IANA or
    standard), codes outside 1000-4999 rejected.
  * TLS 1.3: plaintext <= 16384 B, ciphertext <= 16640 B, AEAD expansion <= 255 B; 0-RTT needs
    replay protection.
  * HTTP/3 requires QUIC with UDP and TLS 1.3; QUIC datagrams are unreliable (no retransmit flag).
  * WebTransport over HTTP/3 is draft-17 as of 2026-12-16, not RFC 9297 (HTTP Datagrams/Capsule).
  * Framing assumptions: IPv4 20..60 B, TCP >= 20 B, WebSocket unmasked header 2/4/10 B for
    payload <=125 / <=65535 / larger, TLS record overhead 5 + 1 inner content type + AEAD
    expansion + padding. Wire Gbps must fit link_gbps. Framing arithmetic models TCP/TLS/WebSocket;
    omit framing for pure QUIC/HTTP3/WebTransport budgets and model packet protection separately.

Exit 0 pass, 1 findings, 2 invalid input. Deterministic: standard library plus PyYAML;
no packet capture, TLS handshake, clock, network or code execution.
"""
from __future__ import annotations

import argparse
import sys
from decimal import Decimal
from pathlib import Path
from typing import Any

from rt_common import (
    InputProblem, allowed, as_bool, as_int, as_mapping, as_number, as_string, fmt, load_yaml, report,
)

TOOL = "wire-contract"
TRANSPORTS = {"tcp", "tls13", "websocket", "quic", "http3", "webtransport"}
TOP_KEYS = {"schema_version", "name", "transport", "websocket", "tls", "quic", "http3", "webtransport", "framing"}
USE_VALUES = {"standard", "private", "application"}
REGISTRIES = {"iana", "private"}
FORBIDDEN_CLOSE = {1004, 1005, 1006, 1015}


def parse_websocket(value: Any) -> dict[str, Any]:
    ws = as_mapping(value, "websocket")
    allowed(ws, {"handshake_version", "client_masked", "server_masked", "close_codes"}, "websocket")
    codes = ws.get("close_codes", [])
    if not isinstance(codes, list):
        raise InputProblem("websocket.close_codes must be a list")
    parsed_codes = []
    for index, item in enumerate(codes):
        where = f"websocket.close_codes[{index}]"
        code = as_mapping(item, where)
        allowed(code, {"code", "use", "registry"}, where)
        use = as_string(code.get("use"), f"{where}.use")
        if use not in USE_VALUES:
            raise InputProblem(f"{where}.use must be one of {sorted(USE_VALUES)}")
        registry = as_string(code.get("registry"), f"{where}.registry")
        if registry not in REGISTRIES:
            raise InputProblem(f"{where}.registry must be one of {sorted(REGISTRIES)}")
        parsed_codes.append({
            "code": as_int(code.get("code"), f"{where}.code"),
            "use": use,
            "registry": registry,
        })
    return {
        "handshake_version": as_int(ws.get("handshake_version"), "websocket.handshake_version", minimum=1),
        "client_masked": as_bool(ws.get("client_masked"), "websocket.client_masked"),
        "server_masked": as_bool(ws.get("server_masked"), "websocket.server_masked"),
        "close_codes": parsed_codes,
    }


def parse_tls(value: Any) -> dict[str, Any]:
    tls = as_mapping(value, "tls")
    allowed(tls, {"version", "plaintext_max_bytes", "ciphertext_max_bytes", "aead_expansion_bytes",
                  "padding_bytes", "zero_rtt", "replay_protection"}, "tls")
    version = as_string(tls.get("version"), "tls.version")
    if version != "1.3":
        raise InputProblem("tls.version must be 1.3")
    return {
        "version": version,
        "plaintext_max_bytes": as_int(tls.get("plaintext_max_bytes"), "tls.plaintext_max_bytes", minimum=1),
        "ciphertext_max_bytes": as_int(tls.get("ciphertext_max_bytes"), "tls.ciphertext_max_bytes", minimum=1),
        "aead_expansion_bytes": as_int(tls.get("aead_expansion_bytes"), "tls.aead_expansion_bytes"),
        "padding_bytes": as_int(tls.get("padding_bytes"), "tls.padding_bytes"),
        "zero_rtt": as_bool(tls.get("zero_rtt"), "tls.zero_rtt"),
        "replay_protection": as_bool(tls.get("replay_protection"), "tls.replay_protection"),
    }


def parse_framing(value: Any) -> dict[str, Any]:
    f = as_mapping(value, "framing")
    allowed(f, {"record_payload_bytes", "frames_per_packet", "rate_per_s", "link_gbps",
                "ethernet", "ipv4_header_bytes", "tcp_header_bytes", "ws_header_bytes",
                "tls_overhead_bytes"}, "framing")
    eth_raw = as_mapping(f.get("ethernet"), "framing.ethernet")
    allowed(eth_raw, {"header_bytes", "fcs_bytes", "ifg_bytes", "preamble_bytes", "sfd_bytes"},
            "framing.ethernet")
    ethernet = {
        key: as_int(eth_raw.get(key), f"framing.ethernet.{key}")
        for key in ("header_bytes", "fcs_bytes", "ifg_bytes", "preamble_bytes", "sfd_bytes")
    }
    return {
        "record_payload_bytes": as_int(f.get("record_payload_bytes"), "framing.record_payload_bytes", minimum=1),
        "frames_per_packet": as_int(f.get("frames_per_packet"), "framing.frames_per_packet", minimum=1),
        "rate_per_s": as_number(f.get("rate_per_s"), "framing.rate_per_s", positive=True),
        "link_gbps": as_number(f.get("link_gbps"), "framing.link_gbps", positive=True),
        "ethernet": ethernet,
        "ipv4_header_bytes": as_int(f.get("ipv4_header_bytes"), "framing.ipv4_header_bytes"),
        "tcp_header_bytes": as_int(f.get("tcp_header_bytes"), "framing.tcp_header_bytes"),
        "ws_header_bytes": as_int(f.get("ws_header_bytes"), "framing.ws_header_bytes"),
        "tls_overhead_bytes": as_int(f.get("tls_overhead_bytes"), "framing.tls_overhead_bytes"),
    }


def parse(raw: Any) -> dict[str, Any]:
    root = as_mapping(raw, "manifest")
    allowed(root, TOP_KEYS, "manifest")
    if root.get("schema_version") != 1:
        raise InputProblem("schema_version must be 1")
    name = as_string(root.get("name"), "name")
    transport = as_string(root.get("transport"), "transport")
    if transport not in TRANSPORTS:
        raise InputProblem(f"transport must be one of {sorted(TRANSPORTS)}")
    parsed: dict[str, Any] = {"name": name, "transport": transport}
    if "websocket" in root:
        parsed["websocket"] = parse_websocket(root["websocket"])
    if "tls" in root:
        parsed["tls"] = parse_tls(root["tls"])
    if "quic" in root:
        quic = as_mapping(root["quic"], "quic")
        allowed(quic, {"udp", "tls13", "datagrams", "retransmit_datagrams"}, "quic")
        parsed["quic"] = {
            key: as_bool(quic.get(key), f"quic.{key}")
            for key in ("udp", "tls13", "datagrams", "retransmit_datagrams")
        }
    if "http3" in root:
        http3 = as_mapping(root["http3"], "http3")
        allowed(http3, {"quic"}, "http3")
        parsed["http3"] = {"quic": as_bool(http3.get("quic"), "http3.quic")}
    if "webtransport" in root:
        wt = as_mapping(root["webtransport"], "webtransport")
        allowed(wt, {"status_claim"}, "webtransport")
        status = as_string(wt.get("status_claim"), "webtransport.status_claim")
        if status not in {"draft-17", "rfc", "rfc-9297"}:
            raise InputProblem("webtransport.status_claim must be draft-17, rfc or rfc-9297")
        parsed["webtransport"] = {"status_claim": status}
    if "framing" in root:
        parsed["framing"] = parse_framing(root["framing"])
    return parsed


def evaluate(manifest: dict[str, Any]) -> tuple[list[dict[str, str]], dict[str, str]]:
    findings: list[dict[str, str]] = []

    def add(rule: str, locator: str, message: str) -> None:
        findings.append({"rule": rule, "locator": locator, "severity": "FAIL", "message": message})

    ws = manifest.get("websocket")
    if ws is not None:
        if ws["handshake_version"] != 13:
            add("ws-handshake-version", "websocket.handshake_version", "WebSocket handshake version must be 13")
        if not ws["client_masked"]:
            add("ws-client-masking", "websocket.client_masked", "clients must mask frames")
        if ws["server_masked"]:
            add("ws-server-masking", "websocket.server_masked", "servers must not mask frames")
        for item in ws["close_codes"]:
            code = item["code"]
            loc = f"websocket.close_codes[{code}]"
            if code in FORBIDDEN_CLOSE:
                add("ws-close-code-forbidden", loc,
                    f"close code {code} must not be sent in a Close frame")
            if code < 1000 or code > 4999:
                add("ws-close-code-range", loc, f"close code {code} outside valid 1000-4999 range")
            if 4000 <= code <= 4999 and (item["use"] == "standard" or item["registry"] == "iana"):
                add("ws-close-code-private-use", loc,
                    f"close code {code} is private-use (4000-4999) and cannot be IANA/standard")
            if 3000 <= code <= 3999 and item["registry"] != "iana":
                add("ws-close-code-range", loc,
                    f"close code {code} in 3000-3999 must be IANA-registered; use 4000-4999 for private agreements")

    tls = manifest.get("tls")
    if tls is not None:
        if tls["plaintext_max_bytes"] > 16384:
            add("tls-record-limit", "tls.plaintext_max_bytes",
                "TLSPlaintext fragment must not exceed 2^14 (16384) bytes")
        if tls["ciphertext_max_bytes"] > 16640:
            add("tls-record-limit", "tls.ciphertext_max_bytes",
                "TLSCiphertext length must not exceed 2^14 + 256 (16640) bytes")
        if tls["aead_expansion_bytes"] > 255:
            add("tls-record-limit", "tls.aead_expansion_bytes",
                "TLS 1.3 AEAD expansion must not exceed 255 bytes")
        if tls["zero_rtt"] and not tls["replay_protection"]:
            add("tls-0rtt-replay", "tls.zero_rtt",
                "TLS 0-RTT needs explicit replay protection or must be disabled")

    quic = manifest.get("quic")
    http3 = manifest.get("http3")
    needs_quic = manifest["transport"] in {"http3", "webtransport"} or http3 is not None or manifest.get("webtransport") is not None
    if needs_quic:
        if quic is None or http3 is None:
            add("quic-http3-dependency", "http3.quic",
                "HTTP/3/WebTransport declaration needs quic and http3 sections")
        elif not quic["udp"] or not quic["tls13"] or not http3["quic"]:
            add("quic-http3-dependency", "http3.quic",
                "HTTP/3 requires QUIC over UDP with TLS 1.3 and http3.quic=true")
    if quic is not None and quic["datagrams"] and quic["retransmit_datagrams"]:
        add("quic-datagram-retransmit", "quic.retransmit_datagrams",
            "QUIC DATAGRAM frames are unreliable and are not retransmitted")

    wt = manifest.get("webtransport")
    if wt is not None and wt["status_claim"] in {"rfc", "rfc-9297"}:
        add("webtransport-status", "webtransport.status_claim",
            "WebTransport over HTTP/3 is draft-17, not RFC 9297 (HTTP Datagrams/Capsule)")
    if manifest["transport"] == "webtransport" and wt is None:
        add("webtransport-status", "webtransport.status_claim",
            "webtransport transport needs status_claim: draft-17")

    framing = manifest.get("framing")
    metrics = {"wire_gbps": "0", "bytes_per_packet": "0"}
    if framing is not None:
        if manifest["transport"] in {"quic", "http3", "webtransport"}:
            add("framing-mismatch", "framing",
                "framing fields model TCP/TLS/WebSocket; omit framing for pure QUIC/HTTP3/WebTransport "
                "or model that packet protection separately")
        if framing["ipv4_header_bytes"] < 20 or framing["ipv4_header_bytes"] > 60:
            add("framing-mismatch", "framing.ipv4_header_bytes", "IPv4 header must be 20..60 bytes")
        if framing["tcp_header_bytes"] < 20:
            add("framing-mismatch", "framing.tcp_header_bytes", "TCP header must be at least 20 bytes")
        expected_ws = None
        if ws is not None:
            payload = framing["record_payload_bytes"]
            base = 2 if payload <= 125 else 4 if payload <= 65535 else 10
            expected_ws = base + (4 if ws["server_masked"] else 0)
            if framing["ws_header_bytes"] != expected_ws:
                add("framing-mismatch", "framing.ws_header_bytes",
                    f"ws_header_bytes {framing['ws_header_bytes']} != expected {expected_ws} "
                    f"for payload {payload} and server_masked={ws['server_masked']}")
        if tls is not None:
            expected_tls = 5 + 1 + tls["aead_expansion_bytes"] + tls["padding_bytes"]
            if framing["tls_overhead_bytes"] != expected_tls:
                add("framing-mismatch", "framing.tls_overhead_bytes",
                    f"tls_overhead_bytes {framing['tls_overhead_bytes']} != expected {expected_tls} "
                    "(5 header + 1 inner content type + AEAD expansion + padding)")
        eth = framing["ethernet"]
        packet_overhead = (
            framing["ipv4_header_bytes"] + framing["tcp_header_bytes"] + framing["tls_overhead_bytes"]
            + eth["header_bytes"] + eth["fcs_bytes"] + eth["ifg_bytes"]
            + eth["preamble_bytes"] + eth["sfd_bytes"]
        )
        frames = framing["frames_per_packet"]
        bytes_per_packet = Decimal(packet_overhead + frames * (framing["record_payload_bytes"] + framing["ws_header_bytes"]))
        packets_per_s = framing["rate_per_s"] / Decimal(frames)
        wire_gbps = bytes_per_packet * packets_per_s * Decimal(8) / Decimal(1_000_000_000)
        metrics = {"wire_gbps": fmt(wire_gbps), "bytes_per_packet": fmt(bytes_per_packet)}
        if wire_gbps > framing["link_gbps"]:
            add("wire-budget", "framing.link_gbps",
                f"wire rate {fmt(wire_gbps)} Gbps exceeds link_gbps {fmt(framing['link_gbps'])}")
    return findings, metrics


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check transport and wire protocol claims.")
    parser.add_argument("manifest", help="Transport contract YAML/JSON")
    parser.add_argument("--json", action="store_true", help="Print JSON")
    args = parser.parse_args(argv)
    try:
        manifest = parse(load_yaml(Path(args.manifest)))
    except InputProblem as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    findings, metrics = evaluate(manifest)
    summary = (
        f"{manifest['name']}, {len(findings)} fail, 0 warn "
        f"(wire {metrics['wire_gbps']} Gbps, {metrics['bytes_per_packet']} B/packet)"
    )
    return report(TOOL, summary, findings, [], {
        "name": manifest["name"], "transport": manifest["transport"], **metrics,
    }, args.json)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
