#!/usr/bin/env python3
"""One line: what this tool calculates or checks.

Usage:
    python3 path/to/your_tool.py <input> [--option value]

Deterministic tools in this repository give Claude an exact answer it would otherwise
estimate (budgets, scores, gates, generated files). Rules:
  * same input, same output: no clocks, randomness or network unless an option asks for it
  * standard library, plus PyYAML when the input is YAML
  * exit 0 on success, 1 when a check or gate fails, 2 on bad input
  * text output starts with a one-line verdict (PASS: / FAIL:) so an agent can stop reading early
  * --json prints {"schema_version": 1, "tool": "<check id>", "ok": <bool>, ...}, ok == (exit == 0)
  * read the code or files under test as text; never import or execute them
  * explain the formula or the source of every constant in this docstring
  * list it with example cases in the skill's checks.json; tools/repo/run_checks.py runs them in CI

Placement: a tool for one skill goes in that skill's scripts/ folder; a tool shared by a
category goes in skills/<category>/tools/; a tool for the whole repository goes in tools/.
"""
from __future__ import annotations

import argparse
import sys


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("value", type=float)
    args = parser.parse_args(argv)
    print(args.value)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
