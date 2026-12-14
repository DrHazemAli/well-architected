#!/usr/bin/env python3
"""PreToolUse hook for Write, Edit and MultiEdit: block content that looks like a live secret.

Reads the hook event as JSON on stdin. Exit 0 lets the edit through; exit 2 blocks it and the
message on stderr goes back to Claude, which then removes the secret (for example by reading it
from an environment variable or Azure Key Vault instead).

False positive? Put the marker `secret-scan: allow` on the same line, or edit a file whose name
ends in .example / .sample / .template. Standard library only, no network, deterministic.
"""
from __future__ import annotations

import json
import re
import sys

PATTERNS = [
    ("private key", re.compile(r"-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----")),
    ("AWS access key id", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("GitHub token", re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b")),
    ("Slack token", re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}\b")),
    ("Anthropic API key", re.compile(r"\bsk-ant-[A-Za-z0-9_-]{20,}\b")),
    ("OpenAI API key", re.compile(r"\bsk-(?:proj-)?[A-Za-z0-9]{32,}\b")),
    ("Google API key", re.compile(r"\bAIza[0-9A-Za-z_-]{35}\b")),
    ("Azure storage account key", re.compile(r"AccountKey=[A-Za-z0-9+/]{80,}={0,2}")),
    ("Azure SAS signature", re.compile(r"[?&]sig=[A-Za-z0-9%+/]{40,}={0,2}")),
    ("connection string password", re.compile(r"(?i)\b(?:password|pwd)=(?!\{|\$|<|\*)[^;'\"\s]{8,}")),
]
ALLOW_MARKER = "secret-scan: allow"
ALLOW_SUFFIXES = (".example", ".sample", ".template")


def texts(tool_input: dict) -> list[str]:
    out = [tool_input.get("content") or "", tool_input.get("new_string") or ""]
    for edit in tool_input.get("edits") or []:
        out.append(edit.get("new_string") or "")
    return out


def main() -> int:
    try:
        event = json.load(sys.stdin)
    except (json.JSONDecodeError, ValueError):
        return 0  # not our event; never break the session
    tool_input = event.get("tool_input") or {}
    path = str(tool_input.get("file_path") or "")
    if path.endswith(ALLOW_SUFFIXES):
        return 0
    findings = []
    for text in texts(tool_input):
        for lineno, line in enumerate(text.splitlines(), 1):
            if ALLOW_MARKER in line:
                continue
            for label, pattern in PATTERNS:
                if pattern.search(line):
                    findings.append(f"{label} (line {lineno} of the new text)")
    if not findings:
        return 0
    print(
        f"Blocked: the edit to {path or 'this file'} looks like it contains a secret: "
        + "; ".join(sorted(set(findings)))
        + ". Read it from an environment variable, a managed identity or a secret store such as "
        "Azure Key Vault instead. If it is a harmless sample, add the comment "
        f"'{ALLOW_MARKER}' on that line.",
        file=sys.stderr,
    )
    return 2


if __name__ == "__main__":
    sys.exit(main())
