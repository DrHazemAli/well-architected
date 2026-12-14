#!/usr/bin/env python3
"""Check error responses against RFC 9457 Problem Details, or scan source for swallowed exceptions.

Usage:
    python3 scripts/error_contract.py problems SAMPLES.yaml [--require MEMBER ...] [--json]
    python3 scripts/error_contract.py scan PATH [PATH ...] [--marker TEXT] [--json]

problems: input is a YAML (or JSON) file of captured error responses:

    samples:
      - name: order not found               # label for the report
        http_status: 404                    # status line of the HTTP response
        content_type: application/problem+json
        body:                               # the JSON body (a mapping), or body_text: '<raw JSON>'
          type: https://errors.example.com/order-not-found
          title: Order not found
          status: 404
          detail: Order 1234 does not exist or is not visible to you.
          instance: /orders/1234

  Rules from RFC 9457 (FAIL makes the exit code 1; WARN does not):
    FAIL media-type        the media type is not application/problem+json (parameters such as
                           charset are ignored). XML problem details are out of scope.
    FAIL body              the body is not a JSON object (or body_text is not valid JSON).
    FAIL member-type       type, title, detail or instance is not a string, or status is not an
                           integer (RFC 9457: consumers MUST ignore a member of the wrong type, so
                           the client silently loses it).
    FAIL status-mismatch   body status differs from the HTTP status ("MUST use the same status code
                           in the actual HTTP response").
    FAIL uri-reference     type or instance holds characters a URI reference cannot contain
                           (whitespace, quotes, < > { } | \\ ^ `, or % not followed by two hex digits).
    FAIL leak              a string anywhere in the body looks like a stack trace or internal error
                           (Python traceback, Java/.NET/Node stack frame, SQLSTATE, ORA- code).
                           RFC 9457: problem details "are not a debugging tool for the underlying
                           implementation"; generators should avoid exposing stack dumps.
    FAIL required          a member named with --require is missing (your API's own contract).
    WARN type-relative     type is not an absolute URI; RFC 9457 recommends absolute URIs.
    WARN about-blank-title type is absent or about:blank and title is not the HTTP status phrase
                           (the title SHOULD equal the recommended phrase; it MAY be localized).
                           Phrases: IANA HTTP Status Code Registry, 4xx and 5xx.
    WARN extension-name    an extension member name does not start with a letter, uses characters
                           other than letters, digits and "_", or is shorter than three characters.
    WARN non-error-status  http_status below 400 (problem details fit 4xx and 5xx most naturally).

scan: reads source files as text and reports exception handlers that do nothing:
    FAIL empty-catch       catch block with no code (comments only counts as empty, as in CWE-1069's
                           example): .java .kt .cs .js .jsx .ts .tsx .mjs .cjs .php
    FAIL promise-swallow   .catch(() => {}), .catch(() => null|undefined|void 0), .catch(function () {})
    FAIL except-pass       Python except clause whose body is only pass or ...
    FAIL empty-err-check   Go `if err != nil { }` with an empty body
    WARN bare-except       Python `except:` that does not re-raise (catches SystemExit and
                           KeyboardInterrupt too)
    WARN discarded-error   Go `_ = err` (an explicit discard)
  A handler whose comment contains the marker (default "allow-swallow", e.g.
  `// allow-swallow: best-effort cache warm-up`) is listed as allowed instead of reported.
  Skipped directories: .git, node_modules, vendor, dist, build, bin, obj, out, target, .venv,
  venv, __pycache__.
  Limits: text heuristics, not a parser. It does not see handlers that log and continue, rethrow a
  less specific error, or return a default value; comments and simple string literals are masked
  before matching, but regex literals, raw strings and heredocs are not; Python bodies are judged by indentation; Go errors discarded with `v, _ :=`
  are not detected because the tool cannot know which return value is the error.

Exit codes: 0 no FAIL findings, 1 at least one FAIL, 2 invalid input.
Deterministic: standard library plus PyYAML for YAML input; files and findings sorted; no clock,
randomness or network. Source files are read as text, never imported or executed.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

TOOL = "error-contract"
PROBLEM_MEDIA_TYPE = "application/problem+json"
STANDARD_MEMBERS = {"type": str, "title": str, "detail": str, "instance": str, "status": int}
# IANA HTTP Status Code Registry descriptions for 4xx and 5xx (418 "(Unused)" and obsoleted 510 left out).
STATUS_PHRASES = {
    400: "Bad Request", 401: "Unauthorized", 402: "Payment Required", 403: "Forbidden", 404: "Not Found",
    405: "Method Not Allowed", 406: "Not Acceptable", 407: "Proxy Authentication Required",
    408: "Request Timeout", 409: "Conflict", 410: "Gone", 411: "Length Required", 412: "Precondition Failed",
    413: "Content Too Large", 414: "URI Too Long", 415: "Unsupported Media Type", 416: "Range Not Satisfiable",
    417: "Expectation Failed", 421: "Misdirected Request", 422: "Unprocessable Content", 423: "Locked",
    424: "Failed Dependency", 425: "Too Early", 426: "Upgrade Required", 428: "Precondition Required",
    429: "Too Many Requests", 431: "Request Header Fields Too Large", 451: "Unavailable For Legal Reasons",
    500: "Internal Server Error", 501: "Not Implemented", 502: "Bad Gateway", 503: "Service Unavailable",
    504: "Gateway Timeout", 505: "HTTP Version Not Supported", 506: "Variant Also Negotiates",
    507: "Insufficient Storage", 508: "Loop Detected", 511: "Network Authentication Required",
}
URI_REF = re.compile(r"^(?:[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=]|%[0-9A-Fa-f]{2})*$")
ABSOLUTE_URI = re.compile(r"^[A-Za-z][A-Za-z0-9+.\-]*:")
EXTENSION_NAME = re.compile(r"^[A-Za-z][A-Za-z0-9_]{2,}$")
LEAK_PATTERNS = [
    ("python traceback", re.compile(r"Traceback \(most recent call last\)")),
    ("java stack frame", re.compile(r"\bat [\w$.]+\([\w$]+\.(?:java|kt):\d+\)")),
    (".NET stack frame", re.compile(r"\bat [\w.`<>]+\(.*\) in .+:line \d+")),
    ("node stack frame", re.compile(r"\bat .+ \(.+\.(?:js|mjs|cjs|ts):\d+:\d+\)")),
    ("SQLSTATE", re.compile(r"SQLSTATE\[?\w")),
    ("Oracle error code", re.compile(r"\bORA-\d{5}\b")),
]
SKIP_DIRS = {".git", "node_modules", "vendor", "dist", "build", "bin", "obj", "out", "target", ".venv",
             "venv", "__pycache__"}
C_LIKE = {".java", ".kt", ".cs", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".php"}
JS_LIKE = {".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs"}
CATCH_RE = re.compile(r"\bcatch\b\s*(?:\((?:[^()]|\([^()]*\))*\)\s*)?(?:when\s*\((?:[^()]|\([^()]*\))*\)\s*)?\{")
PROMISE_RES = [
    re.compile(r"\.catch\(\s*(?:async\s*)?(?:\(\s*[\w$]*\s*(?::\s*[\w$]+)?\s*\)|[\w$]+)\s*=>\s*(?:\{\s*\}|undefined|null|void\s+0)\s*\)"),
    re.compile(r"\.catch\(\s*(?:async\s+)?function\s*[\w$]*\s*\([^)]*\)\s*\{\s*\}\s*\)"),
]
GO_ERR_IF = re.compile(r"\bif\s+[\w.]*[eE]rr\w*\s*!=\s*nil\s*\{")
GO_DISCARD = re.compile(r"^\s*_\s*=\s*[\w.]*[eE]rr\w*\s*(?://.*)?$")
PY_EXCEPT = re.compile(r"^(\s*)except\b([^:]*):(.*)$")


class InputProblem(Exception):
    pass


def load(path: Path) -> dict:
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
    if path.suffix.lower() == ".json":
        try:
            data = json.loads(text)
        except json.JSONDecodeError as exc:
            raise InputProblem(f"{path} is not valid JSON: {exc}") from exc
    else:
        try:
            import yaml  # PyYAML, only needed for YAML input
        except ImportError as exc:
            raise InputProblem("PyYAML is required for YAML input: pip install pyyaml") from exc
        try:
            data = yaml.safe_load(text)
        except yaml.YAMLError as exc:
            raise InputProblem(f"{path} is not valid YAML: {exc}") from exc
    if not isinstance(data, dict):
        raise InputProblem("the file must contain a mapping with a 'samples' list")
    return data


# ----------------------------------------------------------------------------- problems

def strings_in(value, path: str = "") -> list[tuple[str, str]]:
    if isinstance(value, str):
        return [(path or "(body)", value)]
    if isinstance(value, dict):
        out = []
        for key in sorted(value, key=str):
            out.extend(strings_in(value[key], f"{path}.{key}" if path else str(key)))
        return out
    if isinstance(value, list):
        out = []
        for i, item in enumerate(value):
            out.extend(strings_in(item, f"{path}[{i}]"))
        return out
    return []


def check_sample(sample: dict, index: int, required: list[str]) -> tuple[str, list[dict]]:
    label = f"samples[{index}]"
    if not isinstance(sample, dict):
        raise InputProblem(f"{label} must be a mapping")
    name = str(sample.get("name") or label)
    http_status = sample.get("http_status")
    if isinstance(http_status, bool) or not isinstance(http_status, int) or not 100 <= http_status <= 599:
        raise InputProblem(f"{label}.http_status must be an integer from 100 to 599")
    if "body" in sample and "body_text" in sample:
        raise InputProblem(f"{label}: give body or body_text, not both")
    findings = []

    def add(severity: str, rule: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "sample": name, "message": message})

    content_type = sample.get("content_type")
    media = content_type.split(";")[0].strip().lower() if isinstance(content_type, str) else None
    if media != PROBLEM_MEDIA_TYPE:
        add("FAIL", "media-type", f"Content-Type is {content_type!r}; use {PROBLEM_MEDIA_TYPE}")
    if http_status < 400:
        add("WARN", "non-error-status", f"HTTP {http_status} with a problem body; problem details fit 4xx and 5xx")

    if "body_text" in sample:
        raw = sample["body_text"]
        if not isinstance(raw, str):
            raise InputProblem(f"{label}.body_text must be a string")
        try:
            body = json.loads(raw)
        except json.JSONDecodeError as exc:
            add("FAIL", "body", f"body is not valid JSON: {exc.msg}")
            return name, findings
    else:
        body = sample.get("body")
    if not isinstance(body, dict):
        add("FAIL", "body", f"body must be a JSON object, got {type(body).__name__}")
        return name, findings

    for member, kind in STANDARD_MEMBERS.items():
        if member not in body:
            continue
        value = body[member]
        if kind is int:
            bad = isinstance(value, bool) or not isinstance(value, int)
        else:
            bad = not isinstance(value, str)
        if bad:
            add("FAIL", "member-type", f"'{member}' must be a JSON {'number (integer)' if kind is int else 'string'}, "
                f"got {json.dumps(value)}; clients must ignore it")
    status = body.get("status")
    if isinstance(status, int) and not isinstance(status, bool) and status != http_status:
        add("FAIL", "status-mismatch", f"body status {status} differs from HTTP status {http_status}")
    for member in ("type", "instance"):
        value = body.get(member)
        if isinstance(value, str) and not URI_REF.match(value):
            add("FAIL", "uri-reference", f"'{member}' is not a valid URI reference: {value!r}")
    type_value = body.get("type")
    if isinstance(type_value, str) and URI_REF.match(type_value) and not ABSOLUTE_URI.match(type_value):
        add("WARN", "type-relative", f"'type' {type_value!r} is relative; RFC 9457 recommends an absolute URI")
    if (type_value is None or type_value == "about:blank") and isinstance(body.get("title"), str):
        phrase = STATUS_PHRASES.get(http_status)
        if phrase and body["title"] != phrase:
            add("WARN", "about-blank-title",
                f"type is about:blank, so title should be the status phrase {phrase!r}, not {body['title']!r} "
                "(unless localized); or give the problem its own type URI")
    for member in sorted(set(body) - set(STANDARD_MEMBERS), key=str):
        if not EXTENSION_NAME.match(str(member)):
            add("WARN", "extension-name", f"extension member {member!r}: start with a letter, use letters, digits "
                "and _, and three or more characters")
    for path, text in strings_in(body):
        for label_, rx in LEAK_PATTERNS:
            if rx.search(text):
                add("FAIL", "leak", f"'{path}' contains a {label_}; keep internals in logs, return an instance id instead")
                break
    for member in required:
        if member not in body:
            add("FAIL", "required", f"'{member}' is required by --require but missing")
    return name, findings


def run_problems(path: Path, required: list[str]) -> dict:
    data = load(path)
    samples = data.get("samples")
    if not isinstance(samples, list) or not samples:
        raise InputProblem("'samples' must be a non-empty list")
    findings, names = [], []
    for index, sample in enumerate(samples, 1):
        name, found = check_sample(sample, index, required)
        names.append(name)
        findings.extend(found)
    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (order[f["severity"]], f["rule"], f["sample"], f["message"]))
    failing = sorted({f["sample"] for f in findings if f["severity"] == "FAIL"})
    return {"schema_version": 1, "tool": TOOL, "mode": "problems", "ok": not failing,
            "samples": len(names), "failing_samples": failing, "required": required, "findings": findings}


# ----------------------------------------------------------------------------- scan

def block_body(text: str, start: int, ext: str) -> tuple[bool, str, int]:
    """From the index after an opening brace, return (is_empty, comment_text, index_after_closing_brace)."""
    depth, i, code, comments = 1, start, [], []
    n = len(text)
    while i < n:
        ch = text[i]
        if text.startswith("//", i) or (ext == ".php" and ch == "#" and not text.startswith("#[", i)):
            end = text.find("\n", i)
            end = n if end == -1 else end
            comments.append(text[i:end])
            i = end
            continue
        if text.startswith("/*", i):
            end = text.find("*/", i + 2)
            end = n if end == -1 else end + 2
            comments.append(text[i:end])
            i = end
            continue
        if ch in "\"'`":
            j = i + 1
            while j < n and text[j] != ch:
                j += 2 if text[j] == "\\" else 1
            code.append(text[i:j + 1])
            i = j + 1
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return not "".join(code).strip(), " ".join(comments), i + 1
        code.append(ch)
        i += 1
    return False, " ".join(comments), n


def mask(text: str, ext: str) -> str:
    """Blank out comments and string literals (keeping length and newlines) so patterns only match code."""
    out, i, n = list(text), 0, len(text)

    def blank(a: int, b: int) -> None:
        for k in range(a, min(b, n)):
            if out[k] != "\n":
                out[k] = " "

    while i < n:
        if text.startswith("//", i) or (ext == ".php" and text[i] == "#" and not text.startswith("#[", i)):
            end = text.find("\n", i)
            end = n if end == -1 else end
            blank(i, end)
            i = end
        elif text.startswith("/*", i):
            end = text.find("*/", i + 2)
            end = n if end == -1 else end + 2
            blank(i, end)
            i = end
        elif text[i] in "\"'`":
            quote, j = text[i], i + 1
            while j < n and text[j] != quote and (quote == "`" or text[j] != "\n"):
                j += 2 if text[j] == "\\" else 1
            blank(i + 1, j)
            i = j + 1
        else:
            i += 1
    return "".join(out)


def line_of(text: str, index: int) -> int:
    return text.count("\n", 0, index) + 1


def scan_c_like(text: str, ext: str, marker: str) -> list[tuple[int, str, str, bool]]:
    hits = []
    code = mask(text, ext)
    for match in CATCH_RE.finditer(code):
        empty, comments, _ = block_body(text, match.end(), ext)
        if empty:
            hits.append((line_of(text, match.start()), "FAIL", "empty-catch", marker in comments))
    if ext in JS_LIKE:
        for rx in PROMISE_RES:
            for match in rx.finditer(code):
                rest = text[match.end(): text.find("\n", match.end()) if "\n" in text[match.end():] else len(text)]
                hits.append((line_of(text, match.start()), "FAIL", "promise-swallow", marker in rest))
    return hits


def scan_go(text: str, marker: str) -> list[tuple[int, str, str, bool]]:
    hits = []
    for match in GO_ERR_IF.finditer(mask(text, ".go")):
        empty, comments, _ = block_body(text, match.end(), ".go")
        if empty:
            hits.append((line_of(text, match.start()), "FAIL", "empty-err-check", marker in comments))
    for no, line in enumerate(text.splitlines(), 1):
        if GO_DISCARD.match(line):
            hits.append((no, "WARN", "discarded-error", marker in line))
    return hits


def scan_python(text: str, marker: str) -> list[tuple[int, str, str, bool]]:
    hits = []
    lines = text.splitlines()
    for idx, line in enumerate(lines):
        m = PY_EXCEPT.match(line)
        if not m:
            continue
        indent, clause, rest = len(m.group(1).expandtabs()), m.group(2).strip(), m.group(3)
        comments = []
        inline = rest.split("#", 1)
        if len(inline) == 2:
            comments.append(inline[1])
        inline_code = inline[0].strip()
        body = []
        if inline_code:
            body = [inline_code]
        else:
            for nxt in lines[idx + 1:]:
                stripped = nxt.strip()
                if not stripped:
                    continue
                if len(nxt.expandtabs()) - len(nxt.expandtabs().lstrip()) <= indent:
                    break
                if stripped.startswith("#"):
                    comments.append(stripped)
                    continue
                code, _, comment = stripped.partition("#")
                if comment:
                    comments.append(comment)
                body.append(code.strip())
        allowed = any(marker in c for c in comments)
        if body and all(stmt in ("pass", "...") for stmt in body):
            hits.append((idx + 1, "FAIL", "except-pass", allowed))
        elif clause == "" and not any(re.match(r"raise\b", stmt) for stmt in body):
            hits.append((idx + 1, "WARN", "bare-except", allowed))
    return hits


def iter_sources(paths: list[Path]) -> list[tuple[Path, str]]:
    files = []
    for root in paths:
        if not root.exists():
            raise InputProblem(f"{root} does not exist")
        if root.is_file():
            files.append((root, root.name))
            continue
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
            for fn in sorted(filenames):
                full = Path(dirpath) / fn
                files.append((full, full.relative_to(root).as_posix()))
    return sorted(files, key=lambda x: (x[1], str(x[0])))


def run_scan(paths: list[Path], marker: str) -> dict:
    findings, allowed, scanned = [], [], 0
    for full, rel in iter_sources(paths):
        ext = full.suffix.lower()
        if ext not in C_LIKE and ext not in (".py", ".go"):
            continue
        scanned += 1
        try:
            text = full.read_text(encoding="utf-8", errors="replace")
        except OSError as exc:
            raise InputProblem(f"cannot read {full}: {exc.strerror}") from exc
        if ext == ".py":
            hits = scan_python(text, marker)
        elif ext == ".go":
            hits = scan_go(text, marker)
        else:
            hits = scan_c_like(text, ext, marker)
        source_lines = text.splitlines()
        for no, severity, rule, is_allowed in hits:
            entry = {"severity": severity, "rule": rule, "file": rel, "line": no,
                     "code": source_lines[no - 1].strip()[:160] if no - 1 < len(source_lines) else ""}
            (allowed if is_allowed else findings).append(entry)
    key = lambda f: (f["file"], f["line"], f["rule"])
    findings.sort(key=key)
    allowed.sort(key=key)
    return {"schema_version": 1, "tool": TOOL, "mode": "scan",
            "ok": not any(f["severity"] == "FAIL" for f in findings),
            "files_scanned": scanned, "marker": marker, "findings": findings, "allowed": allowed}


# ----------------------------------------------------------------------------- output

def render_problems(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    verdict = "PASS" if report["ok"] else "FAIL"
    lines = [f"{verdict}: {report['samples'] - len(report['failing_samples'])} of {report['samples']} samples "
             f"conform to RFC 9457 ({fails} fail, {warns} warn)"]
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['sample']}: {f['message']}")
    return "\n".join(lines)


def render_scan(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    verdict = "PASS" if report["ok"] else "FAIL"
    lines = [f"{verdict}: {fails} swallowed exception(s), {warns} warning(s) in {report['files_scanned']} file(s); "
             f"{len(report['allowed'])} allowed by '{report['marker']}'"]
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['file']}:{f['line']}: {f['code']}")
    for f in report["allowed"]:
        lines.append(f"[ALLOWED] {f['rule']}: {f['file']}:{f['line']}: {f['code']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="mode", required=True)
    p = sub.add_parser("problems", help="check captured error responses against RFC 9457")
    p.add_argument("samples", type=Path)
    p.add_argument("--require", action="append", default=[], metavar="MEMBER",
                   help="member every problem body must carry (repeatable), e.g. type, instance, traceId")
    p.add_argument("--json", action="store_true", help="print a JSON report")
    s = sub.add_parser("scan", help="scan source for swallowed exceptions")
    s.add_argument("paths", type=Path, nargs="+")
    s.add_argument("--marker", default="allow-swallow", help="comment text that marks an intentional empty handler")
    s.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if args.mode == "problems":
            report = run_problems(args.samples, sorted(set(args.require)))
            text = render_problems(report)
        else:
            if not args.marker.strip():
                raise InputProblem("--marker must not be empty")
            report = run_scan(args.paths, args.marker)
            text = render_scan(report)
    except InputProblem as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2, sort_keys=True) if args.json else text)
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
