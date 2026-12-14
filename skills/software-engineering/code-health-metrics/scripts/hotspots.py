#!/usr/bin/env python3
"""Rank change hotspots: files that change often AND are complex, from a saved git log.

Usage:
    # 1. in the repository, save the history (this tool never runs git itself):
    git log --since=12.months --no-merges -M --numstat \
        --format='commit %H %ad' --date=short > git-log.txt
    # 2. score the files that still exist in the working tree:
    python3 scripts/hotspots.py --log git-log.txt [--root .] [--top 10]
                                [--max-score 2000] [--exclude 'tests/*'] [--json]

Input: the text of `git log --numstat --format='commit %H ...'`. Each commit starts with a line
`commit <hash> ...` at column 0, followed by numstat rows `<added>TAB<deleted>TAB<path>`.
Binary files show `-` for both counts and are skipped. A rename recorded with -M
(`src/{a.py => b.py}` or `old.py => new.py`) is credited to the new path, and so are the older
rows of the old path below it (the log must be in git's default newest-first order; do not use
--reverse). With --no-renames a rename is a delete plus an add and the history before it is
lost. Paths that git quoted because of core.quotePath (`"caf\\303\\251.py"`) are unquoted. Any other non-blank line (for
example `Author:` from the default format) is invalid input, because it means the log was not
produced with the documented --format.

Per file:
    commits      number of distinct commits in the log that touched the path (change frequency)
    churn        sum of added + deleted lines over those commits
    complexity   indentation-based complexity of the CURRENT file under --root:
                   - drop blank lines and lines that start with a comment marker
                     (#, //, /*, *, */, <!--, --, ;)
                   - expand tabs to --tab-width spaces (default 4)
                   - indent unit = the smallest positive leading width in the file, clamped to 2..8
                   - level(line) = leading_spaces // unit;  complexity = sum of levels
                 max_depth and mean_depth are reported too. This follows the language-neutral
                 indentation proxy CodeScene describes (indentation correlates with branches and
                 loops; tabs translated to spaces; comments and blank lines stripped). It is a proxy:
                 it does not parse code, and a formatter change moves it.
    score        commits x complexity

Rules:
  FAIL hotspot   a file's score is greater than --max-score.
Without --max-score there is nothing to gate: the first line is RESULT: and the exit code is 0.

Files are skipped (and counted in the output) when they no longer exist under --root (deleted or
renamed away), are binary (contain a NUL byte in the first 8 KiB), match an --exclude glob, or
have a path that would leave --root (absolute or `..`).

Exit codes: 0 pass (or RESULT), 1 a FAIL rule fired, 2 invalid input.
Deterministic: standard library only; reads files, never writes them; no git, clock or network.
Sources: CodeScene "Complexity trends" (indentation-based complexity) and "Hotspots"
(https://codescene.io/docs/guides/technical/), git diff-tree/git log --numstat documentation.
"""
from __future__ import annotations

import argparse
import fnmatch
import json
import re
import sys
from pathlib import Path, PurePosixPath

TOOL = "hotspots"
COMMIT_RE = re.compile(r"^commit ([0-9a-f]{7,64})(?:\s|$)")
NUMSTAT_RE = re.compile(r"^(\d+|-)\t(\d+|-)\t(.+)$")
BRACE_RENAME_RE = re.compile(r"^(.*)\{(.*) => (.*)\}(.*)$")
COMMENT_PREFIXES = ("#", "//", "/*", "*", "*/", "<!--", "--", ";")
MAX_FILE_BYTES = 2 * 1024 * 1024


class InvalidInput(Exception):
    pass


def unquote_c_path(path: str) -> str:
    """Undo git's core.quotePath quoting: "a\\303\\251.py" -> 'aé.py'."""
    if not (len(path) >= 2 and path[0] == '"' and path[-1] == '"'):
        return path
    body, out, i = path[1:-1], bytearray(), 0
    simple = {"\\": b"\\", '"': b'"', "t": b"\t", "n": b"\n", "a": b"\a", "b": b"\b",
              "f": b"\f", "r": b"\r", "v": b"\v"}
    while i < len(body):
        ch = body[i]
        if ch == "\\" and i + 1 < len(body):
            nxt = body[i + 1]
            if nxt in "01234567" and re.match(r"[0-7]{3}", body[i + 1:i + 4]):
                out.append(int(body[i + 1:i + 4], 8))
                i += 4
                continue
            if nxt in simple:
                out += simple[nxt]
                i += 2
                continue
        out += ch.encode("utf-8")
        i += 1
    return out.decode("utf-8", errors="replace")


def resolve_rename(path: str) -> str:
    """Credit a -M rename to its new path: 'a/{b => c}/d' -> 'a/c/d', 'x => y' -> 'y'."""
    m = BRACE_RENAME_RE.match(path)
    if m:
        joined = m.group(1) + m.group(3) + m.group(4)
        return re.sub(r"/{2,}", "/", joined).lstrip("/")
    if " => " in path:
        return path.split(" => ", 1)[1]
    return path


def resolve_old_name(path: str) -> str:
    """The pre-rename path of a -M row: 'a/{b => c}/d' -> 'a/b/d', 'x => y' -> 'x'."""
    m = BRACE_RENAME_RE.match(path)
    if m:
        joined = m.group(1) + m.group(2) + m.group(4)
        return re.sub(r"/{2,}", "/", joined).lstrip("/")
    return path.split(" => ", 1)[0]


def parse_log(text: str) -> tuple[dict, int, int]:
    """Return ({path: {"commits": set, "churn": int}}, commit_count, binary_rows)."""
    files: dict[str, dict] = {}
    commits = 0
    binary_rows = 0
    current = None
    aliases: dict[str, str] = {}
    for lineno, raw in enumerate(text.splitlines(), 1):
        line = raw.rstrip("\r")
        if not line.strip():
            continue
        m = COMMIT_RE.match(line)
        if m:
            current = m.group(1)
            commits += 1
            continue
        m = NUMSTAT_RE.match(line)
        if not m:
            raise InvalidInput(
                f"line {lineno}: not a 'commit <hash>' line or a numstat row: {line[:60]!r} "
                "(save the log with --numstat --format='commit %H %ad')")
        if current is None:
            raise InvalidInput(f"line {lineno}: numstat row before any 'commit <hash>' line")
        added, deleted, raw_path = m.groups()
        raw_path = unquote_c_path(raw_path)
        path = resolve_rename(raw_path)
        if path != raw_path:
            # git log lists newest first, so every older row for the old name belongs to the
            # file's current name: follow chains (a -> b -> c) through the alias map.
            old_name = resolve_old_name(raw_path)
            aliases[old_name] = aliases.get(path, path)
        path = aliases.get(path, path)
        if added == "-" or deleted == "-":
            binary_rows += 1
            continue
        entry = files.setdefault(path, {"commits": set(), "churn": 0})
        entry["commits"].add(current)
        entry["churn"] += int(added) + int(deleted)
    if commits == 0:
        raise InvalidInput("the log has no 'commit <hash>' lines (save it with --format='commit %H %ad')")
    return files, commits, binary_rows


def indentation_complexity(text: str, tab_width: int) -> dict:
    widths = []
    for line in text.splitlines():
        expanded = line.expandtabs(tab_width)
        stripped = expanded.strip()
        if not stripped or stripped.startswith(COMMENT_PREFIXES):
            continue
        widths.append(len(expanded) - len(expanded.lstrip(" ")))
    positive = [w for w in widths if w > 0]
    unit = min(max(min(positive), 2), 8) if positive else 4
    levels = [w // unit for w in widths]
    total = sum(levels)
    return {
        "complexity": total,
        "max_depth": max(levels) if levels else 0,
        "mean_depth": round(total / len(levels), 2) if levels else 0.0,
        "lines": len(levels),
        "indent_unit": unit,
    }


def safe_target(root: Path, rel: str) -> Path | None:
    pure = PurePosixPath(rel)
    if pure.is_absolute() or ".." in pure.parts:
        return None
    target = (root / Path(*pure.parts)).resolve()
    try:
        target.relative_to(root)
    except ValueError:
        return None
    return target


def analyse(args) -> dict:
    log_path = Path(args.log)
    if not log_path.is_file():
        raise InvalidInput(f"--log {args.log}: no such file")
    root = Path(args.root).resolve()
    if not root.is_dir():
        raise InvalidInput(f"--root {args.root}: not a directory")
    if args.top < 1:
        raise InvalidInput("--top must be at least 1")
    if args.max_score is not None and args.max_score < 0:
        raise InvalidInput("--max-score must be zero or more")
    if not 1 <= args.tab_width <= 16:
        raise InvalidInput("--tab-width must be between 1 and 16")
    try:
        text = log_path.read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        raise InvalidInput(f"--log {args.log}: {exc}") from exc
    files, commit_count, binary_rows = parse_log(text)

    skipped = {"missing": [], "binary": [], "excluded": [], "outside_root": [], "too_large": []}
    rows = []
    for rel in sorted(files):
        if any(fnmatch.fnmatch(rel, pat) for pat in args.exclude):
            skipped["excluded"].append(rel)
            continue
        target = safe_target(root, rel)
        if target is None:
            skipped["outside_root"].append(rel)
            continue
        if not target.is_file():
            skipped["missing"].append(rel)
            continue
        if target.stat().st_size > MAX_FILE_BYTES:
            skipped["too_large"].append(rel)
            continue
        data = target.read_bytes()
        if b"\x00" in data[:8192]:
            skipped["binary"].append(rel)
            continue
        cx = indentation_complexity(data.decode("utf-8", errors="replace"), args.tab_width)
        n_commits = len(files[rel]["commits"])
        rows.append({
            "path": rel,
            "commits": n_commits,
            "churn": files[rel]["churn"],
            **cx,
            "score": n_commits * cx["complexity"],
        })
    rows.sort(key=lambda r: (-r["score"], -r["commits"], r["path"]))
    for rank, row in enumerate(rows, 1):
        row["rank"] = rank

    findings = []
    if args.max_score is not None:
        for row in rows:
            if row["score"] > args.max_score:
                findings.append({
                    "rule": "hotspot", "severity": "FAIL", "path": row["path"],
                    "message": (f"{row['path']}: score {row['score']} > {args.max_score} "
                                f"({plural(row['commits'], 'commit')} x complexity {row['complexity']}, "
                                f"max depth {row['max_depth']})"),
                })
    gated = args.max_score is not None
    ok = not findings
    return {
        "schema_version": 1,
        "tool": TOOL,
        "ok": ok,
        "verdict": ("PASS" if ok else "FAIL") if gated else "RESULT",
        "log_commits": commit_count,
        "files_in_log": len(files),
        "binary_rows": binary_rows,
        "scored": len(rows),
        "max_score": args.max_score,
        "top": rows[:args.top],
        "findings": findings,
        "skipped": {k: v for k, v in skipped.items() if v},
    }


def plural(n: int, word: str) -> str:
    return f"{n} {word}{'' if n == 1 else 's'}"


def render(report: dict) -> str:
    top = report["top"]
    lead = (f"{top[0]['path']} score {top[0]['score']} "
            f"({plural(top[0]['commits'], 'commit')} x complexity {top[0]['complexity']})") if top else "none"
    head = (f"{plural(report['scored'], 'file')} scored from {plural(report['log_commits'], 'commit')}; "
            f"top hotspot {lead}")
    if report["verdict"] == "RESULT":
        first = f"RESULT: {head}"
    elif report["verdict"] == "PASS":
        first = f"PASS: no file over --max-score {report['max_score']}; {head}"
    else:
        first = (f"FAIL: {len(report['findings'])} of {report['scored']} files over "
                 f"--max-score {report['max_score']}; top hotspot {lead}")
    lines = [first, ""]
    lines.append(f"{'rank':>4}  {'score':>7}  {'commits':>7}  {'churn':>6}  {'cmplx':>6}  "
                 f"{'depth':>5}  {'lines':>5}  path")
    for r in top:
        lines.append(f"{r['rank']:>4}  {r['score']:>7}  {r['commits']:>7}  {r['churn']:>6}  "
                     f"{r['complexity']:>6}  {r['max_depth']:>5}  {r['lines']:>5}  {r['path']}")
    if report["scored"] > len(top):
        lines.append(f"      ... {report['scored'] - len(top)} more (raise --top to see them)")
    if report["findings"]:
        lines.append("")
        for f in report["findings"]:
            lines.append(f"[{f['severity']}] {f['rule']}: {f['message']}")
    notes = []
    if report["binary_rows"]:
        notes.append(f"{report['binary_rows']} binary numstat rows ignored")
    labels = {"missing": "not in the tree (deleted or renamed)", "binary": "binary",
              "excluded": "excluded", "outside_root": "path outside --root", "too_large": "over 2 MiB"}
    for key, paths in report["skipped"].items():
        shown = ", ".join(paths[:5]) + (" ..." if len(paths) > 5 else "")
        notes.append(f"skipped {len(paths)} {labels[key]}: {shown}")
    if notes:
        lines.append("")
        lines.extend(f"note: {n}" for n in notes)
    return "\n".join(lines)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument("--log", required=True, help="saved output of git log --numstat --format='commit %%H %%ad'")
    parser.add_argument("--root", default=".", help="working tree the log came from (default .)")
    parser.add_argument("--top", type=int, default=10, help="rows to print (default 10)")
    parser.add_argument("--max-score", type=int, default=None, help="FAIL when a file's score is above this")
    parser.add_argument("--exclude", action="append", default=[], metavar="GLOB",
                        help="skip paths matching this glob (repeatable), e.g. 'tests/*'")
    parser.add_argument("--tab-width", type=int, default=4, help="spaces per tab (default 4)")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return 2 if exc.code else 0
    try:
        report = analyse(args)
    except InvalidInput as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"error: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2, sort_keys=True) if args.json else render(report))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
