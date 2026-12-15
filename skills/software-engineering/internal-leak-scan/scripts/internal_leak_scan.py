#!/usr/bin/env python3
"""Scan build outputs, responses and logs for project-scoped internal material.

Usage:
    python3 scripts/internal_leak_scan.py scan PATH [PATH ...] --manifest FILE
        [--max-findings N] [--exclude GLOB ...] [--json]

PATH may be a file or a directory; use `-` to scan stdin as `<stdin>`. The
manifest names what is internal for this project:

    version: 1
    paths: ["src/internal/**", "docs/private/**"]
    keys: ["internal_cost", "_debug"]
    values: ["payments.internal", "proj-orion"]
    patterns:
      - rule: internal-hostname
        regex: '\\b[a-z0-9.-]+\\.(?:internal|corp|intranet)\\b'
    allow:
      - path: "tests/**"
        reason: "fixtures use reserved example values"

Rules (all FAIL):
  internal-file              a scanned file path matches an internal `paths` glob
  internal-path              a line contains an internal path prefix
  internal-key               an object key or log field matches a `keys` entry
  internal-value             a line contains a `values` entry (reported masked)
  <pattern rule>             a line matches a `patterns` regex (reported masked)
  suppression-without-reason an inline allow marker is missing reason=...

Suppress a reviewed inline hit with:
    internal-leak-scan: allow reason=<why this is safe>
A marker without a reason is itself a failure. `allow` entries in the manifest
require a reason. Output never prints the raw matched value.

Exit 0 pass, 1 findings exceeded --max-findings, 2 invalid input.
Standard library plus PyYAML for YAML manifests; deterministic, no network.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

TOOL = "internal-leak-scan"
SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "__pycache__"}
MAX_BYTES = 5 * 1024 * 1024
IGNORE_MARK = "internal-leak-scan: allow"
REASON_RE = re.compile(r"\breason=(\S+)")
RULE_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
RESERVED_RULES = {
    "internal-file", "internal-path", "internal-key", "internal-value",
    "suppression-without-reason",
}


class InputProblem(Exception):
    pass


def mask(value: str) -> str:
    if len(value) <= 2:
        return "*" * len(value)
    if len(value) <= 5:
        return f"{value[0]}***{value[-1]}"
    return f"{value[:2]}***{value[-2:]}"


def normalize_pattern(pattern: str) -> str:
    normalized = pattern.replace("\\", "/")
    while normalized.startswith("./"):
        normalized = normalized[2:]
    return normalized


def glob_to_regex(pattern: str) -> re.Pattern[str]:
    source = normalize_pattern(pattern)
    out = "^"
    index = 0
    while index < len(source):
        char = source[index]
        if char == "*":
            if index + 1 < len(source) and source[index + 1] == "*":
                if index + 2 < len(source) and source[index + 2] == "/":
                    out += "(?:.*/)?"
                    index += 2
                else:
                    out += ".*"
                    index += 1
            else:
                out += "[^/]*"
        elif char == "?":
            out += "[^/]"
        else:
            out += re.escape(char)
        index += 1
    return re.compile(out + "$")


def path_matches(path: str, pattern: str) -> bool:
    normalized = normalize_pattern(path)
    regex = glob_to_regex(pattern)
    parts = normalized.split("/")
    return any(regex.match("/".join(parts[index:])) for index in range(len(parts)))


def literal_prefix(pattern: str) -> str | None:
    cut = len(pattern)
    for marker in ("*", "?", "["):
        position = pattern.find(marker)
        if position != -1:
            cut = min(cut, position)
    prefix = pattern[:cut].rstrip("/")
    return prefix if len(prefix) >= 3 else None


def load_manifest(path: Path) -> dict:
    if not path.is_file():
        raise InputProblem(f"manifest not found: {path}")
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
    try:
        if path.suffix.lower() == ".json":
            data = json.loads(text)
        else:
            try:
                import yaml
            except ImportError as exc:
                raise InputProblem("PyYAML is required for YAML manifests: pip install pyyaml") from exc
            data = yaml.safe_load(text)
    except InputProblem:
        raise
    except Exception as exc:
        raise InputProblem(f"{path} is not valid YAML/JSON: {exc}") from exc
    if not isinstance(data, dict):
        raise InputProblem("manifest must be a mapping")
    allowed = {"version", "paths", "keys", "values", "patterns", "allow", "min_value_length"}
    extra = sorted(set(data) - allowed)
    if extra:
        raise InputProblem(f"unknown manifest keys: {', '.join(extra)}")
    if data.get("version") != 1:
        raise InputProblem("version must be 1")

    def strings(key: str, minimum: int = 1) -> list[str]:
        raw = data.get(key, [])
        if raw is None:
            return []
        if not isinstance(raw, list) or not all(isinstance(item, str) and item.strip() for item in raw):
            raise InputProblem(f"{key} must be a list of non-empty strings")
        return [item.strip() for item in raw]

    paths = [normalize_pattern(pattern) for pattern in strings("paths")]
    keys = strings("keys")
    values = strings("values")
    min_value = data.get("min_value_length", 4)
    if not isinstance(min_value, int) or min_value < 2:
        raise InputProblem("min_value_length must be an integer >= 2")
    short = [value for value in values if len(value) < min_value]
    if short:
        raise InputProblem(f"values shorter than min_value_length ({min_value}): {', '.join(short)}")

    raw_patterns = data.get("patterns", [])
    if raw_patterns is None:
        raw_patterns = []
    if not isinstance(raw_patterns, list):
        raise InputProblem("patterns must be a list")
    patterns = []
    seen_rules: set[str] = set()
    for index, entry in enumerate(raw_patterns):
        if not isinstance(entry, dict):
            raise InputProblem(f"patterns[{index}] must be a mapping")
        extra = sorted(set(entry) - {"rule", "regex", "description"})
        if extra:
            raise InputProblem(f"patterns[{index}] has unknown keys: {', '.join(extra)}")
        rule = entry.get("rule")
        regex_text = entry.get("regex")
        description = entry.get("description", "")
        if not isinstance(rule, str) or not RULE_RE.match(rule) or rule in RESERVED_RULES:
            raise InputProblem(f"patterns[{index}].rule must be a unique kebab-case rule not reserved by the tool")
        if rule in seen_rules:
            raise InputProblem(f"duplicate pattern rule: {rule}")
        if not isinstance(regex_text, str) or not regex_text:
            raise InputProblem(f"patterns[{index}].regex must be a non-empty string")
        try:
            compiled = re.compile(regex_text)
        except re.error as exc:
            raise InputProblem(f"patterns[{index}] regex is invalid: {exc}") from exc
        if not isinstance(description, str):
            raise InputProblem(f"patterns[{index}].description must be a string")
        seen_rules.add(rule)
        patterns.append({"rule": rule, "regex": compiled, "description": description.strip()})

    raw_allow = data.get("allow", [])
    if raw_allow is None:
        raw_allow = []
    if not isinstance(raw_allow, list):
        raise InputProblem("allow must be a list")
    allow = []
    for index, entry in enumerate(raw_allow):
        if not isinstance(entry, dict):
            raise InputProblem(f"allow[{index}] must be a mapping")
        extra = sorted(set(entry) - {"path", "reason"})
        if extra:
            raise InputProblem(f"allow[{index}] has unknown keys: {', '.join(extra)}")
        allow_path = entry.get("path")
        reason = entry.get("reason")
        if not isinstance(allow_path, str) or not allow_path.strip():
            raise InputProblem(f"allow[{index}].path must be a non-empty string")
        if not isinstance(reason, str) or not reason.strip():
            raise InputProblem(f"allow[{index}].reason is required")
        allow.append({"path": allow_path.strip(), "reason": reason.strip()})

    if not any((paths, keys, values, patterns)):
        raise InputProblem("manifest defines no rules: add at least one of paths, keys, values or patterns")

    return {
        "paths": paths,
        "path_prefixes": sorted({prefix for pattern in paths if (prefix := literal_prefix(pattern))}),
        "keys": keys,
        "values": sorted(values, key=lambda value: (-len(value), value)),
        "patterns": patterns,
        "allow": allow,
    }


def allowed_path(display: str, manifest: dict) -> bool:
    return any(path_matches(display, entry["path"]) for entry in manifest["allow"])


def excluded(display: str, excludes: list[str]) -> bool:
    return any(path_matches(display, pattern) for pattern in excludes)


def walk_json_keys(value: object, path: str, display: str, keys: set[str], out: list[dict]) -> None:
    if isinstance(value, dict):
        for key, child in value.items():
            child_path = f"{path}.{key}" if re.match(r"^[A-Za-z_$][A-Za-z0-9_$]*$", str(key)) else f"{path}[{json.dumps(str(key))}]"
            if key in keys:
                out.append({
                    "rule": "internal-key",
                    "severity": "FAIL",
                    "locator": f"{display}:{child_path}",
                    "message": "internal object key",
                })
            walk_json_keys(child, child_path, display, keys, out)
    elif isinstance(value, list):
        for index, child in enumerate(value):
            walk_json_keys(child, f"{path}[{index}]", display, keys, out)


def key_regexes(keys: list[str]) -> list[re.Pattern[str]]:
    result = []
    for key in keys:
        escaped = re.escape(key)
        result.append(re.compile(
            rf"(?:(?<![A-Za-z0-9_$]){escaped}\s*[:=]|[\"']{escaped}[\"']\s*[:=])"
        ))
    return result


def scan_text(text: str, display: str, manifest: dict) -> list[dict]:
    if allowed_path(display, manifest):
        return []
    found: dict[tuple[str, str], dict] = {}
    keys = set(manifest["keys"])
    key_patterns = key_regexes(manifest["keys"])

    def add(rule: str, locator: str, message: str) -> None:
        found.setdefault((rule, locator), {
            "rule": rule, "severity": "FAIL", "locator": locator, "message": message,
        })

    if any(path_matches(display, pattern) for pattern in manifest["paths"]):
        add("internal-file", display, "file path matches an internal path rule")

    stripped = text.lstrip()
    json_document = True
    parsed_whole = None
    if display.lower().endswith(".json") or (stripped.startswith(("{", "[")) and not display.lower().endswith((".js", ".ts", ".py", ".log"))):
        try:
            parsed_whole = json.loads(text)
        except json.JSONDecodeError:
            parsed_whole = None
    if parsed_whole is not None:
        key_findings: list[dict] = []
        walk_json_keys(parsed_whole, "$", display, keys, key_findings)
        for finding in key_findings:
            add(finding["rule"], finding["locator"], finding["message"])
    else:
        json_document = False

    jsonl = display.lower().endswith(".jsonl")
    for lineno, line in enumerate(text.splitlines() or [""], 1):
        marker = IGNORE_MARK in line
        if marker:
            if REASON_RE.search(line):
                continue
            add("suppression-without-reason", f"{display}:{lineno}", "suppression needs reason=<why this is safe>")
        line_json = False
        if jsonl:
            try:
                parsed_line = json.loads(line)
            except json.JSONDecodeError:
                parsed_line = None
            if parsed_line is not None:
                line_json = True
                key_findings = []
                walk_json_keys(parsed_line, "$", display, keys, key_findings)
                for finding in key_findings:
                    locator = finding["locator"].replace(f"{display}:$", f"{display}:{lineno}:$", 1)
                    add(finding["rule"], locator, finding["message"])
        if not json_document and not line_json:
            for pattern in key_patterns:
                match = pattern.search(line)
                if match is not None:
                    add("internal-key", f"{display}:{lineno}:{match.start() + 1}", "internal object key")
        for value in manifest["values"]:
            start = line.find(value)
            if start != -1:
                add("internal-value", f"{display}:{lineno}:{start + 1}", f"internal value (masked: {mask(value)})")
        for prefix in manifest["path_prefixes"]:
            start = line.find(prefix)
            if start != -1:
                add("internal-path", f"{display}:{lineno}:{start + 1}", "internal path reference")
        for pattern in manifest["patterns"]:
            for match in pattern["regex"].finditer(line):
                if match.group(0) == "":
                    continue
                detail = pattern["description"] or "matches internal pattern"
                add(pattern["rule"], f"{display}:{lineno}:{match.start() + 1}", f"{detail} (masked: {mask(match.group(0))})")

    return [found[key] for key in sorted(found)]


def display_path(path: Path) -> str:
    try:
        return path.resolve().relative_to(Path.cwd().resolve()).as_posix()
    except ValueError:
        return path.as_posix()


def scan_paths(paths: list[str], manifest: dict, excludes: list[str]) -> tuple[list[dict], int, int]:
    findings: list[dict] = []
    files_scanned = 0
    skipped = 0
    for raw in paths:
        if raw == "-":
            text = sys.stdin.read()
            findings.extend(scan_text(text, "<stdin>", manifest))
            files_scanned += 1
            continue
        path = Path(raw)
        if not path.exists():
            raise InputProblem(f"path does not exist: {raw}")
        files: list[Path] = []
        if path.is_file():
            files = [path]
        elif path.is_dir():
            for root, dirs, names in os.walk(path):
                dirs[:] = sorted(name for name in dirs if name not in SKIP_DIRS)
                for name in sorted(names):
                    candidate = Path(root) / name
                    if candidate.is_file() and not candidate.is_symlink():
                        files.append(candidate)
        else:
            skipped += 1
            continue
        for file_path in files:
            shown = display_path(file_path)
            if excluded(shown, excludes):
                skipped += 1
                continue
            try:
                data = file_path.read_bytes()
            except OSError:
                skipped += 1
                continue
            if len(data) > MAX_BYTES or b"\x00" in data[:2048]:
                skipped += 1
                continue
            text = data.decode("utf-8", errors="replace")
            findings.extend(scan_text(text, shown, manifest))
            files_scanned += 1
    unique: dict[tuple[str, str], dict] = {}
    for finding in findings:
        unique.setdefault((finding["rule"], finding["locator"]), finding)
    return [unique[key] for key in sorted(unique)], files_scanned, skipped


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["scan"])
    parser.add_argument("paths", nargs="+", help="Files or directories to scan; - reads stdin")
    parser.add_argument("--manifest", required=True, help="Internal leak manifest (YAML or JSON)")
    parser.add_argument("--max-findings", type=int, default=0, help="Fail when findings exceed this number")
    parser.add_argument("--exclude", action="append", default=[], help="Glob to exclude from the scan; repeatable")
    parser.add_argument("--json", action="store_true", help="Print a JSON report")
    args = parser.parse_args(argv)
    if args.max_findings < 0:
        print("INVALID --max-findings must be >= 0", file=sys.stderr)
        return 2
    try:
        manifest = load_manifest(Path(args.manifest))
    except InputProblem as exc:
        print(f"INVALID {exc}", file=sys.stderr)
        return 2
    try:
        findings, files_scanned, skipped = scan_paths(args.paths, manifest, args.exclude)
    except InputProblem as exc:
        print(f"INVALID {exc}", file=sys.stderr)
        return 2
    ok = len(findings) <= args.max_findings
    if args.json:
        print(json.dumps({
            "schema_version": 1,
            "tool": TOOL,
            "ok": ok,
            "status": "PASS" if ok else "FAIL",
            "files": files_scanned,
            "skipped": skipped,
            "max_findings": args.max_findings,
            "findings": findings,
        }, indent=2, sort_keys=True))
    else:
        print(f"{'PASS' if ok else 'FAIL'}: {len(findings)} internal leak finding{'' if len(findings) == 1 else 's'} in {files_scanned} file{'' if files_scanned == 1 else 's'}")
        for finding in findings:
            print(f"[FAIL] {finding['rule']}: {finding['locator']}: {finding['message']}")
        if skipped:
            print(f"Skipped {skipped} excluded, binary or oversized path{'' if skipped == 1 else 's'}.")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
