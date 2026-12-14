#!/usr/bin/env python3
"""Scan source files for common injection sinks without executing them.

Usage:
    python3 scripts/injection_scan.py PATH [PATH ...] [--strict] [--json]

    PATH is a source file or a directory. Supported extensions:
        .py .pyw .js .jsx .ts .tsx .mjs .cjs .java .cs .php .go .c .h .rb
    --strict   treat WARN findings as failures (exit 1).
    --json     print one JSON object with schema_version, tool and ok.
    --report   print RESULT and exit 0 even when findings exist.

Rules:
    * Match source text line by line; comments are removed before matching.
    * Report file, line, rule and a short message; never echo the source line.
    * A suppression comment must carry a reason:
          injection-scan: allow <rule> reason=<why this is safe>
      The comment may be on the same line or on the line above the finding.
      A reason-free allow is itself a FAIL and does not suppress the rule.
    * Only standard-library modules are used. No clock, network or randomness;
      the same input always produces the same output.

Exit codes:
    0  PASS, or RESULT with --report
    1  FAIL: at least one failure, or a warning under --strict
    2  invalid input: missing path, unsupported extension or unreadable file
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path

TOOL = "injection-scan"
SCHEMA_VERSION = 1

SUPPORTED: dict[str, str] = {
    ".py": "python",
    ".pyw": "python",
    ".js": "javascript",
    ".jsx": "javascript",
    ".ts": "javascript",
    ".tsx": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".java": "java",
    ".cs": "csharp",
    ".php": "php",
    ".go": "go",
    ".c": "c",
    ".h": "c",
    ".rb": "ruby",
}

SUPPRESS_RE = re.compile(
    r"(?:#|//|/\*)\s*injection-scan:\s*allow\s+([a-z0-9-]+)"
    r"(?:\s+reason=(.*?))?(?:\s*\*/)?\s*$"
)


class InputProblem(Exception):
    """A path or source file cannot be scanned."""


@dataclass(frozen=True)
class Rule:
    rule: str
    severity: str
    cwe: str
    message: str
    langs: tuple[str, ...]
    patterns: tuple[str, ...]


@dataclass(frozen=True)
class Finding:
    file: str
    line: int
    rule: str
    severity: str
    message: str
    cwe: str


RULES: tuple[Rule, ...] = (
    Rule(
        "sql-injection",
        "FAIL",
        "CWE-89",
        "SQL text is built from non-constant input",
        ("python",),
        (
            r"\b(?:execute|executemany)\s*\([^)]*(?:\+|f[\"']|\.format\s*\()",
            r"\b(?:execute|executemany)\s*\([^)]*[\"']\s*%\s*[A-Za-z_(]",
        ),
    ),
    Rule(
        "sql-injection",
        "FAIL",
        "CWE-89",
        "SQL text is built from non-constant input",
        ("javascript",),
        (r"\b(?:query|execute|raw)\s*\([^)]*(?:\+|\$\{)",),
    ),
    Rule(
        "sql-injection",
        "FAIL",
        "CWE-89",
        "SQL text is built from non-constant input",
        ("java",),
        (r"\b(?:execute|executeQuery|executeUpdate|prepareStatement)\s*\([^)]*(?:\+|String\.format)",),
    ),
    Rule(
        "sql-injection",
        "FAIL",
        "CWE-89",
        "SQL text is built from non-constant input",
        ("csharp",),
        (r"\b(?:SqlCommand|ExecuteNonQuery|ExecuteReader|ExecuteScalar)\s*\([^)]*(?:\+|\$\")",),
    ),
    Rule(
        "sql-injection",
        "FAIL",
        "CWE-89",
        "SQL text is built from non-constant input",
        ("php",),
        (r"(?:->query|->exec|mysqli_query)\s*\([^)]*[\"']\s*\.\s*\$",),
    ),
    Rule(
        "sql-injection",
        "FAIL",
        "CWE-89",
        "SQL text is built from non-constant input",
        ("go",),
        (r"\b(?:Query|QueryRow|Exec)\s*\([^)]*(?:\+|Sprintf)",),
    ),
    Rule(
        "sql-injection",
        "FAIL",
        "CWE-89",
        "SQL text is built from content passed to the database",
        ("c",),
        (r"\b(?:sprintf|snprintf)\s*\([^;]*(?:SELECT|INSERT|UPDATE|DELETE)",),
    ),
    Rule(
        "sql-injection",
        "FAIL",
        "CWE-89",
        "SQL text is built from non-constant input",
        ("ruby",),
        (r"\b(?:where|execute|find_by_sql)\s*\([^)]*(?:#\{|\+)",),
    ),
    Rule(
        "shell-injection",
        "FAIL",
        "CWE-78",
        "a shell command is built from non-constant input",
        ("python",),
        (
            r"\b(?:os\.system|os\.popen|commands\.getoutput)\s*\(",
            r"\bsubprocess\.(?:run|call|Popen|check_output|check_call)\s*\([^)]*(?:shell\s*=\s*True|f[\"']|\+)",
        ),
    ),
    Rule(
        "shell-injection",
        "FAIL",
        "CWE-78",
        "a shell command is built from non-constant input",
        ("javascript",),
        (
            r"(?<![\w.])(?:exec|execSync|spawn|spawnSync)\s*\([^)]*(?:\+|\$\{)",
            r"\bchild_process\.(?:exec|execSync|spawn|spawnSync)\s*\([^)]*(?:\+|\$\{)",
            r"\)\.(?:exec|execSync)\s*\([^)]*(?:\+|\$\{)",
            r"\bshell\s*:\s*true",
        ),
    ),
    Rule(
        "shell-injection",
        "FAIL",
        "CWE-78",
        "a shell command is built from non-constant input",
        ("java",),
        (r"\bRuntime\.getRuntime\(\)\.exec\s*\([^)]*\+",),
    ),
    Rule(
        "shell-injection",
        "FAIL",
        "CWE-78",
        "a shell command is built from non-constant input",
        ("csharp",),
        (r"\bProcess\.Start\s*\([^)]*(?:\+|\$\")", r"\bArguments\s*=\s*[^;]*(?:\+|\$\")"),
    ),
    Rule(
        "shell-injection",
        "FAIL",
        "CWE-78",
        "a shell command is built from non-constant input",
        ("php",),
        (
            r"\b(?:shell_exec|system|passthru|popen)\s*\(",
            r"(?<![>:\w])exec\s*\(",
        ),
    ),
    Rule(
        "shell-injection",
        "FAIL",
        "CWE-78",
        "a shell command is built from non-constant input",
        ("go",),
        (r"\bexec\.Command\s*\([^)]*(?:\"(?:sh|bash)\"|Sprintf|\+)",),
    ),
    Rule(
        "shell-injection",
        "FAIL",
        "CWE-78",
        "a shell command is built from non-constant input",
        ("c",),
        (r"\b(?:system|popen)\s*\([^)]*(?:sprintf|\+|%s)",),
    ),
    Rule(
        "shell-injection",
        "FAIL",
        "CWE-78",
        "a shell command is built from non-constant input",
        ("ruby",),
        (r"\b(?:system|exec|spawn)\s*\([^)]*(?:#\{|\+)", r"\x60[^\x60]*#\{"),
    ),
    Rule(
        "deserialization",
        "FAIL",
        "CWE-502",
        "untrusted data reaches a native deserializer",
        ("python",),
        (r"\b(?:pickle|cPickle|dill|marshal)\.loads?\s*\(", r"\byaml\.load\s*\("),
    ),
    Rule(
        "deserialization",
        "FAIL",
        "CWE-502",
        "untrusted data reaches a native deserializer",
        ("javascript",),
        (r"\bunserialize\s*\(",),
    ),
    Rule(
        "deserialization",
        "FAIL",
        "CWE-502",
        "untrusted data reaches a native deserializer",
        ("java",),
        (r"\bObjectInputStream\b", r"\breadObject\s*\(", r"\bXMLDecoder\b"),
    ),
    Rule(
        "deserialization",
        "FAIL",
        "CWE-502",
        "untrusted data reaches a native deserializer",
        ("csharp",),
        (r"\b(?:BinaryFormatter|LosFormatter)\b", r"\bTypeNameHandling\s*=\s*TypeNameHandling\.All"),
    ),
    Rule(
        "deserialization",
        "FAIL",
        "CWE-502",
        "untrusted data reaches a native deserializer",
        ("php",),
        (r"\bunserialize\s*\(",),
    ),
    Rule(
        "deserialization",
        "FAIL",
        "CWE-502",
        "untrusted data reaches a native decoder",
        ("go",),
        (r"\bgob\.NewDecoder\s*\(",),
    ),
    Rule(
        "deserialization",
        "FAIL",
        "CWE-502",
        "untrusted data reaches a native deserializer",
        ("ruby",),
        (r"\bMarshal\.load\s*\(", r"\bYAML\.load\s*\("),
    ),
    Rule(
        "xss",
        "FAIL",
        "CWE-79",
        "untrusted data reaches an HTML sink",
        ("javascript",),
        (r"dangerouslySetInnerHTML", r"document\.write\s*\(", r"insertAdjacentHTML\s*\(", r"\.outerHTML\s*="),
    ),
    Rule(
        "html-sink",
        "WARN",
        "CWE-79",
        "HTML is assigned directly; confirm the value is sanitized",
        ("javascript",),
        (r"\.innerHTML\s*=",),
    ),
    Rule(
        "xss",
        "FAIL",
        "CWE-79",
        "untrusted data reaches an HTML sink",
        ("python",),
        (r"\brender_template_string\s*\(", r"\bMarkup\s*\("),
    ),
    Rule(
        "xss",
        "FAIL",
        "CWE-79",
        "untrusted data reaches an HTML sink",
        ("java",),
        (r"getWriter\(\)\.(?:print|write)\s*\([^)]*(?:\+|getParameter)",),
    ),
    Rule(
        "xss",
        "FAIL",
        "CWE-79",
        "untrusted data reaches an HTML sink",
        ("csharp",),
        (r"\bHtml\.Raw\s*\(", r"\bResponse\.Write\s*\([^)]*(?:\+|Request)"),
    ),
    Rule(
        "xss",
        "FAIL",
        "CWE-79",
        "untrusted data reaches an HTML sink",
        ("php",),
        (r"\becho\s+\$_", r"\bprint\s+\$_", r"\becho\s+[^;]*\.\s*\$_"),
    ),
    Rule(
        "xss",
        "FAIL",
        "CWE-79",
        "untrusted data reaches an HTML sink",
        ("go",),
        (r"\btemplate\.HTML\s*\(",),
    ),
    Rule(
        "xss",
        "FAIL",
        "CWE-79",
        "untrusted data reaches an HTML sink",
        ("ruby",),
        (r"\braw\s*\(", r"\.html_safe\b"),
    ),
    Rule(
        "memory-safety",
        "FAIL",
        "CWE-120/CWE-125/CWE-787",
        "unbounded C copy can read or write past a buffer bound",
        ("c",),
        (r"\b(?:gets|strcpy|strcat|sprintf|vsprintf)\s*\(", r"\bscanf\s*\(\s*\"%s\""),
    ),
    Rule(
        "unchecked-copy",
        "WARN",
        "CWE-787",
        "copy length is not shown to be bounded; verify the destination",
        ("c",),
        (r"\b(?:memcpy|memmove)\s*\(",),
    ),
    Rule(
        "code-injection",
        "FAIL",
        "CWE-94",
        "untrusted data reaches a code evaluator",
        ("python",),
        (r"(?<!\.)\b(?:eval|exec)\s*\(",),
    ),
    Rule(
        "code-injection",
        "FAIL",
        "CWE-94",
        "untrusted data reaches a code evaluator",
        ("javascript",),
        (r"(?<!\.)\beval\s*\(", r"\bnew\s+Function\s*\(", r"\bsetTimeout\s*\(\s*[\"']"),
    ),
    Rule(
        "code-injection",
        "FAIL",
        "CWE-94",
        "untrusted data reaches a code evaluator",
        ("java",),
        (r"\bScriptEngine\b.*\.eval\s*\(",),
    ),
    Rule(
        "code-injection",
        "FAIL",
        "CWE-94",
        "untrusted data reaches a code evaluator",
        ("csharp",),
        (r"\bCSharpScript\.EvaluateAsync\s*\(",),
    ),
    Rule(
        "code-injection",
        "FAIL",
        "CWE-94",
        "untrusted data reaches a code evaluator",
        ("php",),
        (r"\beval\s*\(", r"\bassert\s*\(\s*\$"),
    ),
    Rule(
        "code-injection",
        "FAIL",
        "CWE-94",
        "untrusted data reaches a code evaluator",
        ("ruby",),
        (r"(?<!\.)\beval\s*\(", r"\binstance_eval\s*\("),
    ),
    Rule(
        "template-injection",
        "FAIL",
        "CWE-1336",
        "untrusted data reaches a template engine",
        ("python",),
        (r"\brender_template_string\s*\(",),
    ),
    Rule(
        "template-injection",
        "FAIL",
        "CWE-1336",
        "untrusted data reaches a template engine",
        ("javascript",),
        (r"\bejs\.render\s*\(", r"\bHandlebars\.compile\s*\("),
    ),
    Rule(
        "template-injection",
        "FAIL",
        "CWE-1336",
        "untrusted data reaches a template engine",
        ("java",),
        (r"\bTemplateEngine\.process\s*\(",),
    ),
    Rule(
        "template-injection",
        "FAIL",
        "CWE-1336",
        "untrusted data reaches a template engine",
        ("ruby",),
        (r"\bERB\.new\s*\(",),
    ),
    Rule(
        "ldap-injection",
        "FAIL",
        "CWE-90",
        "LDAP filter is built from non-constant input",
        ("python",),
        (r"\bldap\.search\w*\s*\([^)]*(?:\+|f[\"'])",),
    ),
    Rule(
        "ldap-injection",
        "FAIL",
        "CWE-90",
        "LDAP filter is built from non-constant input",
        ("java",),
        (r"\b(?:InitialDirContext|DirContext)\b.*\.search\s*\([^)]*\+", r"\bsearch\s*\([^)]*String\.format"),
    ),
    Rule(
        "ldap-injection",
        "FAIL",
        "CWE-90",
        "LDAP filter is built from non-constant input",
        ("csharp",),
        (r"\bFilter\s*=\s*[^;]*(?:\+|\$\")",),
    ),
    Rule(
        "ldap-injection",
        "FAIL",
        "CWE-90",
        "LDAP filter is built from non-constant input",
        ("php",),
        (r"\bldap_search\s*\(",),
    ),
    Rule(
        "ldap-injection",
        "FAIL",
        "CWE-90",
        "LDAP filter is built from non-constant input",
        ("go",),
        (r"\bldap\.(?:Search|SearchWithFilter)\s*\([^)]*(?:\+|Sprintf)",),
    ),
    Rule(
        "ldap-injection",
        "FAIL",
        "CWE-90",
        "LDAP filter is built from non-constant input",
        ("ruby",),
        (r"\bldap\.search\s*\([^)]*#\{",),
    ),
)

RULE_IDS = {rule.rule for rule in RULES}
COMPILED = tuple(
    (rule, tuple(re.compile(pattern) for pattern in rule.patterns)) for rule in RULES
)


def strip_comments(line: str, lang: str, in_block: bool) -> tuple[str, bool]:
    """Remove comments from a single line. String parsing is intentionally simple."""
    if lang == "python":
        marker = line.find("#")
        return (line[:marker] if marker >= 0 else line), False
    if lang == "ruby":
        index = 0
        while True:
            marker = line.find("#", index)
            if marker < 0:
                return line, False
            if marker + 1 < len(line) and line[marker + 1] == "{":
                index = marker + 2
                continue
            return line[:marker], False

    out: list[str] = []
    index = 0
    block = in_block
    while index < len(line):
        if block:
            end = line.find("*/", index)
            if end < 0:
                return "".join(out), True
            index = end + 2
            block = False
            continue
        candidates = [(line.find("//", index), "//"), (line.find("/*", index), "/*")]
        if lang == "php":
            candidates.append((line.find("#", index), "#"))
        candidates = [(pos, kind) for pos, kind in candidates if pos >= 0]
        if not candidates:
            out.append(line[index:])
            break
        pos, kind = min(candidates)
        out.append(line[index:pos])
        if kind == "/*":
            index = pos + 2
            block = True
        else:
            break
    return "".join(out), block


def parse_suppression(raw: str) -> tuple[str, str | None, bool] | None:
    match = SUPPRESS_RE.search(raw)
    if not match:
        return None
    reason = match.group(2)
    standalone = not raw[: match.start()].strip()
    return match.group(1), reason, standalone


def scan_file(path: Path, lang: str) -> list[Finding]:
    findings: list[Finding] = []
    pending: list[str] = []
    in_block = False
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        raise InputProblem(f"{path}: cannot read ({exc})") from exc

    for number, raw in enumerate(text.splitlines(), 1):
        suppression = parse_suppression(raw)
        suppressed: set[str] = set()
        if suppression:
            rule, reason, standalone = suppression
            if reason is None or not reason.strip():
                findings.append(
                    Finding(
                        str(path),
                        number,
                        "suppression-without-reason",
                        "FAIL",
                        f"allow for '{rule}' needs reason=<why this is safe>",
                        "policy",
                    )
                )
            elif rule not in RULE_IDS:
                findings.append(
                    Finding(
                        str(path),
                        number,
                        "unknown-suppression",
                        "FAIL",
                        f"unknown rule '{rule}' in suppression comment",
                        "policy",
                    )
                )
            elif standalone:
                pending.append(rule)
            else:
                suppressed.add(rule)

        code, in_block = strip_comments(raw, lang, in_block)
        if not code.strip():
            continue
        if pending:
            suppressed.update(pending)
            pending.clear()

        for rule, patterns in COMPILED:
            if lang not in rule.langs or rule.rule in suppressed:
                continue
            if any(pattern.search(code) for pattern in patterns):
                findings.append(
                    Finding(str(path), number, rule.rule, rule.severity, rule.message, rule.cwe)
                )
    return findings


def collect(paths: list[str]) -> list[tuple[Path, str]]:
    selected: list[tuple[Path, str]] = []
    seen: set[Path] = set()
    for raw in paths:
        path = Path(raw)
        if not path.exists():
            raise InputProblem(f"{raw} does not exist")
        if path.is_file():
            lang = SUPPORTED.get(path.suffix.lower())
            if lang is None:
                raise InputProblem(f"{raw}: unsupported extension {path.suffix or '(none)'}")
            chosen = [(path, lang)]
        elif path.is_dir():
            chosen = [
                (child, SUPPORTED[child.suffix.lower()])
                for child in sorted(path.rglob("*"))
                if child.is_file() and child.suffix.lower() in SUPPORTED
            ]
            if not chosen:
                raise InputProblem(f"{raw}: no supported source files")
        else:
            raise InputProblem(f"{raw}: not a file or directory")
        for child, lang in chosen:
            resolved = child.resolve()
            if resolved not in seen:
                seen.add(resolved)
                selected.append((child, lang))
    if not selected:
        raise InputProblem("no supported source files")
    return selected


def payload(findings: list[Finding], files: int, strict: bool, status: str) -> dict:
    effective = [
        {
            "file": item.file,
            "line": item.line,
            "rule": item.rule,
            "severity": "FAIL" if item.severity == "FAIL" or strict else "WARN",
            "message": item.message,
            "cwe": item.cwe,
        }
        for item in findings
    ]
    fail = sum(1 for item in effective if item["severity"] == "FAIL")
    warn = sum(1 for item in effective if item["severity"] == "WARN")
    return {
        "schema_version": SCHEMA_VERSION,
        "tool": TOOL,
        "ok": status != "FAIL",
        "status": status,
        "files": files,
        "fail": fail,
        "warn": warn,
        "strict": strict,
        "findings": effective,
    }


def render(findings: list[Finding], files: int, strict: bool, status: str) -> str:
    effective = [
        (item, "FAIL" if item.severity == "FAIL" or strict else "WARN")
        for item in findings
    ]
    fail = sum(1 for _, severity in effective if severity == "FAIL")
    warn = sum(1 for _, severity in effective if severity == "WARN")
    first = f"{status}: {files} files, {fail} fail, {warn} warn"
    lines = [first]
    for item, severity in sorted(effective, key=lambda pair: (pair[0].file, pair[0].line, pair[0].rule)):
        lines.append(
            f"{item.file}:{item.line}: [{severity}] [{item.rule}] {item.message} ({item.cwe})"
        )
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("paths", nargs="+", help="source file or directory")
    parser.add_argument("--strict", action="store_true", help="treat WARN as failure")
    parser.add_argument("--report", action="store_true", help="print RESULT and exit 0")
    parser.add_argument("--json", action="store_true", help="print one JSON object")
    args = parser.parse_args(argv)

    try:
        targets = collect(args.paths)
        findings: list[Finding] = []
        for path, lang in targets:
            findings.extend(scan_file(path, lang))
    except InputProblem as exc:
        if args.json:
            print(
                json.dumps(
                    {
                        "schema_version": SCHEMA_VERSION,
                        "tool": TOOL,
                        "ok": False,
                        "status": "ERROR",
                        "error": str(exc),
                    },
                    indent=2,
                )
            )
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    fail = any(item.severity == "FAIL" or (args.strict and item.severity == "WARN") for item in findings)
    status = "RESULT" if args.report else ("FAIL" if fail else "PASS")
    if args.json:
        print(json.dumps(payload(findings, len(targets), args.strict, status), indent=2))
    else:
        print(render(findings, len(targets), args.strict, status))
    return 1 if status == "FAIL" else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
