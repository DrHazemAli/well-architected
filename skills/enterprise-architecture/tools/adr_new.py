#!/usr/bin/env python3
"""Create the next numbered Architecture Decision Record from the repository's template.

Usage:
    python3 skills/enterprise-architecture/tools/adr_new.py "Use PostgreSQL for the order service"
    python3 skills/enterprise-architecture/tools/adr_new.py "Adopt Azure Front Door" --dir docs/decisions --date 2026-12-12

Finds the highest NNNN-*.md in the target folder (default docs/decisions), writes
NNNN+1-<slug>.md from architecture-governance/assets/adr-template.md with the number, title
and date filled in, and prints the new path. It never overwrites an existing file.
Pass --date for reproducible output; otherwise today's date is used. Standard library only.
"""
from __future__ import annotations

import argparse
import datetime as dt
import re
import sys
from pathlib import Path

TEMPLATE = Path(__file__).resolve().parents[1] / "architecture-governance" / "assets" / "adr-template.md"


def slugify(title: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    return slug[:60].rstrip("-") or "decision"


def next_number(folder: Path) -> int:
    numbers = [int(m.group(1)) for p in folder.glob("*.md") if (m := re.match(r"^(\d{4})-", p.name))]
    return max(numbers, default=0) + 1


def main(argv: list[str]) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("title")
    p.add_argument("--dir", type=Path, default=Path("docs/decisions"))
    p.add_argument("--date", default=None, help="YYYY-MM-DD, default today")
    a = p.parse_args(argv)
    date = a.date or dt.date.today().isoformat()
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
        p.error("--date must be YYYY-MM-DD")
    a.dir.mkdir(parents=True, exist_ok=True)
    number = f"{next_number(a.dir):04d}"
    target = a.dir / f"{number}-{slugify(a.title)}.md"
    if target.exists():
        p.error(f"{target} already exists")
    text = TEMPLATE.read_text(encoding="utf-8")
    text = re.sub(r"^# Copy this file.*\n(?:# .*\n)?", "", text, count=1, flags=re.M)
    text = text.replace("YYYY-MM-DD", date, 1)
    text = re.sub(r"^# NNNN\. .*$", f"# {number}. {a.title}", text, count=1, flags=re.M)
    target.write_text(text, encoding="utf-8")
    print(target)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
