#!/usr/bin/env python3
"""Optional Claude Code PreToolUse hook: block edits that leak project-scoped internal material.

Reads the Write, Edit or MultiEdit event as JSON on stdin. A manifest comes from
--manifest FILE, WA_INTERNAL_LEAKS_MANIFEST, or .well-architected/internal-leaks.yaml in the
edited file's directory or the working directory (walking up). With no manifest found the hook is
inert and exits 0. Exit 2 blocks the edit and explains the rule and locator on stderr.

This hook is optional and fails open: invalid JSON, a missing scanner or a bad manifest never
break a session. Standard library plus the skill scanner; deterministic.
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SKILL_SCRIPTS = ROOT / "skills" / "software-engineering" / "internal-leak-scan" / "scripts"
MANIFEST_NAME = "internal-leaks.yaml"


def load_scanner():
    """Import the scanner from a sibling copy, else the bundled internal-leak-scan skill."""
    sibling = Path(__file__).resolve().parent
    scripts = sibling if (sibling / "internal_leak_scan.py").is_file() else SKILL_SCRIPTS
    sys.path.insert(0, str(scripts))
    from internal_leak_scan import load_manifest, path_matches, scan_text
    return load_manifest, path_matches, scan_text


def parse_args(argv: list[str]) -> str | None:
    manifest = None
    index = 0
    while index < len(argv):
        token = argv[index]
        if token == "--manifest" and index + 1 < len(argv):
            manifest = argv[index + 1]
            index += 2
            continue
        if token.startswith("--manifest="):
            manifest = token.split("=", 1)[1]
        index += 1
    return manifest


def find_manifest(explicit: str | None, file_path: str) -> Path | None:
    if explicit:
        candidate = Path(explicit)
        return candidate if candidate.is_file() else None
    env_path = os.environ.get("WA_INTERNAL_LEAKS_MANIFEST")
    if env_path:
        candidate = Path(env_path)
        return candidate if candidate.is_file() else None
    starts: list[Path] = []
    if file_path:
        path = Path(file_path)
        starts.append(path if path.is_dir() else path.parent)
    starts.append(Path.cwd())
    for start in starts:
        current = start.resolve()
        for _ in range(8):
            candidate = current / ".well-architected" / MANIFEST_NAME
            if candidate.is_file():
                return candidate
            parent = current.parent
            if parent == current:
                break
            current = parent
    return None


def texts(tool_input: dict) -> list[str]:
    out = [tool_input.get("content") or "", tool_input.get("new_string") or ""]
    for edit in tool_input.get("edits") or []:
        out.append(edit.get("new_string") or "")
    return [text for text in out if text]


def main(argv: list[str]) -> int:
    try:
        event = json.load(sys.stdin)
    except (json.JSONDecodeError, ValueError):
        return 0
    if not isinstance(event, dict):
        return 0
    tool_input = event.get("tool_input")
    if not isinstance(tool_input, dict):
        return 0
    path = str(tool_input.get("file_path") or "")
    manifest_path = find_manifest(parse_args(argv), path)
    if manifest_path is None:
        return 0
    try:
        load_manifest, path_matches, scan_text = load_scanner()
        manifest = load_manifest(manifest_path)
    except Exception as exc:  # fail open; never break a session
        print(f"internal leak guard skipped: {exc}", file=sys.stderr)
        return 0
    if path and any(path_matches(path.replace("\\", "/"), pattern) for pattern in manifest["paths"]):
        return 0
    findings = []
    for text in texts(tool_input):
        findings.extend(scan_text(text, path or "<edit>", manifest))
    if not findings:
        return 0
    unique = {(item["rule"], item["locator"]): item for item in findings}
    details = "; ".join(f"{item['rule']} at {item['locator']}" for item in unique.values())
    print(
        f"Blocked: the edit to {path or 'this file'} contains internal material: {details}. "
        "Remove it, or add `internal-leak-scan: allow reason=<why this is safe>` on that line. "
        "Add a reviewed path to `allow` in the manifest when a whole fixture directory is intentional.",
        file=sys.stderr,
    )
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
