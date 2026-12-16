#!/usr/bin/env python3
"""Claude Code hook adapter for the checked-plan guard.

Reads one hook event on stdin and forwards it to `wa plan guard`. The CLI owns
all plan parsing, drift assessment, state, proof checks and hook JSON output so
the hook wrapper and the CLI cannot diverge. Standard library only.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def find_cli() -> list[str] | None:
    override = os.environ.get("WA_CLI")
    if override:
        resolved = shutil.which(override)
        return [resolved] if resolved else None
    wa = shutil.which("wa")
    if wa:
        return [wa]
    node = shutil.which("node")
    bundled = ROOT / "packages" / "cli" / "dist" / "cli.js"
    if node and bundled.is_file():
        return [node, str(bundled)]
    return None


def main(argv: list[str]) -> int:
    command = find_cli()
    if command is None:
        print("plan_guard: wa CLI not found; plan guard skipped", file=sys.stderr)
        return 0
    payload = sys.stdin.read()
    result = subprocess.run(
        [*command, "plan", "guard", *argv],
        input=payload,
        text=True,
        capture_output=True,
    )
    if result.stdout:
        sys.stdout.write(result.stdout)
    if result.stderr:
        sys.stderr.write(result.stderr)
    return result.returncode


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
