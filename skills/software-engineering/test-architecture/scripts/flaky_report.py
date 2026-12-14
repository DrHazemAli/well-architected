#!/usr/bin/env python3
"""Find flaky tests across repeated runs from JUnit XML reports; report failure rates and the slowest tests.

Usage:
    python3 scripts/flaky_report.py RUN1.xml RUN2.xml [...] [--max-flaky N] [--top N] [--json]

Input: one JUnit XML file per run of the same suite (for example the same commit run several
times, or the reports of the last N CI runs on main). Element and attribute names used:
  <testsuites> or <testsuite> root; <testcase name=".." classname=".." time=".."> anywhere below it;
  a <failure> or <error> child marks the attempt failed, a <skipped> child marks it skipped, no such
  child means passed; `time` is in seconds. A test is identified by "classname::name" (the
  nearest <testsuite name> stands in for a missing classname). If the same test appears more than
  once in one file (rerun plugins), each appearance counts as an attempt.

Computed (only arithmetic on the files):
  attempts      executed attempts = passed + failed (skips are not attempts)
  failure rate  failed / attempts
  flaky         at least one passed and at least one failed attempt
  broken        every attempt failed (consistently failing, not flaky)
  slowest       mean time over executed attempts, top --top (default 5), ties by test id

Gate: FAIL when the number of flaky tests exceeds --max-flaky (default 0).
Exit codes: 0 pass, 1 too many flaky tests, 2 invalid input (unreadable or non-JUnit file).
Deterministic: standard library only (xml.etree); results are sorted; no clock or network.
Parse only reports your own CI produced; the XML parser is not hardened against hostile input.
"""
from __future__ import annotations

import argparse
import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

TOOL = "flaky-report"


class InputProblem(Exception):
    pass


def parse_time(value: str | None) -> float:
    try:
        seconds = float(value) if value is not None else 0.0
    except ValueError:
        return 0.0
    return seconds if seconds >= 0 else 0.0


def read_run(path: Path) -> list[tuple[str, str, float]]:
    try:
        root = ET.parse(path).getroot()
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
    except ET.ParseError as exc:
        raise InputProblem(f"{path} is not well-formed XML: {exc}") from exc
    if root.tag not in ("testsuites", "testsuite"):
        raise InputProblem(f"{path}: root element is <{root.tag}>, expected <testsuites> or <testsuite>")
    results = []

    def walk(element: ET.Element, suite: str) -> None:
        for child in element:
            if child.tag == "testsuite":
                walk(child, child.get("name") or suite)
            elif child.tag == "testcase":
                name = child.get("name")
                if not name:
                    raise InputProblem(f"{path}: a <testcase> has no name attribute")
                owner = child.get("classname") or suite or "(no class)"
                tags = {c.tag for c in child}
                if "failure" in tags or "error" in tags:
                    outcome = "failed"
                elif "skipped" in tags:
                    outcome = "skipped"
                else:
                    outcome = "passed"
                results.append((f"{owner}::{name}", outcome, parse_time(child.get("time"))))

    if root.tag == "testsuites":
        walk(root, "")
    else:
        wrapper = ET.Element("testsuites")
        wrapper.append(root)
        walk(wrapper, "")
    return results


def analyse(paths: list[Path], max_flaky: int, top: int) -> dict:
    stats: dict[str, dict] = {}
    for path in paths:
        for test, outcome, seconds in read_run(path):
            s = stats.setdefault(test, {"passed": 0, "failed": 0, "skipped": 0, "times": []})
            s[outcome] += 1
            if outcome != "skipped":
                s["times"].append(seconds)
    if not stats:
        raise InputProblem("no <testcase> elements found in the input files")

    def row(test: str, s: dict) -> dict:
        attempts = s["passed"] + s["failed"]
        return {"test": test, "passed": s["passed"], "failed": s["failed"], "skipped": s["skipped"],
                "failure_rate": round(s["failed"] / attempts, 4) if attempts else 0.0,
                "mean_seconds": round(sum(s["times"]) / len(s["times"]), 3) if s["times"] else 0.0,
                "max_seconds": round(max(s["times"]), 3) if s["times"] else 0.0}

    rows = [row(t, s) for t, s in sorted(stats.items())]
    flaky = sorted((r for r in rows if r["passed"] and r["failed"]), key=lambda r: (-r["failure_rate"], r["test"]))
    broken = [r for r in rows if r["failed"] and not r["passed"]]
    slowest = sorted((r for r in rows if r["passed"] + r["failed"]), key=lambda r: (-r["mean_seconds"], r["test"]))[:top]
    return {"schema_version": 1, "tool": TOOL, "ok": len(flaky) <= max_flaky, "runs": len(paths),
            "tests": len(rows), "max_flaky": max_flaky, "flaky": flaky, "broken": broken, "slowest": slowest}


def render(report: dict) -> str:
    verdict = "PASS" if report["ok"] else "FAIL"
    lines = [f"{verdict}: {len(report['flaky'])} flaky tests across {report['runs']} runs (limit {report['max_flaky']}), "
             f"{len(report['broken'])} consistently failing, {report['tests']} tests"]
    if report["flaky"]:
        lines.append("flaky (passed and failed on the same code):")
        for r in report["flaky"]:
            lines.append(f"  {r['test']}: failed {r['failed']}/{r['passed'] + r['failed']} "
                         f"({r['failure_rate'] * 100:.0f}%)")
    if report["broken"]:
        lines.append("consistently failing:")
        lines += [f"  {r['test']}: failed {r['failed']}/{r['failed']}" for r in report["broken"]]
    lines.append(f"slowest (mean seconds over executed attempts, top {len(report['slowest'])}):")
    lines += [f"  {r['mean_seconds']:>8.3f}s  max {r['max_seconds']:.3f}s  {r['test']}" for r in report["slowest"]]
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("reports", type=Path, nargs="+", help="JUnit XML files, one per run")
    parser.add_argument("--max-flaky", type=int, default=0, help="largest acceptable number of flaky tests (default 0)")
    parser.add_argument("--top", type=int, default=5, help="how many slowest tests to list (default 5)")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if args.max_flaky < 0 or args.top < 0:
            raise InputProblem("--max-flaky and --top must be >= 0")
        report = analyse(args.reports, args.max_flaky, args.top)
    except InputProblem as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2, sort_keys=True) if args.json else render(report))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
