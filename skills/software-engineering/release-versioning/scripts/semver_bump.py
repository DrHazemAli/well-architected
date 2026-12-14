#!/usr/bin/env python3
"""Compute the next Semantic Version from Conventional Commits, and validate or gate a version.

Usage:
    python3 scripts/semver_bump.py --current 1.4.2 --log commits.txt [--check-version 1.5.0] [--strict] [--json]
    python3 scripts/semver_bump.py --validate 2.0.0-rc.1 [--json]

Commit log (--log FILE), either:
  * the default `git log` output (each commit starts with a line "commit <hex sha>", then header
    lines such as Author:, Date:, Merge:, a blank line, and the message indented by 4 spaces), or
  * messages separated by NUL bytes, as written by `git log --format=%B%x00`.

Conventional Commits 1.0.0, as applied here:
  header    type(scope)!: description   (scope and ! optional; type is a noun; types are matched
            case-insensitively)
  breaking  a "!" immediately before the ":", or a footer whose token is BREAKING CHANGE or
            BREAKING-CHANGE (upper case, as the spec requires), followed by ": " and a description.
            A footer starts a paragraph or follows another footer line ("Token: value" or
            "Token #value").
  bump      any breaking change -> major; else any feat -> minor; else any fix -> patch; other types
            (docs, chore, refactor, ...) -> no release, as the spec's FAQ says they have no implicit
            effect on SemVer.
  0.y.z     SemVer item 4: major version zero is for initial development and anything may change.
            While the current major is 0 this tool never jumps to 1.0.0 on its own (releasing 1.0.0
            is a decision; pass it to --check-version): breaking -> minor, feat -> minor, fix -> patch.

Versions are validated with the regular expression suggested on semver.org (numbered groups),
copied verbatim; because Python's "$" also matches before a final newline, strings containing a
newline are rejected first. Precedence follows SemVer item 11 (build metadata ignored; pre-release
identifiers compared numerically when all digits, else in ASCII order; numeric < alphanumeric; a
longer set of identifiers wins when all before are equal; a pre-release is lower than its release).

Rules:
  FAIL check-version   --check-version is lower than the required next version. A pre-release of the
                       required version (2.0.0-rc.1 when 2.0.0 is required) passes, as a release candidate.
  FAIL invalid-version --validate or --check-version is not a valid SemVer 2.0.0 string.
  FAIL non-conventional with --strict, a commit header does not follow Conventional Commits.
  WARN non-conventional without --strict, the same; such commits do not count toward the bump.
  WARN over-bump       --check-version is a larger bump than the commits require.
  WARN no-release      no feat, fix or breaking commits: nothing to release.

Text output: with --check-version, --strict or --validate the first line is PASS:/FAIL:; otherwise RESULT:.
Exit codes: 0 pass (or result), 1 a FAIL, 2 invalid input (bad --current, unreadable or unparsable log,
a pre-release --current). Standard library only. Deterministic.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

TOOL = "semver-bump"
# From https://semver.org/ (FAQ: "Is there a suggested regular expression (RegEx) to check a SemVer string?"),
# numbered capture groups version, copied verbatim.
SEMVER_RE = re.compile(
    r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)"
    r"(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$"
)
HEADER_RE = re.compile(r"^(?P<type>[A-Za-z][A-Za-z0-9-]*)(?:\((?P<scope>[^()\r\n]+)\))?(?P<bang>!)?: (?P<desc>\S.*)$")
FOOTER_RE = re.compile(r"^(?:[A-Za-z][A-Za-z0-9-]*|BREAKING CHANGE)(?:: | #)")
BREAKING_RE = re.compile(r"^BREAKING[ -]CHANGE: \S")
COMMIT_LINE_RE = re.compile(r"^commit [0-9a-f]{7,64}\b")
LEVELS = ["none", "patch", "minor", "major"]


class InputProblem(Exception):
    pass


def parse_version(text: str):
    if "\n" in text or "\r" in text:
        return None
    m = SEMVER_RE.match(text)
    if not m:
        return None
    pre = m.group(4).split(".") if m.group(4) else []
    return {"major": int(m.group(1)), "minor": int(m.group(2)), "patch": int(m.group(3)), "pre": pre,
            "build": m.group(5)}


def fmt(v: dict) -> str:
    text = f"{v['major']}.{v['minor']}.{v['patch']}"
    if v["pre"]:
        text += "-" + ".".join(v["pre"])
    return text


def compare(a: dict, b: dict) -> int:
    """SemVer 2.0.0 item 11 precedence; build metadata ignored."""
    for key in ("major", "minor", "patch"):
        if a[key] != b[key]:
            return -1 if a[key] < b[key] else 1
    if not a["pre"] and not b["pre"]:
        return 0
    if not a["pre"]:
        return 1
    if not b["pre"]:
        return -1
    for x, y in zip(a["pre"], b["pre"]):
        if x == y:
            continue
        xd, yd = x.isdigit(), y.isdigit()
        if xd and yd:
            return -1 if int(x) < int(y) else 1
        if xd != yd:
            return -1 if xd else 1
        return -1 if x < y else 1
    if len(a["pre"]) == len(b["pre"]):
        return 0
    return -1 if len(a["pre"]) < len(b["pre"]) else 1


def split_log(text: str) -> list[str]:
    if "\x00" in text:
        return [m.strip("\n") for m in text.split("\x00") if m.strip()]
    lines = text.splitlines()
    if not any(COMMIT_LINE_RE.match(line) for line in lines):
        raise InputProblem("the log has neither NUL separators nor 'commit <sha>' lines; use `git log` "
                           "or `git log --format=%B%x00`")
    messages, current, in_body = [], None, False
    for line in lines:
        if COMMIT_LINE_RE.match(line):
            if current is not None:
                messages.append("\n".join(current).strip("\n"))
            current, in_body = [], False
            continue
        if current is None:
            continue
        if not in_body:
            if line.strip() == "":
                in_body = True
            continue
        current.append(line[4:] if line.startswith("    ") else line.strip())
    if current is not None:
        messages.append("\n".join(current).strip("\n"))
    return [m for m in messages if m]


def breaking_footer(body_lines: list[str]) -> bool:
    previous_blank, previous_footer = True, False
    for line in body_lines:
        if line.strip() == "":
            previous_blank, previous_footer = True, False
            continue
        is_footer = bool(FOOTER_RE.match(line))
        if BREAKING_RE.match(line) and (previous_blank or previous_footer):
            return True
        previous_footer = is_footer and (previous_blank or previous_footer)
        previous_blank = False
    return False


def classify(message: str) -> dict:
    lines = message.splitlines()
    header = lines[0].strip() if lines else ""
    m = HEADER_RE.match(header)
    if not m:
        return {"header": header, "type": None, "level": "none", "breaking": False, "conventional": False}
    kind = m.group("type").lower()
    breaking = bool(m.group("bang")) or breaking_footer(lines[1:])
    level = "major" if breaking else {"feat": "minor", "fix": "patch"}.get(kind, "none")
    return {"header": header, "type": kind, "level": level, "breaking": breaking, "conventional": True}


def next_version(current: dict, level: str) -> dict:
    major, minor, patch = current["major"], current["minor"], current["patch"]
    if level == "none":
        return dict(current, build=None)
    if major == 0 and level == "major":
        level = "minor"  # 0.y.z: no automatic 1.0.0
    if level == "major":
        major, minor, patch = major + 1, 0, 0
    elif level == "minor":
        minor, patch = minor + 1, 0
    else:
        patch += 1
    return {"major": major, "minor": minor, "patch": patch, "pre": [], "build": None}


def bump_size(current: dict, proposed: dict) -> str:
    if proposed["major"] > current["major"]:
        return "major"
    if proposed["minor"] > current["minor"]:
        return "minor"
    return "patch"


def run_validate(text: str) -> dict:
    v = parse_version(text)
    findings = [] if v else [{"severity": "FAIL", "rule": "invalid-version",
                              "message": f"'{text}' is not a valid SemVer 2.0.0 version"}]
    return {"schema_version": 1, "tool": TOOL, "ok": v is not None, "mode": "validate", "version": text,
            "parsed": v, "findings": findings}


def run_bump(current_text: str, log: Path, check: str | None, strict: bool) -> dict:
    current = parse_version(current_text)
    if current is None:
        raise InputProblem(f"--current '{current_text}' is not a valid SemVer 2.0.0 version")
    if current["pre"]:
        raise InputProblem("--current is a pre-release; pass the last released version (without -pre)")
    try:
        text = log.read_text(encoding="utf-8")
    except OSError as exc:
        raise InputProblem(f"cannot read {log}: {exc.strerror}") from exc
    messages = split_log(text)
    if not messages:
        raise InputProblem("the log contains no commit messages")
    commits = [classify(m) for m in messages]
    findings = []
    level = max((c["level"] for c in commits), key=LEVELS.index, default="none")
    for c in commits:
        if not c["conventional"]:
            findings.append({"severity": "FAIL" if strict else "WARN", "rule": "non-conventional",
                             "message": f"not a Conventional Commits header: {c['header'][:72]!r}"})
    required = next_version(current, level)
    if level == "none":
        findings.append({"severity": "WARN", "rule": "no-release", "message": "no feat, fix or breaking change commits"})
    report = {"schema_version": 1, "tool": TOOL, "mode": "bump", "current": fmt(current), "level": level,
              "effective_level": "minor" if current["major"] == 0 and level == "major" else level,
              "next": fmt(required), "commits": len(commits),
              "counts": {k: sum(1 for c in commits if c["level"] == k) for k in LEVELS},
              "breaking": [c["header"] for c in commits if c["breaking"]], "check_version": check, "strict": strict}
    if check is not None:
        proposed = parse_version(check)
        if proposed is None:
            findings.append({"severity": "FAIL", "rule": "invalid-version",
                             "message": f"--check-version '{check}' is not a valid SemVer 2.0.0 version"})
        else:
            core = dict(proposed, pre=[], build=None)
            if compare(proposed, required) < 0 and not (proposed["pre"] and compare(core, required) == 0):
                findings.append({"severity": "FAIL", "rule": "check-version",
                                 "message": f"{check} is lower than the required {fmt(required)} ({report['effective_level']} bump)"})
            elif level != "none" and compare(core, required) > 0 and \
                    LEVELS.index(bump_size(current, core)) > LEVELS.index(report["effective_level"]):
                findings.append({"severity": "WARN", "rule": "over-bump",
                                 "message": f"{check} is a {bump_size(current, core)} bump; the commits need {report['effective_level']}"})
            if level == "none" and compare(proposed, current) <= 0:
                findings.append({"severity": "FAIL", "rule": "check-version",
                                 "message": f"{check} is not greater than the current {fmt(current)}"})
    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (order[f["severity"]], f["rule"], f["message"]))
    report["findings"] = findings
    report["ok"] = not any(f["severity"] == "FAIL" for f in findings)
    return report


def render(report: dict) -> str:
    if report["mode"] == "validate":
        if report["ok"]:
            v = report["parsed"]
            extra = (f", pre-release {'.'.join(v['pre'])}" if v["pre"] else "") + (f", build {v['build']}" if v["build"] else "")
            return f"PASS: {report['version']} is a valid SemVer 2.0.0 version (core {v['major']}.{v['minor']}.{v['patch']}{extra})"
        return f"FAIL: {report['findings'][0]['message']}"
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    if report["check_version"] is None and not report["strict"]:
        head = f"RESULT: {report['current']} -> {report['next']} ({report['effective_level']})"
    elif report["check_version"] is None:
        head = f"{'PASS' if report['ok'] else 'FAIL'}: {report['current']} -> {report['next']} ({report['effective_level']})"
    else:
        head = (f"{'PASS' if report['ok'] else 'FAIL'}: {report['check_version']} against required "
                f"{report['next']} ({report['effective_level']} from {report['current']})")
    c = report["counts"]
    lines = [head, f"{report['commits']} commits: {c['major']} breaking, {c['minor']} feat, {c['patch']} fix, "
             f"{c['none']} other; {fails} fail, {warns} warn"]
    if report["level"] == "major" and report["effective_level"] == "minor":
        lines.append("note: major version 0 (initial development): breaking changes bump the minor version; "
                     "release 1.0.0 deliberately")
    for header in report["breaking"]:
        lines.append(f"breaking: {header}")
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--current", help="last released version, e.g. 1.4.2")
    parser.add_argument("--log", type=Path, help="commit log file (git log output, or NUL-separated messages)")
    parser.add_argument("--check-version", help="proposed version; FAIL if lower than required")
    parser.add_argument("--validate", help="only validate a version string")
    parser.add_argument("--strict", action="store_true", help="non-conventional commit headers are FAIL")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if args.validate is not None:
            if args.current or args.log or args.check_version:
                raise InputProblem("--validate cannot be combined with --current, --log or --check-version")
            report = run_validate(args.validate)
        else:
            if not args.current or not args.log:
                raise InputProblem("give --current and --log, or --validate VERSION")
            report = run_bump(args.current, args.log, args.check_version, args.strict)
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
