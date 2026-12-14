#!/usr/bin/env python3
"""Scaffold a new skill from templates/skill.

Usage:
    python3 tools/repo/new_skill.py <category> <skill-name>
    python3 tools/repo/new_skill.py azure azure-container-registry

Creates the skill under the configured category path (plus references/topic.md), with the name and
category filled in, adds it to tools/repo/originals.txt, then tells you what to edit. Refuses to
overwrite an existing folder. Run tools/repo/validate_skills.py and tools/repo/build_catalog.py
when you have written it.
"""
from __future__ import annotations

import re
import shutil
import sys
from pathlib import Path

from build_catalog import SKILLS, load_categories

ROOT = Path(__file__).resolve().parents[2]


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(__doc__)
        return 2
    category, name = argv
    cats = {c["id"]: c["path"] for c in load_categories()}
    if category not in cats:
        sys.exit(f"unknown category '{category}'. Choose one of: {', '.join(cats)}")
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", name) or len(name) > 64:
        sys.exit("name must be 1-64 lowercase letters, digits and single hyphens")
    if name.startswith(("claude-", "anthropic-", "cc-plugin-")):
        sys.exit("names starting with claude-, anthropic- or cc-plugin- are reserved")
    target = SKILLS / cats[category] / name
    if target.exists():
        sys.exit(f"{target.relative_to(ROOT)} already exists")
    shutil.copytree(ROOT / "templates" / "skill", target)
    skill = target / "SKILL.md"
    text = skill.read_text(encoding="utf-8")
    text = text.replace("name: your-skill-name", f"name: {name}", 1)
    text = text.replace("  category: software-design", f"  category: {category}", 1)
    skill.write_text(text, encoding="utf-8")
    inventory = ROOT / "tools" / "repo" / "originals.txt"
    rel_skill = target.relative_to(SKILLS).as_posix()
    entries = [line.strip() for line in inventory.read_text(encoding="utf-8").splitlines() if line.strip()]
    if rel_skill not in entries:
        entries.append(rel_skill)
        inventory.write_text("\n".join(sorted(entries)) + "\n", encoding="utf-8")
    print(f"Created {target.relative_to(ROOT)}/. Next: write the description and body, "
          "then run the validator and catalog builder.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
