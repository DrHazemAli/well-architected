#!/usr/bin/env python3
"""PreToolUse hook for Bash: block commands that destroy data or rewrite shared history.

Exit 0 lets the command run; exit 2 blocks it and stderr tells Claude why, so it can ask the
user to run the command themselves if they really mean it. The list is deliberately short:
only commands whose mistakes are hard to undo. Standard library only, deterministic.
"""
from __future__ import annotations

import json
import re
import sys

RULES = [
    ("deletes the root, home or whole working tree",
     re.compile(r"\brm\s+(?:-[a-zA-Z]*[rR][a-zA-Z]*\s+|--recursive\s+)(?:-\S+\s+)*(?:/|~|\$HOME|\*|\.|/\*)(?:\s|$|;|&|\|)")),
    ("force-pushes to a protected branch",
     re.compile(r"\bgit\s+push\b(?=.*(?:\s--force\b|\s-f\b|\s--force-with-lease\b|\s\+))(?=.*\b(?:main|master|release|production|prod)\b)")),
    ("formats a disk", re.compile(r"\bmkfs(?:\.\w+)?\b")),
    ("writes raw bytes to a device", re.compile(r"\bdd\b[^|;&]*\bof=/dev/(?!null\b)")),
    ("pipes a download straight into a shell",
     re.compile(r"\b(?:curl|wget)\b[^|;&]*\|\s*(?:sudo\s+)?(?:ba|z|k|da)?sh\b")),
    ("makes everything world-writable", re.compile(r"\bchmod\s+(?:-R\s+)?0?777\s+/(?:\s|$)")),
    ("is a fork bomb", re.compile(r":\(\)\s*\{\s*:\|:&\s*\};:")),
    ("drops a database", re.compile(r"(?i)\bdrop\s+database\b")),
]


def main() -> int:
    try:
        event = json.load(sys.stdin)
    except (json.JSONDecodeError, ValueError):
        return 0
    command = str((event.get("tool_input") or {}).get("command") or "")
    for reason, pattern in RULES:
        if pattern.search(command):
            print(
                f"Blocked by the guardrails plugin: this command {reason}. "
                "Explain to the user what it would do and let them run it themselves if they intend it.",
                file=sys.stderr,
            )
            return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
