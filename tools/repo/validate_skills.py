#!/usr/bin/env python3
"""Validate every skill in skills/ and every relative Markdown link in the repository.

Usage:
    python3 tools/repo/validate_skills.py            # report and exit 1 on errors
    python3 tools/repo/validate_skills.py --strict   # also fail on warnings

Rules for new skills:
  * frontmatter keys limited to the Agent Skills specification
  * name: 1-64 chars, lowercase letters, digits and single hyphens, equal to the folder name,
    not starting with a reserved prefix
  * description: 1-1024 chars
  * metadata: a map of string values; metadata.category equals the category ID
  * body under 500 lines (warning)
  * checks.json, when present, is a valid manifest (see run_checks.py) and SKILL.md names
    every script it lists, so the prose and the manifest cannot drift apart
  * every skill named in skills/routing.yaml exists

tools/repo/originals.txt is the inventory of every skill in the repository. Every skill must be
listed there, and every entry must exist.

Skills listed in tools/repo/translation-only.txt come from the original repository and are kept
translation-only by policy, so they are checked leniently (name and description present) and never
rewritten by any tool.

Requires PyYAML (pip install pyyaml). Standard library otherwise. Deterministic, no network.
"""
from __future__ import annotations

import os
import re
import sys
from pathlib import Path

from build_catalog import load_categories
from run_checks import ManifestError, load_manifest

try:
    import yaml
except ImportError:  # pragma: no cover
    sys.exit("PyYAML is required: pip install pyyaml")

ROOT = Path(__file__).resolve().parents[2]
SKILLS = ROOT / "skills"
ALLOWED_KEYS = {"name", "description", "license", "compatibility", "metadata", "allowed-tools"}
NAME_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
RESERVED_PREFIXES = ("claude-", "anthropic-", "cc-plugin-")
LINK_RE = re.compile(r"\[[^\]]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
FENCE_RE = re.compile(r"^\s*(```|~~~)")

errors: list[str] = []
warnings: list[str] = []


def err(msg: str) -> None:
    errors.append(msg)


def warn(msg: str) -> None:
    warnings.append(msg)


def load_paths(name: str) -> set[str]:
    path = ROOT / "tools" / "repo" / name
    return {line.strip() for line in path.read_text(encoding="utf-8").splitlines() if line.strip()}


def load_originals() -> set[str]:
    """The inventory of every skill, relative to skills/."""
    return load_paths("originals.txt")


def load_translation_only() -> set[str]:
    """Skills kept translation-only from their upstream source text."""
    return load_paths("translation-only.txt")


def split_frontmatter(text: str) -> tuple[dict | None, str]:
    m = re.match(r"^---\n(.*?)\n---\n?(.*)$", text, re.S)
    if not m:
        return None, text
    try:
        return yaml.safe_load(m.group(1)) or {}, m.group(2)
    except yaml.YAMLError as exc:
        return {"__error__": str(exc)}, m.group(2)


def check_skill(path: Path, categories: dict[Path, str], translation_only: set[str], names: dict[str, str]) -> None:
    rel_dir = path.parent.relative_to(SKILLS).as_posix()
    category = next((categories[parent] for parent in Path(rel_dir).parents if parent in categories), None)
    fm, body = split_frontmatter(path.read_text(encoding="utf-8"))
    where = f"skills/{rel_dir}/SKILL.md"
    if category is None:
        err(f"{where}: no matching category path in skills/categories.yaml")
    if fm is None:
        err(f"{where}: missing YAML frontmatter")
        return
    if "__error__" in fm:
        err(f"{where}: frontmatter is not valid YAML: {fm['__error__']}")
        return
    name, desc = fm.get("name"), fm.get("description")
    if not isinstance(name, str) or not name:
        err(f"{where}: missing name")
        return
    if not isinstance(desc, str) or not desc.strip():
        err(f"{where}: missing description")
    if name in names:
        err(f"{where}: duplicate skill name '{name}' (also {names[name]})")
    names[name] = where

    if rel_dir in translation_only:
        # Original skills are translation-only by policy: report, never fail on style.
        if name != path.parent.name:
            warn(f"{where}: (original) name '{name}' differs from folder '{path.parent.name}'")
        return

    extra = set(fm) - ALLOWED_KEYS
    if extra:
        err(f"{where}: frontmatter keys not in the Agent Skills spec: {sorted(extra)}")
    if not (1 <= len(name) <= 64 and NAME_RE.match(name)):
        err(f"{where}: invalid name '{name}'")
    if name != path.parent.name:
        err(f"{where}: name '{name}' must equal folder '{path.parent.name}'")
    if name.startswith(RESERVED_PREFIXES):
        err(f"{where}: name '{name}' starts with a reserved prefix")
    if isinstance(desc, str) and len(desc) > 1024:
        err(f"{where}: description is {len(desc)} chars (max 1024)")
    if isinstance(desc, str) and "use when" not in desc.lower():
        warn(f"{where}: description should say when to use the skill ('Use when ...')")
    meta = fm.get("metadata") or {}
    if not isinstance(meta, dict) or not all(isinstance(v, str) for v in meta.values()):
        err(f"{where}: metadata must be a map of string values")
    elif meta.get("category") != category:
        err(f"{where}: metadata.category '{meta.get('category')}' != category ID '{category}'")
    lines = body.count("\n") + 1
    if lines > 500:
        warn(f"{where}: body is {lines} lines (spec recommends under 500)")


def check_links() -> None:
    # `internals/` is an ignored directory of vendored reference checkouts, not
    # part of this repository's documentation or skill surface.
    skip_dirs = {".git", "node_modules", "dist", "tests", "internal", ".internal", "internals"}
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in skip_dirs]
        for fn in filenames:
            if not fn.endswith(".md"):
                continue
            path = Path(dirpath) / fn
            rel = path.relative_to(ROOT).as_posix()
            original = any(rel.startswith(f"skills/{o}/") for o in TRANSLATION_ONLY)
            in_fence = False
            for no, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
                if FENCE_RE.match(line):
                    in_fence = not in_fence
                    continue
                if in_fence:
                    continue
                for target in LINK_RE.findall(line):
                    if re.match(r"^[a-z]+:", target) or target.startswith("#") or "{" in target:
                        continue
                    target_path = (path.parent / target.split("#")[0]).resolve()
                    if not target_path.exists():
                        msg = f"{rel}:{no}: broken link -> {target}"
                        (warn if original else err)(msg + (" (original skill, left as is)" if original else ""))


def check_manifests() -> None:
    for manifest in sorted([*SKILLS.rglob("checks.json"), *(ROOT / "hooks").glob("checks.json")]):
        where = manifest.relative_to(ROOT).as_posix()
        try:
            checks = load_manifest(manifest)
        except ManifestError as exc:
            err(str(exc))
            continue
        skill_md = manifest.parent / "SKILL.md"
        if not skill_md.exists():
            if manifest.parent.name != "hooks":
                err(f"{where}: checks.json must sit next to a SKILL.md (or in a hooks folder)")
            continue
        text = skill_md.read_text(encoding="utf-8")
        for check in checks:
            script_name = Path(check["script"]).name
            if script_name not in text:
                err(f"{where}: SKILL.md never mentions {script_name} (check '{check['id']}')")


def check_routing(names: dict[str, str]) -> None:
    path = SKILLS / "routing.yaml"
    if not path.exists():
        return
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    entries = data.get("skills") or {}
    if not isinstance(entries, dict):
        err("skills/routing.yaml: 'skills' must map skill names to lists of phrases")
        return
    for name, phrases in entries.items():
        if name not in names:
            err(f"skills/routing.yaml: unknown skill '{name}'")
        if not isinstance(phrases, list) or not all(isinstance(x, str) and x.strip() for x in phrases):
            err(f"skills/routing.yaml: '{name}' must list non-empty strings")


TRANSLATION_ONLY: set[str] = set()


def main() -> int:
    global TRANSLATION_ONLY
    strict = "--strict" in sys.argv
    categories = {Path(c["path"]): c["id"] for c in load_categories()}
    inventory = load_originals()
    TRANSLATION_ONLY = load_translation_only()
    names: dict[str, str] = {}
    skills = sorted(SKILLS.rglob("SKILL.md"))
    for path in skills:
        check_skill(path, categories, TRANSLATION_ONLY, names)
    disk = {path.parent.relative_to(SKILLS).as_posix() for path in skills}
    for o in sorted(disk - inventory):
        err(f"tools/repo/originals.txt is missing skill 'skills/{o}'")
    for o in sorted(inventory - disk):
        err(f"tools/repo/originals.txt lists skills/{o} but it does not exist")
    for o in sorted(TRANSLATION_ONLY - disk):
        err(f"tools/repo/translation-only.txt lists skills/{o} but it does not exist")
    check_links()
    check_manifests()
    check_routing(names)
    for w in warnings:
        print(f"WARN  {w}")
    for e in errors:
        print(f"ERROR {e}")
    print(f"\n{len(skills)} skills checked ({len(inventory)} in originals.txt, "
          f"{len(TRANSLATION_ONLY)} translation-only), {len(errors)} errors, {len(warnings)} warnings")
    return 1 if errors or (strict and warnings) else 0


if __name__ == "__main__":
    sys.exit(main())
