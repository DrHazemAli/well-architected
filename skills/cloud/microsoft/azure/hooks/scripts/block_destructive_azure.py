#!/usr/bin/env python3
"""PreToolUse hook for Bash: block Azure commands that delete resources or environments.

Covers the Azure CLI (az), the Azure Developer CLI (azd), Terraform and Azure PowerShell.
Exit 2 blocks the command and stderr tells Claude why; the user can still run it in their own
terminal. Read-only and create/update commands are untouched. Standard library only.
"""
from __future__ import annotations

import json
import re
import sys

RULES = [
    ("deletes a resource group and everything in it", re.compile(r"\baz\s+group\s+delete\b")),
    ("deletes Azure resources", re.compile(r"\baz\s+(?:resource|[a-z-]+(?:\s+[a-z-]+)?)\s+delete\b")),
    ("permanently purges a soft-deleted resource", re.compile(r"\baz\s+[a-z-]+(?:\s+[a-z-]+)?\s+purge\b")),
    ("deploys in Complete mode, which deletes resources missing from the template",
     re.compile(r"\baz\s+deployment\s+group\s+create\b[^;&|]*--mode\s+complete\b", re.I)),
    ("deletes a deployment stack's unmanaged resources",
     re.compile(r"\baz\s+stack\s+\w+\s+(?:create|set|delete)\b[^;&|]*--action-on-unmanage\s+delete", re.I)),
    ("tears down an azd environment", re.compile(r"\bazd\s+down\b")),
    ("destroys Terraform-managed infrastructure",
     re.compile(r"\bterraform\s+(?:destroy\b|apply\b[^;&|]*-destroy\b)")),
    ("removes Azure resources with PowerShell", re.compile(r"\bRemove-Az\w+", re.I)),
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
                f"Blocked by the azure plugin: this command {reason}. Show the user the exact command, "
                "the subscription and the resources it affects, and let them run it themselves.",
                file=sys.stderr,
            )
            return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
