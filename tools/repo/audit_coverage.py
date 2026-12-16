#!/usr/bin/env python3
"""Audit that every skill is present in every distribution surface.

Usage:
    python3 tools/repo/audit_coverage.py [--json]

Checks:
  * tools/repo/originals.txt is the exact inventory of skills/**/SKILL.md.
  * tools/repo/translation-only.txt is a subset of that inventory.
  * skills/index.json lists every skill exactly once, with a real path and matching checks.
  * .claude-plugin/marketplace.json lists every skill exactly once across its plugins.
  * CATALOG.md links every skill exactly once and its headline counts match.
  * If packages/core/dist/skills exists, the bundled tree lists every skill.

Exit 0 when every surface agrees, 1 on a coverage failure, 2 for unreadable input.
Deterministic: standard library plus PyYAML; no clock, network or randomness.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

try:
    import yaml
except ImportError:  # pragma: no cover
    sys.exit("PyYAML is required: pip install pyyaml")

ROOT = Path(__file__).resolve().parents[2]
SKILLS = ROOT / "skills"
ORIGINALS = ROOT / "tools" / "repo" / "originals.txt"
TRANSLATION = ROOT / "tools" / "repo" / "translation-only.txt"
INDEX = SKILLS / "index.json"
MARKETPLACE = ROOT / ".claude-plugin" / "marketplace.json"
CATALOG = ROOT / "CATALOG.md"
DIST = ROOT / "packages" / "core" / "dist" / "skills"
TOOL = "audit-coverage"


def rel_skill(path: Path) -> str:
    return path.parent.relative_to(SKILLS).as_posix()


def frontmatter(path: Path) -> dict:
    match = re.match(r"^---\n(.*?)\n---", path.read_text(encoding="utf-8"), re.S)
    return yaml.safe_load(match.group(1)) if match else {}


def load_lines(path: Path) -> set[str]:
    return {line.strip() for line in path.read_text(encoding="utf-8").splitlines() if line.strip()}


def check_index(disk: set[str]) -> tuple[str, list[str], dict]:
    if not INDEX.exists():
        return "missing", ["skills/index.json is missing"], {}
    data = json.loads(INDEX.read_text(encoding="utf-8"))
    if data.get("schema_version") != 1 or not isinstance(data.get("skills"), list):
        return "invalid", ["skills/index.json has an unsupported shape"], {}
    seen_paths: list[str] = []
    seen_names: list[str] = []
    findings: list[str] = []
    for entry in data["skills"]:
        if not isinstance(entry, dict):
            findings.append("skills/index.json has a non-object entry")
            continue
        path = str(entry.get("path", ""))
        if path.startswith("skills/") and path.endswith("/SKILL.md"):
            seen_paths.append(path[len("skills/"):-len("/SKILL.md")])
        else:
            findings.append(f"skills/index.json has a bad path: {path!r}")
        name = entry.get("name")
        if isinstance(name, str):
            seen_names.append(name)
        else:
            findings.append("skills/index.json has an entry without a name")
        category = entry.get("category")
        if not isinstance(category, str) or not category:
            findings.append(f"skills/index.json entry {name!r} has no category")
    if len(seen_paths) != len(set(seen_paths)):
        findings.append("skills/index.json repeats a skill path")
    if len(seen_names) != len(set(seen_names)):
        findings.append("skills/index.json repeats a skill name")
    if set(seen_paths) != disk:
        findings.append("skills/index.json does not match the skill tree")
    for path in sorted(disk):
        skill_file = SKILLS / path / "checks.json"
        entry = next((item for item in data["skills"]
                      if item.get("path") == f"skills/{path}/SKILL.md"), None)
        expected = []
        if skill_file.exists():
            expected = sorted(check["id"] for check in json.loads(skill_file.read_text())["checks"])
        actual = sorted(check.get("id", "") for check in (entry or {}).get("checks", []))
        if expected != actual:
            findings.append(f"skills/index.json checks differ from {path}/checks.json")
    return ("ok" if not findings else "fail"), findings, {
        "skills": len(seen_paths), "names": len(seen_names),
    }


def check_marketplace(disk: set[str]) -> tuple[str, list[str], dict]:
    if not MARKETPLACE.exists():
        return "missing", [".claude-plugin/marketplace.json is missing"], {}
    data = json.loads(MARKETPLACE.read_text(encoding="utf-8"))
    plugins = data.get("plugins")
    if not isinstance(plugins, list):
        return "invalid", [".claude-plugin/marketplace.json has no plugins list"], {}
    paths: list[str] = []
    findings: list[str] = []
    names: list[str] = []
    for plugin in plugins:
        if not isinstance(plugin, dict):
            findings.append("marketplace has a non-object plugin")
            continue
        name = plugin.get("name")
        if isinstance(name, str):
            names.append(name)
        else:
            findings.append("marketplace has a plugin without a name")
        skills = plugin.get("skills", [])
        if not isinstance(skills, list):
            findings.append(f"marketplace plugin {name!r} has a non-list skills field")
            continue
        for path in skills:
            if not isinstance(path, str):
                findings.append(f"marketplace plugin {name!r} has a non-string skill path")
                continue
            if path.startswith("./skills/") and not path.endswith("/SKILL.md"):
                paths.append(path[len("./skills/"):])
            else:
                findings.append(f"marketplace plugin {name!r} has a bad skill path: {path!r}")
    if len(paths) != len(set(paths)):
        findings.append("marketplace repeats a skill path")
    if len(names) != len(set(names)):
        findings.append("marketplace repeats a plugin name")
    if set(paths) != disk:
        findings.append("marketplace does not list every skill exactly once")
    return ("ok" if not findings else "fail"), findings, {
        "skills": len(paths), "plugins": len(plugins),
    }


def check_catalog(disk: set[str]) -> tuple[str, list[str], dict]:
    if not CATALOG.exists():
        return "missing", ["CATALOG.md is missing"], {}
    text = CATALOG.read_text(encoding="utf-8")
    links = re.findall(r"\]\((skills/[^)]+/SKILL\.md)\)", text)
    paths = [link[len("skills/"):-len("/SKILL.md")] for link in links]
    findings: list[str] = []
    if len(paths) != len(set(paths)):
        findings.append("CATALOG.md repeats a skill")
    if set(paths) != disk:
        findings.append("CATALOG.md does not link every skill exactly once")
    headline = re.search(r"^(\d+) skills in (\d+) categories\.", text, re.M)
    if not headline:
        findings.append("CATALOG.md has no skill/category headline")
    else:
        if int(headline.group(1)) != len(disk):
            findings.append(f"CATALOG.md says {headline.group(1)} skills, tree has {len(disk)}")
        categories = set(re.findall(r"^## .+ \(`([^`]+)`", text, re.M))
        if int(headline.group(2)) != len(categories):
            findings.append(f"CATALOG.md says {headline.group(2)} categories, found {len(categories)}")
    return ("ok" if not findings else "fail"), findings, {"skills": len(paths)}


def check_dist(disk: set[str]) -> tuple[str, list[str], dict]:
    if not DIST.exists():
        return "skipped", [], {}
    found = {path.parent.relative_to(DIST).as_posix() for path in DIST.rglob("SKILL.md")}
    findings = [] if found == disk else ["packages/core/dist/skills does not match the skill tree"]
    return ("ok" if not findings else "fail"), findings, {"skills": len(found)}


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Audit skill coverage across all surfaces.")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        disk = {rel_skill(path) for path in SKILLS.rglob("SKILL.md")}
        inventory = load_lines(ORIGINALS)
        translation = load_lines(TRANSLATION)
        findings: list[str] = []
        if inventory != disk:
            findings.append("originals.txt is not the exact skill inventory")
        if not translation <= inventory:
            findings.append("translation-only.txt contains a skill outside originals.txt")
        index_status, index_findings, index_counts = check_index(disk)
        market_status, market_findings, market_counts = check_marketplace(disk)
        catalog_status, catalog_findings, catalog_counts = check_catalog(disk)
        dist_status, dist_findings, dist_counts = check_dist(disk)
        findings.extend(index_findings)
        findings.extend(market_findings)
        findings.extend(catalog_findings)
        findings.extend(dist_findings)
        payload = {
            "schema_version": 1, "tool": TOOL, "ok": not findings, "skills": len(disk),
            "originals": len(inventory), "translation_only": len(translation),
            "index": {"status": index_status, **index_counts},
            "marketplace": {"status": market_status, **market_counts},
            "catalog": {"status": catalog_status, **catalog_counts},
            "cli_dist": {"status": dist_status, **dist_counts},
            "findings": findings,
        }
        if args.json:
            print(json.dumps(payload, indent=2, sort_keys=True))
        else:
            print(f"{'PASS' if not findings else 'FAIL'}: {len(disk)} skills in the tree; "
                  f"originals={len(inventory)}, translation-only={len(translation)}, "
                  f"index={index_status}, marketplace={market_status}, catalog={catalog_status}, "
                  f"cli_dist={dist_status}")
            for finding in findings:
                print(f"[FAIL] {finding}")
        return 0 if not findings else 1
    except (OSError, ValueError, yaml.YAMLError, KeyError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
