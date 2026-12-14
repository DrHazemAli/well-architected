#!/usr/bin/env python3
"""Validate a personal-data inventory, or scan text files for personal data, printing masked values only.

Usage:
    python3 scripts/pii_scan.py inventory INVENTORY.yaml [--max-retention-days N] [--json]
    python3 scripts/pii_scan.py scan PATH [--types email,phone,ipv4,card,iban] [--max-findings N]
                                     [--exclude GLOB ...] [--include-reserved] [--json]

Mode `inventory` reads a YAML (or JSON) data inventory:

    name: customer-platform
    datasets:
      - name: customers
        owner: crm-team                 # default owner for its fields
        erasure: delete                 # how an erasure request is honoured: delete | anonymise | legal-hold
        fields:
          - name: email
            classification: personal    # public | internal | confidential | personal | special-category
            purpose: account login and receipts
            legal_basis: contract       # consent | contract | legal_obligation | vital_interests |
                                        # public_task | legitimate_interests (GDPR Article 6(1) a-f)
            retention_days: 1095
          - name: health_notes
            classification: special-category
            purpose: ...
            legal_basis: consent
            article9_condition: explicit consent   # special categories also need an Article 9(2) condition
            retention_days: 365

  Rules (FAIL makes the exit code 1; WARN does not); "personal" means personal or special-category:
  FAIL unclassified          a field without a classification.
  FAIL missing-purpose       personal field without a purpose (purpose limitation, Art. 5(1)(b)).
  FAIL missing-retention     personal field without retention_days (storage limitation, Art. 5(1)(e)).
  FAIL missing-legal-basis   personal field without a legal_basis (Art. 6(1)).
  FAIL missing-owner         personal field with no owner on the field or its dataset (accountability, Art. 5(2)).
  FAIL missing-article9      special-category field without article9_condition (Art. 9(2)).
  FAIL retention-exceeds     retention_days above --max-retention-days (a policy gate you choose).
  WARN no-erasure-path       dataset holding personal fields with no `erasure` method.
  An unknown classification or legal_basis value, or a non-positive retention, is invalid input.

Mode `scan` reads text files under PATH (skipping .git, node_modules, vendor, dist, build, target,
.venv, venv, __pycache__, binary files and files over 5 MB) and reports values that look like
personal data. Detectors:
  email  local@domain.tld. Reserved example domains (example.com/.net/.org and the .example, .test,
         .invalid, .localhost TLDs, RFC 2606) are skipped unless --include-reserved.
  phone  "+" followed by 8-15 digits with optional spaces, dots, dashes or parentheses (E.164 allows
         at most 15 digits), or North American (NNN) NNN-NNNN / NNN-NNN-NNNN with separators.
  ipv4   dotted quads with octets 0-255; loopback 127/8, 0.0.0.0, 255.255.255.255 and the
         documentation ranges 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24 (RFC 5737) are skipped
         unless --include-reserved.
  card   13-19 digits (spaces or dashes allowed) starting with 2-6 that pass the Luhn checksum and
         are not one repeated digit; a run that continues an earlier digit group (as inside an
         IBAN) is not a candidate.
  iban   two letters, two check digits, 11-30 alphanumerics (spaces allowed), 15-34 characters in
         all, passing the ISO 13616 mod-97 check (move the first four characters to the end,
         letters A-Z -> 10-35, the number mod 97 must equal 1).
  A line containing the marker `pii-scan: ignore` is skipped (document why next to it).
  Values are never printed in full: email j***@***.com, phone ***42, ipv4 81.x.x.x,
  card ****1111, iban DE****************3000.
  FAIL when the number of findings exceeds --max-findings (default 0).

Heuristic limits: regexes find formats, not meaning. Names, postal addresses, dates of birth,
national ids, free-text notes and identifiers in non-text files are not detected; version strings
can look like IPv4 addresses and long numeric ids can pass Luhn. A clean scan is not proof of absence.

Exit codes: 0 pass, 1 a rule or the findings gate failed, 2 invalid input.
Deterministic: standard library plus PyYAML for YAML input; sorted traversal; no clock or network.
This tool supports privacy engineering; it is not legal advice.
"""
from __future__ import annotations

import argparse
import fnmatch
import json
import os
import re
import sys
from pathlib import Path

TOOL = "pii-scan"
CLASSES = ("public", "internal", "confidential", "personal", "special-category")
PERSONAL = {"personal", "special-category"}
BASES = ("consent", "contract", "legal_obligation", "vital_interests", "public_task", "legitimate_interests")
ERASURE = ("delete", "anonymise", "legal-hold")
SKIP_DIRS = {".git", "node_modules", "vendor", "dist", "build", "target", ".venv", "venv", "__pycache__"}
MAX_BYTES = 5 * 1024 * 1024
TYPES = ("email", "phone", "ipv4", "card", "iban")
IGNORE_MARK = "pii-scan: ignore"

EMAIL = re.compile(r"(?<![\w.+-])([A-Za-z0-9._%+-]+)@((?:[A-Za-z0-9-]+\.)+([A-Za-z]{2,24}))(?![\w-])")
PHONE_INTL = re.compile(r"(?<![\w+])\+\d[\d ().-]{6,22}\d(?!\d)")
PHONE_NANP = re.compile(r"(?<![\w(])(?:\(\d{3}\)\s?|\d{3}[-.])\d{3}[-.]\d{4}(?![\w])")
IPV4 = re.compile(r"(?<![\w.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?!\w|\.\d)")
CARD = re.compile(r"(?<![\w-])(?<!\d )\d(?:[ -]?\d){12,18}(?![\w-])")
IBAN = re.compile(r"(?<![A-Za-z0-9])([A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30})(?![A-Za-z0-9])")
RESERVED_DOMAINS = {"example.com", "example.net", "example.org"}
RESERVED_TLDS = {"example", "test", "invalid", "localhost"}


class InputProblem(Exception):
    pass


# ---------------------------------------------------------------- inventory

def load(path: Path):
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
    if path.suffix.lower() == ".json":
        try:
            return json.loads(text)
        except json.JSONDecodeError as exc:
            raise InputProblem(f"{path} is not valid JSON: {exc}") from exc
    try:
        import yaml  # PyYAML, only needed for YAML input
    except ImportError as exc:
        raise InputProblem("PyYAML is required for YAML input: pip install pyyaml") from exc
    try:
        return yaml.safe_load(text)
    except yaml.YAMLError as exc:
        raise InputProblem(f"{path} is not valid YAML: {exc}") from exc


def text_value(value) -> str | None:
    if value is None:
        return None
    if not isinstance(value, (str, int, float)) or isinstance(value, bool):
        return None
    value = str(value).strip()
    return value or None


def inventory(path: Path, max_retention: int | None) -> dict:
    data = load(path)
    if not isinstance(data, dict) or not isinstance(data.get("datasets"), list) or not data["datasets"]:
        raise InputProblem("the inventory must be a mapping with a non-empty 'datasets' list")
    findings: list[dict] = []
    summary: list[dict] = []

    def add(severity: str, rule: str, where: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "where": where, "message": message})

    for d_index, ds in enumerate(data["datasets"], 1):
        if not isinstance(ds, dict) or not text_value(ds.get("name")):
            raise InputProblem(f"datasets[{d_index}] must be a mapping with a name")
        ds_name = text_value(ds["name"])
        fields = ds.get("fields")
        if not isinstance(fields, list) or not fields:
            raise InputProblem(f"dataset {ds_name} must list its fields")
        erasure = text_value(ds.get("erasure"))
        if erasure is not None and erasure not in ERASURE:
            raise InputProblem(f"dataset {ds_name}: erasure must be one of {', '.join(ERASURE)}")
        personal_count, retentions = 0, []
        for f_index, field in enumerate(fields, 1):
            if not isinstance(field, dict) or not text_value(field.get("name")):
                raise InputProblem(f"dataset {ds_name} fields[{f_index}] must be a mapping with a name")
            where = f"{ds_name}.{text_value(field['name'])}"
            cls = text_value(field.get("classification"))
            if cls is None:
                add("FAIL", "unclassified", where, "no classification; every field needs one")
                continue
            if cls not in CLASSES:
                raise InputProblem(f"{where}: classification '{cls}' is not one of {', '.join(CLASSES)}")
            basis = text_value(field.get("legal_basis"))
            if basis is not None and basis not in BASES:
                raise InputProblem(f"{where}: legal_basis '{basis}' is not one of {', '.join(BASES)}")
            retention = field.get("retention_days")
            if retention is not None and (isinstance(retention, bool) or not isinstance(retention, int) or retention < 1):
                raise InputProblem(f"{where}: retention_days must be a positive integer")
            if cls not in PERSONAL:
                continue
            personal_count += 1
            if not text_value(field.get("purpose")):
                add("FAIL", "missing-purpose", where, "personal data without a stated purpose")
            if retention is None:
                add("FAIL", "missing-retention", where, "personal data without retention_days")
            else:
                retentions.append(retention)
                if max_retention is not None and retention > max_retention:
                    add("FAIL", "retention-exceeds", where, f"retention {retention} days exceeds the {max_retention}-day policy")
            if basis is None:
                add("FAIL", "missing-legal-basis", where, "personal data without a legal_basis")
            if not (text_value(field.get("owner")) or text_value(ds.get("owner"))):
                add("FAIL", "missing-owner", where, "no owner on the field or its dataset")
            if cls == "special-category" and not text_value(field.get("article9_condition")):
                add("FAIL", "missing-article9", where, "special-category data without an article9_condition")
        if personal_count and erasure is None:
            add("WARN", "no-erasure-path", ds_name,
                "holds personal data but declares no erasure method (delete, anonymise or legal-hold)")
        summary.append({"dataset": ds_name, "fields": len(fields), "personal_fields": personal_count,
                        "max_retention_days": max(retentions) if retentions else None, "erasure": erasure})

    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (order[f["severity"]], f["rule"], f["where"]))
    return {"schema_version": 1, "tool": TOOL, "mode": "inventory",
            "ok": not any(f["severity"] == "FAIL" for f in findings),
            "inventory": text_value(data.get("name")) or path.name, "max_retention_days": max_retention,
            "datasets": summary, "findings": findings}


def render_inventory(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    verdict = "PASS" if report["ok"] else "FAIL"
    personal = sum(d["personal_fields"] for d in report["datasets"])
    lines = [f"{verdict}: inventory {report['inventory']}: {len(report['datasets'])} datasets, "
             f"{personal} personal fields, {fails} fail, {warns} warn",
             "dataset                fields  personal  max-retention  erasure"]
    for d in report["datasets"]:
        ret = f"{d['max_retention_days']}d" if d["max_retention_days"] is not None else "-"
        lines.append(f"{d['dataset']:<22} {d['fields']:>6}  {d['personal_fields']:>8}  {ret:>13}  {d['erasure'] or '-'}")
    lines += [f"[{f['severity']}] {f['rule']}: {f['where']}: {f['message']}" for f in report["findings"]]
    return "\n".join(lines)


# ---------------------------------------------------------------- scan

def luhn(digits: str) -> bool:
    total = 0
    for index, ch in enumerate(reversed(digits)):
        n = int(ch)
        if index % 2 == 1:
            n *= 2
            if n > 9:
                n -= 9
        total += n
    return total % 10 == 0


def iban_valid(value: str) -> bool:
    if not 15 <= len(value) <= 34:
        return False
    moved = value[4:] + value[:4]
    number = "".join(str(int(ch, 36)) for ch in moved)
    return int(number) % 97 == 1


def mask(kind: str, value: str) -> str:
    if kind == "email":
        local, domain = value.split("@", 1)
        return f"{local[0]}***@***.{domain.rsplit('.', 1)[1]}"
    digits = re.sub(r"\D", "", value)
    if kind == "phone":
        return "***" + digits[-2:]
    if kind == "ipv4":
        return value.split(".", 1)[0] + ".x.x.x"
    if kind == "card":
        return "****" + digits[-4:]
    compact = value.replace(" ", "")
    return compact[:2] + "*" * (len(compact) - 6) + compact[-4:]


def reserved_ip(octets: list[int]) -> bool:
    if octets[0] == 127 or octets == [0, 0, 0, 0] or octets == [255, 255, 255, 255]:
        return True
    return octets[:3] in ([192, 0, 2], [198, 51, 100], [203, 0, 113])


def scan_line(line: str, types: set[str], include_reserved: bool):
    hits = []
    if "email" in types:
        for m in EMAIL.finditer(line):
            domain, tld = m.group(2).lower(), m.group(3).lower()
            if not include_reserved and (domain in RESERVED_DOMAINS or tld in RESERVED_TLDS
                                         or any(domain.endswith("." + d) for d in RESERVED_DOMAINS)):
                continue
            hits.append(("email", m.start(), m.group(0)))
    if "iban" in types:
        for m in IBAN.finditer(line):
            compact = m.group(1).replace(" ", "")
            if iban_valid(compact):
                hits.append(("iban", m.start(), m.group(1)))
    if "card" in types:
        for m in CARD.finditer(line):
            digits = re.sub(r"\D", "", m.group(0))
            if 13 <= len(digits) <= 19 and digits[0] in "23456" and len(set(digits)) > 1 and luhn(digits):
                hits.append(("card", m.start(), m.group(0)))
    if "phone" in types:
        for regex in (PHONE_INTL, PHONE_NANP):
            for m in regex.finditer(line):
                digits = re.sub(r"\D", "", m.group(0))
                if regex is PHONE_INTL and not 8 <= len(digits) <= 15:
                    continue
                hits.append(("phone", m.start(), m.group(0)))
    if "ipv4" in types:
        for m in IPV4.finditer(line):
            octets = [int(g) for g in m.groups()]
            if any(o > 255 for o in octets) or any(len(g) > 1 and g.startswith("0") for g in m.groups()):
                continue
            if not include_reserved and reserved_ip(octets):
                continue
            hits.append(("ipv4", m.start(), m.group(0)))
    # One finding per character span: a card or IBAN digit run is not also a phone number.
    hits.sort(key=lambda h: (h[1], -len(h[2])))
    kept, end = [], -1
    for kind, start, value in hits:
        if start < end:
            continue
        kept.append((kind, start, value))
        end = start + len(value)
    return kept


def files_under(root: Path, excludes: list[str]):
    if root.is_file():
        yield root, root.name
        return
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        for name in sorted(filenames):
            path = Path(dirpath) / name
            rel = path.relative_to(root).as_posix()
            if any(fnmatch.fnmatch(rel, g) for g in excludes):
                continue
            yield path, rel


def scan(root: Path, types: set[str], max_findings: int, excludes: list[str], include_reserved: bool) -> dict:
    if not root.exists():
        raise InputProblem(f"{root} does not exist")
    findings, skipped, scanned = [], [], 0
    for path, rel in files_under(root, excludes):
        try:
            if path.stat().st_size > MAX_BYTES:
                skipped.append(f"{rel} (over 5 MB)")
                continue
            raw = path.read_bytes()
        except OSError:
            skipped.append(f"{rel} (unreadable)")
            continue
        if b"\x00" in raw[:8192]:
            continue
        scanned += 1
        text = raw.decode("utf-8", errors="replace")
        for number, line in enumerate(text.splitlines(), 1):
            if IGNORE_MARK in line:
                continue
            for kind, start, value in scan_line(line, types, include_reserved):
                findings.append({"type": kind, "where": f"{rel}:{number}:{start + 1}", "masked": mask(kind, value)})
    counts = {t: sum(1 for f in findings if f["type"] == t) for t in sorted(types)}
    return {"schema_version": 1, "tool": TOOL, "mode": "scan", "ok": len(findings) <= max_findings,
            "root": root.name, "files_scanned": scanned, "max_findings": max_findings,
            "counts": counts, "findings": findings, "skipped": skipped}


def render_scan(report: dict) -> str:
    verdict = "PASS" if report["ok"] else "FAIL"
    total = len(report["findings"])
    counts = ", ".join(f"{k} {v}" for k, v in report["counts"].items())
    lines = [f"{verdict}: {total} possible personal-data values in {report['files_scanned']} files "
             f"(limit {report['max_findings']})", f"by type: {counts}"]
    lines += [f"[{f['type']}] {f['where']}: {f['masked']}" for f in report["findings"]]
    lines += [f"skipped: {s}" for s in report["skipped"]]
    return "\n".join(lines)


# ---------------------------------------------------------------- main

def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    sub = parser.add_subparsers(dest="mode", required=True)
    inv = sub.add_parser("inventory", help="validate a data inventory")
    inv.add_argument("file", type=Path)
    inv.add_argument("--max-retention-days", type=int, help="fail personal fields kept longer than this")
    inv.add_argument("--json", action="store_true", dest="json_sub", help="print a JSON report")
    sc = sub.add_parser("scan", help="scan text files for personal-data values")
    sc.add_argument("path", type=Path)
    sc.add_argument("--types", default=",".join(TYPES), help=f"comma-separated subset of {','.join(TYPES)}")
    sc.add_argument("--max-findings", type=int, default=0, help="largest acceptable number of findings (default 0)")
    sc.add_argument("--exclude", action="append", default=[], metavar="GLOB", help="skip relative paths matching GLOB")
    sc.add_argument("--include-reserved", action="store_true", help="also report reserved example domains and IPs")
    sc.add_argument("--json", action="store_true", dest="json_sub", help="print a JSON report")
    args = parser.parse_args(argv)
    as_json = args.json or args.json_sub
    try:
        if args.mode == "inventory":
            if args.max_retention_days is not None and args.max_retention_days < 1:
                raise InputProblem("--max-retention-days must be at least 1")
            report = inventory(args.file, args.max_retention_days)
            text = render_inventory(report)
        else:
            types = {t.strip() for t in args.types.split(",") if t.strip()}
            unknown = types - set(TYPES)
            if unknown or not types:
                raise InputProblem(f"--types must be a subset of {','.join(TYPES)}")
            if args.max_findings < 0:
                raise InputProblem("--max-findings must be >= 0")
            report = scan(args.path, types, args.max_findings, args.exclude, args.include_reserved)
            text = render_scan(report)
    except InputProblem as exc:
        if as_json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2, sort_keys=True) if as_json else text)
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
