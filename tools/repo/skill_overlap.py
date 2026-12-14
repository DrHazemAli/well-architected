#!/usr/bin/env python3
"""Report duplicated text and retrieval overlap across the skill library.

Two skills that read the same waste context twice, and two skills that share
the same trigger words make `wa skills route` pick the wrong one. This script
measures both without a model, so the report is stable between runs.

  python3 tools/repo/skill_overlap.py
  python3 tools/repo/skill_overlap.py --json
  python3 tools/repo/skill_overlap.py --fail      # exit 1 when text is duplicated

Exit codes: 0 report written (always, unless --fail trips), 1 duplicated text
found with --fail, 2 invalid arguments.
"""

from __future__ import annotations

import argparse
import itertools
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

SCHEMA_VERSION = 1
TOKENS_PER_CHAR = 0.25

# The router weights name, tag and description tokens 5, 4 and 2. Mirroring
# those weights makes the score a reasonable predictor of a real collision.
NAME_WEIGHT = 5
TAG_WEIGHT = 4
DESCRIPTION_WEIGHT = 2
DESCRIPTION_CAP = 5

STOPWORDS = set(
    """a an and are as at be been but by can do does for from has have how if in
    into is it its may more most must not of on or other our over should so some
    such than that the their them then there these they this to too under up use
    used uses using via was we what when where which while who why will with you
    your""".split()
)


def repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def tokenize(text: str) -> list[str]:
    words = re.split(r"[^a-z0-9]+", text.lower().replace("-", " ").replace("_", " "))
    return [word for word in words if len(word) > 2 and word not in STOPWORDS]


def normalise_prose(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\s]", " ", text.lower())).strip()


def load_index(root: Path) -> list[dict]:
    path = root / "skills" / "index.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("schema_version") != 1 or not isinstance(data.get("skills"), list):
        raise SystemExit("skills/index.json has an unsupported format")
    return data["skills"]


def strip_frontmatter(text: str) -> str:
    return re.sub(r"\A---\r?\n.*?\r?\n---\r?\n?", "", text, count=1, flags=re.S)


def prose_blocks(text: str) -> list[tuple[int, str, str]]:
    """Paragraphs outside fenced code, tables and headings, with their line numbers."""
    body = strip_frontmatter(text)
    blocks: list[tuple[int, str, str]] = []
    buffer: list[str] = []
    start = 0
    in_fence = False

    def flush() -> None:
        nonlocal buffer
        if buffer:
            raw = "\n".join(buffer).strip()
            lines = [line for line in raw.splitlines() if not line.lstrip().startswith(("|", "#"))]
            prose = "\n".join(lines).strip()
            normalised = normalise_prose(prose)
            if normalised:
                blocks.append((start, prose, normalised))
            buffer = []

    for number, line in enumerate(body.splitlines(), start=1):
        if line.strip().startswith("```"):
            flush()
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        if line.strip() == "":
            flush()
            start = number + 1
            continue
        if not buffer:
            start = number
        buffer.append(line)
    flush()
    return blocks


def code_blocks(text: str) -> list[tuple[int, str]]:
    """Fenced code blocks with at least three non-empty lines, normalised for comparison."""
    body = strip_frontmatter(text)
    blocks: list[tuple[int, str]] = []
    for match in re.finditer(r"```[^\n]*\n(.*?)```", body, flags=re.S):
        lines = [line.strip() for line in match.group(1).splitlines() if line.strip()]
        if len(lines) < 3:
            continue
        normalised = re.sub(r"\s+", " ", " ".join(lines))
        if len(normalised) < 120:
            continue
        line_number = body[: match.start()].count("\n") + 1
        blocks.append((line_number, normalised))
    return blocks


def duplicate_groups(entries: list[dict], minimum: int) -> tuple[list[dict], int]:
    """Group identical normalised blocks across files, keeping their locations."""
    index: dict[str, list[dict]] = defaultdict(list)
    preview: dict[str, str] = {}
    for entry in entries:
        if len(entry["normalised"]) < minimum:
            continue
        index[entry["normalised"]].append({"file": entry["file"], "line": entry["line"]})
        preview.setdefault(entry["normalised"], entry["preview"])

    groups: list[dict] = []
    duplicated_chars = 0
    for normalised, locations in index.items():
        files = {location["file"] for location in locations}
        if len(locations) < 2 or len(files) < 2:
            continue
        duplicated_chars += len(normalised) * (len(locations) - 1)
        groups.append(
            {
                "chars": len(normalised),
                "locations": sorted(locations, key=lambda item: (item["file"], item["line"])),
                "preview": preview.get(normalised, ""),
            }
        )
    groups.sort(key=lambda group: (-group["chars"], group["locations"][0]["file"]))
    return groups, duplicated_chars


def find_duplicates(root: Path, index: list[dict], minimum: int) -> dict:
    prose_entries: list[dict] = []
    code_entries: list[dict] = []
    for skill in index:
        path = root / skill["path"]
        try:
            text = path.read_text(encoding="utf-8")
        except OSError:
            continue
        for line, prose, normalised in prose_blocks(text):
            prose_entries.append(
                {
                    "file": skill["path"],
                    "line": line,
                    "normalised": normalised,
                    "preview": " ".join(prose.split())[:180],
                }
            )
        for line, normalised in code_blocks(text):
            code_entries.append(
                {"file": skill["path"], "line": line, "normalised": normalised, "preview": ""}
            )

    prose, prose_chars = duplicate_groups(prose_entries, minimum)
    code, code_chars = duplicate_groups(code_entries, minimum)

    return {
        "prose": prose,
        "code": code,
        "duplicated_chars": prose_chars + code_chars,
        "prose_chars": prose_chars,
        "code_chars": code_chars,
    }


def retrieval_text(skill: dict) -> dict[str, set[str]]:
    return {
        "name": set(tokenize(skill["name"])),
        "tags": set(tokenize(" ".join(skill.get("tags") or []))),
        "description": set(tokenize(skill.get("description") or "")),
    }


def score_pair(left: dict[str, set[str]], right: dict[str, set[str]]) -> tuple[int, list[str]]:
    name_hits = left["name"] & right["name"]
    tag_hits = left["tags"] & right["tags"]
    description_hits = left["description"] & right["description"]
    score = (
        NAME_WEIGHT * len(name_hits)
        + TAG_WEIGHT * len(tag_hits)
        + DESCRIPTION_WEIGHT * min(DESCRIPTION_CAP, len(description_hits))
    )
    return score, sorted(name_hits | tag_hits)


def find_collisions(index: list[dict], minimum: int, top: int) -> list[dict]:
    texts = {skill["name"]: retrieval_text(skill) for skill in index}
    pairs = []
    for left, right in itertools.combinations(sorted(texts), 2):
        score, shared = score_pair(texts[left], texts[right])
        if score >= minimum:
            pairs.append({"left": left, "right": right, "score": score, "shared": shared})
    pairs.sort(key=lambda pair: (-pair["score"], pair["left"], pair["right"]))
    return pairs[:top]


def find_tag_hubs(index: list[dict], minimum: int) -> list[dict]:
    counts: Counter[str] = Counter()
    for skill in index:
        for tag in skill.get("tags") or []:
            for token in set(tokenize(tag)):
                counts[token] += 1
    hubs = [{"term": term, "skills": count} for term, count in counts.items() if count >= minimum]
    hubs.sort(key=lambda hub: (-hub["skills"], hub["term"]))
    return hubs


TARGET_PATTERNS = {
    "availability": r"(\d{1,3}(?:\.\d+)?)\s*%\s*(?:availability|uptime)",
    "RPO": r"\bRPO\b[^.\n]{0,30}?(\d+)\s*(seconds?|minutes?|hours?|days?)",
    "RTO": r"\bRTO\b[^.\n]{0,30}?(\d+)\s*(seconds?|minutes?|hours?|days?)",
}


def find_targets(root: Path, index: list[dict]) -> list[dict]:
    found: dict[tuple[str, str], set[str]] = defaultdict(set)
    for skill in index:
        try:
            text = (root / skill["path"]).read_text(encoding="utf-8")
        except OSError:
            continue
        for line in text.splitlines():
            for dimension, pattern in TARGET_PATTERNS.items():
                for match in re.finditer(pattern, line, flags=re.I):
                    value = match.group(1)
                    if match.lastindex and match.lastindex >= 2:
                        value = f"{value} {match.group(2).lower()}"
                    found[(dimension, value)].add(skill["name"])
    rows = [
        {"dimension": dimension, "value": value, "skills": sorted(names)}
        for (dimension, value), names in found.items()
    ]
    rows.sort(key=lambda row: (row["dimension"], row["value"]))
    return rows


def human_tokens(chars: int) -> int:
    return int(chars * TOKENS_PER_CHAR)


def render(report: dict) -> str:
    lines: list[str] = []
    summary = report["summary"]
    lines.append("Skill overlap report")
    lines.append(
        f"  {summary['skills']} skills · {summary['characters']:,} characters · "
        f"~{summary['tokens']:,} tokens"
    )
    lines.append("")

    def section(title: str, detail: str) -> None:
        lines.append(f"{title} ({detail})")
        lines.append("")

    duplicates = report["duplicates"]
    total_groups = len(duplicates["prose"]) + len(duplicates["code"])
    section("Duplicated text", f"{total_groups} groups, ~{human_tokens(duplicates['duplicated_chars']):,} tokens")
    if total_groups == 0:
        lines.append("  none")
    else:
        for group in duplicates["prose"][:10]:
            locations = ", ".join(f"{item['file']}:{item['line']}" for item in group["locations"])
            lines.append(f"  prose {group['chars']} chars: {locations}")
            lines.append(f"    {group['preview']}")
        for group in duplicates["code"][:10]:
            locations = ", ".join(f"{item['file']}:{item['line']}" for item in group["locations"])
            lines.append(f"  code {group['chars']} chars: {locations}")
    lines.append("")

    section("Retrieval collisions", f"score >= {report['settings']['min_score']}")
    if not report["collisions"]:
        lines.append("  none")
    for pair in report["collisions"]:
        shared = ", ".join(pair["shared"][:8])
        lines.append(f"  {pair['score']:3d}  {pair['left']} / {pair['right']}")
        lines.append(f"       shared: {shared}")
    lines.append("")

    section("Tag hubs", f"used by {report['settings']['tag_hub']} or more skills")
    hubs = report["tag_hubs"]
    lines.append("  " + ", ".join(f"{hub['term']} {hub['skills']}" for hub in hubs) if hubs else "  none")
    lines.append("")

    section("Stated targets", "RPO, RTO and availability claims")
    if not report["targets"]:
        lines.append("  none")
    for row in report["targets"]:
        lines.append(f"  {row['dimension']} {row['value']}: {', '.join(row['skills'])}")
    lines.append("")

    section("Largest skills", "by file size")
    for skill in report["largest"]:
        lines.append(f"  ~{skill['tokens']:>6,} tokens  {skill['name']}")

    return "\n".join(lines) + "\n"


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--root", type=Path, default=repo_root(), help="repository root (default: this checkout)")
    parser.add_argument("--json", action="store_true", help="print the report as JSON")
    parser.add_argument("--fail", action="store_true", help="exit 1 when duplicated text exists")
    parser.add_argument("--min-chars", type=int, default=120, help="shortest duplicated block to report (default: 120)")
    parser.add_argument("--min-score", type=int, default=25, help="retrieval collision score to report (default: 25)")
    parser.add_argument("--top", type=int, default=12, help="how many collision pairs to print (default: 12)")
    parser.add_argument("--tag-hub", type=int, default=6, help="tag term shared by this many skills is a hub (default: 6)")
    parser.add_argument("--largest", type=int, default=5, help="how many large skills to print (default: 5)")
    args = parser.parse_args(argv)

    root = args.root.resolve()
    index = load_index(root)
    duplicates = find_duplicates(root, index, args.min_chars)
    collisions = find_collisions(index, args.min_score, args.top)
    hubs = find_tag_hubs(index, args.tag_hub)

    total_chars = 0
    largest = []
    for skill in index:
        try:
            characters = len((root / skill["path"]).read_text(encoding="utf-8"))
        except OSError:
            continue
        total_chars += characters
        largest.append({"name": skill["name"], "tokens": human_tokens(characters)})
    largest.sort(key=lambda skill: (-skill["tokens"], skill["name"]))

    report = {
        "schema_version": SCHEMA_VERSION,
        "settings": {
            "min_chars": args.min_chars,
            "min_score": args.min_score,
            "top": args.top,
            "tag_hub": args.tag_hub,
        },
        "summary": {
            "skills": len(index),
            "characters": total_chars,
            "tokens": human_tokens(total_chars),
            "duplicated_chars": duplicates["duplicated_chars"],
            "duplicated_tokens": human_tokens(duplicates["duplicated_chars"]),
        },
        "duplicates": duplicates,
        "collisions": collisions,
        "tag_hubs": hubs,
        "targets": find_targets(root, index),
        "largest": largest[: args.largest],
        "ok": not duplicates["prose"] and not duplicates["code"],
    }

    if args.json:
        json.dump(report, sys.stdout, indent=2)
        sys.stdout.write("\n")
    else:
        sys.stdout.write(render(report))

    if args.fail and not report["ok"]:
        return 1
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except KeyboardInterrupt:
        sys.exit(130)
