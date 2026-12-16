#!/usr/bin/env python3
"""Build the skill indexes and marketplace manifest from the skills on disk.

Usage:
    python3 tools/repo/build_catalog.py           # write generated files
    python3 tools/repo/build_catalog.py --check   # exit 1 if a file is out of date

Inputs:
  * tools/repo/catalog-config.yaml   marketplace name, owner, description, version
  * skills/categories.yaml           category ids, titles and descriptions (order = output order)
  * skills/**/SKILL.md               name and description of every skill
  * skills/**/checks.json            deterministic checks a skill ships (see tools/repo/run_checks.py)
  * skills/routing.yaml              extra routing phrases per skill, merged into the index tags

Output: one plugin per category (install only what you need), one "guardrails" plugin for the
shared hooks in hooks/guardrails.json, one opt-in "internal-leaks" plugin for the optional
hook in hooks/internal-leaks.json, and one opt-in "plan-guard" plugin for hooks/plan-guard.json.
Hook files are inlined into their entries. Deterministic: the same tree always gives the same bytes.
Requires PyYAML.
"""
from __future__ import annotations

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
MARKETPLACE = ROOT / ".claude-plugin" / "marketplace.json"
CATALOG = ROOT / "CATALOG.md"
INDEX = SKILLS / "index.json"


def frontmatter(path: Path) -> dict:
    m = re.match(r"^---\n(.*?)\n---", path.read_text(encoding="utf-8"), re.S)
    return yaml.safe_load(m.group(1)) if m else {}


def one_line(text: str, limit: int = 160) -> str:
    text = " ".join(str(text).split())
    if len(text) <= limit:
        return text
    cut = text[:limit].rsplit(" ", 1)[0]
    return cut.rstrip(",;:.") + "…"


def load_categories() -> list[dict]:
    cats = yaml.safe_load((SKILLS / "categories.yaml").read_text(encoding="utf-8"))["categories"]
    for cat in cats:
        cat.setdefault("path", cat["id"])
    return cats


def load_routing() -> dict[str, list[str]]:
    """Extra routing phrases per skill name. Lets the index route frozen original skills well
    without editing their SKILL.md (see CONTRIBUTING.md)."""
    path = SKILLS / "routing.yaml"
    if not path.exists():
        return {}
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    skills = data.get("skills") or {}
    return {str(name): [str(t) for t in tags] for name, tags in skills.items()}


def load_checks(skill_dir: Path) -> list[dict]:
    """The checks a skill ships, as recorded in its checks.json (validated by validate_skills.py)."""
    path = skill_dir / "checks.json"
    if not path.exists():
        return []
    data = json.loads(path.read_text(encoding="utf-8"))
    return [
        {
            "id": check["id"],
            "script": (skill_dir / check["script"]).relative_to(ROOT).as_posix(),
            "summary": check["summary"],
            "usage": check["usage"],
        }
        for check in data.get("checks", [])
    ]


def collect() -> tuple[dict, list[dict]]:
    config = yaml.safe_load((ROOT / "tools" / "repo" / "catalog-config.yaml").read_text(encoding="utf-8"))
    cats = load_categories()
    routing = load_routing()
    for cat in cats:
        cat["skills"] = []
        for path in sorted((SKILLS / cat["path"]).rglob("SKILL.md")):
            fm = frontmatter(path)
            tags = (fm.get("metadata") or {}).get("tags", fm.get("tags", []))
            if isinstance(tags, str):
                tags = tags.split(",")
            name = fm.get("name", path.parent.name)
            tags = tags if isinstance(tags, list) else []
            tags = [*tags, *routing.get(name, [])]
            skill = {
                "name": name,
                "description": fm.get("description", ""),
                "tags": sorted({tag.strip() for tag in tags if isinstance(tag, str) and tag.strip()}),
                "path": "./" + path.parent.relative_to(ROOT).as_posix(),
            }
            checks = load_checks(path.parent)
            if checks:
                skill["checks"] = checks
            cat["skills"].append(skill)
    return config, cats


def inline_hooks(path: Path) -> dict:
    """Marketplace entries take hooks inline, as an event -> matcher-list object.

    Every plugin here uses the repository root as its source, so a root hooks/hooks.json would
    load into all of them. The hook files therefore live under other names and are copied into
    the entry that should run them.
    """
    return json.loads(path.read_text(encoding="utf-8"))["hooks"]


def build_marketplace(config: dict, cats: list[dict]) -> str:
    plugins = []
    for cat in cats:
        if not cat["skills"]:
            continue
        entry = {
            "name": cat["id"],
            "source": "./",
            "description": one_line(cat.get("description", cat.get("title", cat["id"])), 300),
            "version": config["version"],
            "category": cat["id"],
            "strict": False,
            "skills": [s["path"] for s in cat["skills"]],
        }
        hooks = SKILLS / cat["path"] / "hooks" / "hooks.json"
        if hooks.exists():
            entry["hooks"] = inline_hooks(hooks)
        plugins.append(entry)
    plugins.append({
        "name": "guardrails",
        "source": "./",
        "description": "Shared hooks: blocks likely secrets in edits, blocks destructive shell commands, formats edited files.",
        "version": config["version"],
        "category": "tooling",
        "strict": False,
        "skills": [],
        "hooks": inline_hooks(ROOT / "hooks" / "guardrails.json"),
    })
    plugins.append({
        "name": "internal-leaks",
        "source": "./",
        "description": "Optional hook: blocks edits containing internal material from the project manifest; inert without a manifest.",
        "version": config["version"],
        "category": "tooling",
        "strict": False,
        "skills": [],
        "hooks": inline_hooks(ROOT / "hooks" / "internal-leaks.json"),
    })
    plugins.append({
        "name": "plan-guard",
        "source": "./",
        "description": "Optional hook: prevents and judges plan drift for checked-plan contracts; inert without an active plan.",
        "version": config["version"],
        "category": "tooling",
        "strict": False,
        "skills": [],
        "hooks": inline_hooks(ROOT / "hooks" / "plan-guard.json"),
    })
    data = {
        "$schema": "https://anthropic.com/claude-code/marketplace.schema.json",
        "name": config["marketplace_name"],
        "owner": config["owner"],
        "metadata": {"description": one_line(config["description"], 400), "version": config["version"]},
        "plugins": plugins,
    }
    return json.dumps(data, indent=2, ensure_ascii=False) + "\n"


def build_catalog(config: dict, cats: list[dict]) -> str:
    total = sum(len(c["skills"]) for c in cats)
    out = [
        "# Skill catalog",
        "",
        "<!-- Generated by tools/repo/build_catalog.py. Do not edit by hand. -->",
        "",
        f"{total} skills in {sum(1 for c in cats if c['skills'])} categories. "
        "See the README for setup in your coding agent.",
        "",
        f"{sum(1 for c in cats for s in c['skills'] if s.get('checks'))} skills ship deterministic checks "
        f"({sum(len(s.get('checks', [])) for c in cats for s in c['skills'])} in all). Run one with "
        "`wa check run <skill> <check> -- <args>` or `python3 <skill>/<script> --help`.",
        "",
    ]
    for cat in cats:
        if not cat["skills"]:
            continue
        out += [f"## {cat.get('title', cat['id'])} (`{cat['id']}`, {len(cat['skills'])})", "",
                one_line(cat.get("description", ""), 400), "", "| Skill | What it covers | Checks |", "|---|---|---|"]
        for s in cat["skills"]:
            desc = one_line(s["description"]).replace("|", "\\|")
            checks = ", ".join(f"`{c['id']}`" for c in s.get("checks", [])) or "–"
            out.append(f"| [`{s['name']}`]({s['path'][2:]}/SKILL.md) | {desc} | {checks} |")
        out.append("")
    return "\n".join(out)


def build_index(cats: list[dict]) -> str:
    return json.dumps({
        "schema_version": 1,
        "skills": [
            {**skill, "category": cat["id"], "path": f"{skill['path'][2:]}/SKILL.md"}
            for cat in cats for skill in cat["skills"]
        ],
    }, indent=2, ensure_ascii=False) + "\n"


def main() -> int:
    check = "--check" in sys.argv
    config, cats = collect()
    targets = {MARKETPLACE: build_marketplace(config, cats), CATALOG: build_catalog(config, cats), INDEX: build_index(cats)}
    stale = []
    for path, content in targets.items():
        current = path.read_text(encoding="utf-8") if path.exists() else None
        if current != content:
            stale.append(path.relative_to(ROOT).as_posix())
            if not check:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content, encoding="utf-8")
    if check and stale:
        print("Out of date (run python3 tools/repo/build_catalog.py):", ", ".join(stale))
        return 1
    print("Up to date." if not stale else "Wrote: " + ", ".join(stale))
    return 0


if __name__ == "__main__":
    sys.exit(main())
