#!/usr/bin/env python3
"""Compute test coverage of the lines a change adds, from a Cobertura XML report and a unified diff.

Usage:
    python3 scripts/diff_coverage.py COVERAGE.xml CHANGE.diff [--min PCT] [--require GLOB ...] [--json]

Inputs (both read as text, nothing is executed):
  COVERAGE.xml  Cobertura XML, as written by coverage.py (`coverage xml`) and other tools'
                Cobertura reporters: <coverage> root; <class filename=".."> elements, each
                with <lines><line number=".." hits=".."/></lines> (coverage-04.dtd). A line counts as
                covered when any <line> entry for that file and number has hits > 0. Lines that
                appear under <methods> are the same lines again and are not read separately.
  CHANGE.diff   a unified diff (`git diff origin/main...HEAD`, `git diff --no-index`, `diff -u`).
                Added lines are the "+" lines inside each @@ -a,b +c,d @@ hunk, numbered from c in
                the new file; deleted files (+++ /dev/null) and binary diffs are skipped. A leading
                a/ or b/ on paths is removed.

Path matching: a diff path matches a report filename when they are equal or one ends with
"/" + the other (reports store paths relative to a source root). The longest matching report
path wins; ties go to the alphabetically first and are reported as ambiguous.

Computed:
  coverable = added lines that the report lists as executable (blank lines, comments and
              declarations are not listed, so they are not counted)
  covered   = coverable lines with hits > 0
  diff coverage % = 100 * covered / coverable (100 when coverable is 0)

Gate: FAIL when diff coverage % < --min (default 80). Changed files absent from the report are
listed as not measured; with --require GLOB (repeatable, fnmatch on the diff path) such files
count every added non-blank line as uncovered, so a new, never-imported module cannot pass by
being invisible. Branch coverage (condition-coverage) is not evaluated.

Exit codes: 0 pass, 1 below --min, 2 invalid input (unreadable files, not Cobertura, not a diff).
Deterministic: standard library only (xml.etree); sorted output; no clock or network.
Parse only reports your own CI produced; the XML parser is not hardened against hostile input.
"""
from __future__ import annotations

import argparse
import fnmatch
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

TOOL = "diff-coverage"
HUNK = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@")


class InputProblem(Exception):
    pass


def read_coverage(path: Path) -> dict[str, dict[int, int]]:
    try:
        root = ET.parse(path).getroot()
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
    except ET.ParseError as exc:
        raise InputProblem(f"{path} is not well-formed XML: {exc}") from exc
    if root.tag != "coverage":
        raise InputProblem(f"{path}: root element is <{root.tag}>, expected Cobertura <coverage>")
    files: dict[str, dict[int, int]] = {}
    for cls in root.iter("class"):
        filename = cls.get("filename")
        if not filename:
            raise InputProblem(f"{path}: a <class> has no filename attribute")
        key = filename.replace("\\", "/")
        key = key[2:] if key.startswith("./") else key
        lines = files.setdefault(key, {})
        for block in cls.findall("lines"):
            for line in block.findall("line"):
                try:
                    number, hits = int(line.get("number", "")), int(float(line.get("hits", "")))
                except ValueError as exc:
                    raise InputProblem(f"{path}: <line> in {filename} needs integer number and hits") from exc
                lines[number] = max(lines.get(number, 0), hits)
    return files


def strip_prefix(raw: str) -> str:
    raw = raw.split("\t", 1)[0].strip()
    if raw.startswith('"') and raw.endswith('"'):
        raw = raw[1:-1]
    if raw.startswith(("a/", "b/")):
        raw = raw[2:]
    return raw


def read_diff(path: Path) -> dict[str, list[tuple[int, str]]]:
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
    added: dict[str, list[tuple[int, str]]] = {}
    current: str | None = None
    old_left = new_left = 0
    new_line = 0
    saw_header = False
    for raw in text.splitlines():
        if old_left > 0 or new_left > 0:
            if raw.startswith("\\"):
                continue
            tag, body = (raw[:1], raw[1:]) if raw else (" ", "")
            if tag == "+":
                if current is not None:
                    added.setdefault(current, []).append((new_line, body))
                new_line += 1
                new_left -= 1
            elif tag == "-":
                old_left -= 1
            else:
                new_line += 1
                new_left -= 1
                old_left -= 1
            continue
        if raw.startswith("+++ "):
            saw_header = True
            target = strip_prefix(raw[4:])
            current = None if target == "/dev/null" else target
            continue
        match = HUNK.match(raw)
        if match:
            if not saw_header:
                raise InputProblem(f"{path}: hunk before any '+++' file header")
            old_left = int(match.group(2)) if match.group(2) is not None else 1
            new_left = int(match.group(4)) if match.group(4) is not None else 1
            new_line = int(match.group(3))
            if current is not None:
                added.setdefault(current, [])
    if not saw_header:
        raise InputProblem(f"{path} is not a unified diff (no '+++' file headers)")
    return added


def match_file(diff_path: str, report: dict) -> tuple[str | None, bool]:
    candidates = [r for r in report if r == diff_path or diff_path.endswith("/" + r) or r.endswith("/" + diff_path)]
    if not candidates:
        return None, False
    candidates.sort(key=lambda r: (-len(r), r))
    ambiguous = len(candidates) > 1 and len(candidates[0]) == len(candidates[1])
    return candidates[0], ambiguous


def ranges(numbers: list[int]) -> str:
    out, start, prev = [], None, None
    for n in numbers:
        if start is None:
            start = prev = n
        elif n == prev + 1:
            prev = n
        else:
            out.append(f"{start}" if start == prev else f"{start}-{prev}")
            start = prev = n
    if start is not None:
        out.append(f"{start}" if start == prev else f"{start}-{prev}")
    return ",".join(out)


def analyse(report: dict, added: dict, minimum: float, required: list[str]) -> dict:
    files, not_measured, notes = [], [], []
    total_cov = total_hit = 0
    for diff_path in sorted(added):
        lines = added[diff_path]
        if not lines:
            continue
        match, ambiguous = match_file(diff_path, report)
        if ambiguous:
            notes.append(f"{diff_path}: several report files match; using {match}")
        if match is None:
            if any(fnmatch.fnmatch(diff_path, g) for g in required):
                uncovered = sorted(n for n, body in lines if body.strip())
                files.append({"file": diff_path, "report_file": None, "added": len(lines), "coverable": len(uncovered),
                              "covered": 0, "uncovered_lines": uncovered, "required_but_missing": True})
                total_cov += len(uncovered)
            else:
                not_measured.append({"file": diff_path, "added": len(lines)})
            continue
        executable = report[match]
        coverable = sorted(n for n, _ in lines if n in executable)
        covered = [n for n in coverable if executable[n] > 0]
        uncovered = [n for n in coverable if executable[n] == 0]
        files.append({"file": diff_path, "report_file": match, "added": len(lines), "coverable": len(coverable),
                      "covered": len(covered), "uncovered_lines": uncovered, "required_but_missing": False})
        total_cov += len(coverable)
        total_hit += len(covered)
    percent = 100.0 if total_cov == 0 else round(100.0 * total_hit / total_cov, 2)
    ok = total_cov == 0 or total_hit * 100 >= minimum * total_cov
    return {"schema_version": 1, "tool": TOOL, "ok": ok, "min_percent": minimum, "diff_coverage_percent": percent,
            "coverable_lines": total_cov, "covered_lines": total_hit, "files": files,
            "not_measured": not_measured, "notes": notes}


def render(report: dict) -> str:
    verdict = "PASS" if report["ok"] else "FAIL"
    if report["coverable_lines"] == 0:
        head = f"{verdict}: no coverable changed lines (minimum {report['min_percent']:g}%)"
    else:
        head = (f"{verdict}: diff coverage {report['diff_coverage_percent']:.1f}% "
                f"({report['covered_lines']}/{report['coverable_lines']} changed lines, minimum {report['min_percent']:g}%)")
    lines = [head]
    for f in report["files"]:
        pct = "-" if not f["coverable"] else f"{100.0 * f['covered'] / f['coverable']:.1f}%"
        missing = f" uncovered: {ranges(f['uncovered_lines'])}" if f["uncovered_lines"] else ""
        tag = " [required file missing from report]" if f["required_but_missing"] else ""
        lines.append(f"  {f['file']}: {f['covered']}/{f['coverable']} ({pct}){missing}{tag}")
    for f in report["not_measured"]:
        lines.append(f"  {f['file']}: not in coverage report ({f['added']} added lines not measured)")
    lines += [f"note: {n}" for n in report["notes"]]
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("coverage", type=Path, help="Cobertura XML report")
    parser.add_argument("diff", type=Path, help="unified diff of the change")
    parser.add_argument("--min", type=float, default=80.0, help="minimum diff coverage percent (default 80)")
    parser.add_argument("--require", action="append", default=[], metavar="GLOB",
                        help="diff paths that must appear in the report; missing ones count as uncovered")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if not 0 <= args.min <= 100:
            raise InputProblem("--min must be between 0 and 100")
        report = analyse(read_coverage(args.coverage), read_diff(args.diff), args.min, args.require)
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
