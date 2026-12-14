#!/usr/bin/env python3
"""PreToolUse hook template. Replace the rule and the message.

Claude Code sends the event as JSON on stdin: tool_name, tool_input (for Bash: command; for
Write: file_path and content; for Edit: file_path, old_string, new_string), cwd and
hook_event_name. Exit 0 lets the tool call run. Exit 2 blocks a PreToolUse call and sends
stderr back to Claude as the reason. Any other exit code is a non-blocking error.

Rules for hooks in this repository:
  * standard library only, no network, finishes well inside its timeout
  * never block on bad or unexpected input: exit 0 instead
  * block only what is hard to undo, and say what to do instead
  * add a test to tests/hooks/ with at least one blocked and one allowed case
"""
import json
import re
import sys

RULE = re.compile(r"\bexample-dangerous-command\b")


def main() -> int:
    try:
        event = json.load(sys.stdin)
    except (json.JSONDecodeError, ValueError):
        return 0
    command = str((event.get("tool_input") or {}).get("command") or "")
    if RULE.search(command):
        print("Blocked: <what it would do>. <What to do instead>.", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
