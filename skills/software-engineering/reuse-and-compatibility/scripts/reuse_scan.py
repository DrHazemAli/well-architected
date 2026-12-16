#!/usr/bin/env python3
"""Find what to reuse before writing new code: existing symbols and skills, duplicated blocks,
and overlapping dependencies.

Usage:
    python3 scripts/reuse_scan.py find "<intent>" [--root DIR] [--index skills/index.json]
                                  [--limit 10] [--fail-if-match SCORE] [--json]
    python3 scripts/reuse_scan.py dupes --root DIR [--min-lines 6] [--max-dupes 0]
                                  [--ignore-identifiers] [--json]
    python3 scripts/reuse_scan.py deps --root DIR [--add PACKAGE ...] [--allow CATEGORY ...]
                                  [--across] [--json]

Everything is read as text: the tool never imports, compiles or runs the code it scans, never
writes files and never uses the network. Directories skipped everywhere: .git, .hg, .svn,
node_modules, vendor, dist, build, out, target, bin, obj, .venv, venv, env, __pycache__,
.mypy_cache, .pytest_cache, .tox, .next, .nuxt, coverage, .idea, .vscode, .gradle. Files over
1 MB are skipped. Paths and results are sorted, so the same tree gives the same output.

find: rank existing code (and skills) that already do what you are about to write
  Intent tokens: split on non-alphanumerics and camelCase/PascalCase boundaries, lowercased,
  stopwords removed (articles, pronouns, build verbs such as add/create/make/write/implement and
  filler such as helper/util/function/new), then stemmed with these rules in order:
    1. words of 3 letters or fewer are kept as they are
    2. plural: -ies -> -y; -sses/-xes/-ches/-shes/-zzes drop "es"; else a final "s" is dropped
       unless the word ends in ss, us or is
    3. the first of -ing, -ed, -er is dropped when 3+ letters remain; a doubled final consonant
       other than l, s, z is then undoubled (formatting -> format, logger -> log)
    4. a final "e" is dropped when 4+ letters remain (parse, parser, parsing -> pars)
  Symbols are found per file extension with line-anchored regular expressions:
    Python .py            def, async def, class
    TS/JS .ts .tsx .js .jsx .mjs .cjs
                          function, class, interface, type, enum, const/let/var x = (...) =>,
                          and method-like "name(...) {" lines (keywords such as if/for excluded)
    Go .go                func (with or without receiver), type
    Java .java, C# .cs    class, interface, enum, record, struct; methods with at least one
                          modifier (public, private, protected, internal, static, ...)
    PHP .php              function, class, interface, trait, enum
  Score of a symbol (0-100) = round(100 * min(1, 2 * (N + 0.5 * P) / (I + S))), a Dice/F1-style
  overlap: I is the number of distinct intent tokens, S the number of distinct tokens in the
  symbol name (at least 1), N the intent tokens found in the name and P the intent tokens found
  only in the file path. A long name that happens to contain the intent words scores lower than a
  name that is exactly the intent. Only symbols with N >= 1 are listed; a file whose path matches
  but has no matching symbol is listed as a "file" candidate with N = 0 and S = 1.
  Skills from --index (skills/index.json: {"skills": [{"name", "description", "tags", "path"}]},
  tags a list or a comma-separated string) score round(100 * min(1, (N + 0.5 * P) / I)), the
  share of the intent a skill covers, with N = tokens in the name or tags and P = tokens only in
  the description (skills have many tags, so the symmetric formula would bury them).
  Ties sort by more name hits, fewer extra tokens in the name, type, path, line.
  Without --fail-if-match: "RESULT:" and exit 0. With --fail-if-match S: exit 1 ("FAIL: reuse")
  when any code or skill candidate scores >= S, else "PASS:" and exit 0. A FAIL here means
  "read the candidate and reuse or extend it before writing new code", not "the code is wrong".

dupes: copy-pasted blocks
  Source files (.py .ts .tsx .js .jsx .mjs .cjs .go .java .cs .php .rb .kt .rs .swift .scala .c
  .h .cc .cpp .hpp) are normalised line by line: block comments (/* */ for C-like languages and
  PHP) and line comments (// for C-like, # for Python, Ruby and PHP) are removed, runs of spaces
  collapse to one, and lines that have no letter or digit (lone braces), or that only import
  (import, from ... import, require(, using, package, #include, use ...;), are dropped.
  With --ignore-identifiers, string literals become "S", numbers become "N" and identifiers that
  are not common keywords become "ID", so renamed copies match too. Every window of
  --min-lines (default 6, minimum 2) consecutive normalised lines is hashed with SHA-256; windows
  with the same hash in two places are a duplicate. Overlapping windows that continue in both
  places are merged into one block. A block is reported once per pair of locations; windows that
  overlap themselves in the same file are ignored.
  FAIL (exit 1) when the number of duplicate pairs is above --max-dupes (default 0).
  Comment stripping is regex-based: a "//" or "#" inside a string literal is treated as a
  comment, which can hide or create a match on that line.

deps: overlapping direct dependencies
  Manifests read (direct dependencies only; lock files are ignored):
    package.json      dependencies, devDependencies, optionalDependencies, peerDependencies
    requirements*.txt one requirement per line; -r/-c/-e/--options and comments skipped
    pyproject.toml    [project] dependencies and optional-dependencies, [dependency-groups],
                      [tool.poetry] dependencies, dev-dependencies and group.*.dependencies
                      (uses tomllib on Python 3.11+, or tomli when installed on older Pythons)
    go.mod            require lines and blocks; lines marked "// indirect" are skipped
    composer.json     require, require-dev (php and ext-* skipped)
    *.csproj          <PackageReference Include="...">
    pom.xml           project/dependencies/dependency (groupId:artifactId); dependencyManagement
                      and plugins are not dependencies and are skipped
  Names are compared case-insensitively; Python names are normalised as in PEP 503 (runs of
  -, _ and . become -); Go module paths also match their /vN major-version suffix.
  Manifests in the same directory form one project (unless --across merges the whole root).
  Each known package belongs to a category and a family (EQUIVALENTS below); FAIL (exit 1) when a
  project has more than one family in a category, unless --allow CATEGORY. --add PACKAGE
  checks a package you are about to add as if it were already a dependency of every project of
  the same ecosystem. Categories with one family are listed as "use" lines: reuse that library.
  The table lists only widely used libraries whose purposes overlap; add-ons of one library
  (moment-timezone for moment, date-fns-tz for date-fns) share its family and never conflict.
  A package not in the table is not judged.

Exit codes: 0 pass (or RESULT), 1 gate failed, 2 invalid input (missing root, unreadable or
malformed manifest, bad option). Deterministic: standard library only on Python 3.11+; uses the optional tomli fallback on older Pythons.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path

TOOL = "reuse-scan"
SKIP_DIRS = {".git", ".hg", ".svn", "node_modules", "vendor", "dist", "build", "out", "target", "bin",
             "obj", ".venv", "venv", "env", "__pycache__", ".mypy_cache", ".pytest_cache", ".tox",
             ".next", ".nuxt", "coverage", ".idea", ".vscode", ".gradle"}
MAX_BYTES = 1_000_000


class InputProblem(Exception):
    pass


def walk(root: Path):
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        for name in sorted(filenames):
            path = Path(dirpath) / name
            try:
                if path.is_file() and path.stat().st_size <= MAX_BYTES:
                    yield path
            except OSError:
                continue


def read_text(path: Path) -> str:
    return path.read_bytes().decode("utf-8", errors="replace")


def rel(path: Path, root: Path) -> str:
    return path.relative_to(root).as_posix()


# ---------------------------------------------------------------- find

STOPWORDS = set("""
a an the and or of to for in on at by with from into as is are be it its this that these those
i me my we us our you your they them their can could would should will do does did please need
needs want wants new add adds create creates make makes write writes implement implements build
builds code function functions method methods class helper helpers util utils utility utilities
lib library module support supports handle handles some any thing stuff way get set use using
""".split())


def stem(word: str) -> str:
    w = word
    if len(w) <= 3:
        return w
    if w.endswith("ies") and len(w) > 4:
        w = w[:-3] + "y"
    elif w.endswith(("sses", "xes", "ches", "shes", "zzes")):
        w = w[:-2]
    elif w.endswith("s") and not w.endswith(("ss", "us", "is")):
        w = w[:-1]
    for suffix in ("ing", "ed", "er"):
        if w.endswith(suffix) and len(w) - len(suffix) >= 3:
            w = w[: -len(suffix)]
            if len(w) >= 2 and w[-1] == w[-2] and w[-1] not in "lsz":
                w = w[:-1]
            break
    if w.endswith("e") and len(w) >= 4:
        w = w[:-1]
    return w


def split_words(text: str) -> list[str]:
    text = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", text)
    text = re.sub(r"([A-Z]+)([A-Z][a-z])", r"\1 \2", text)
    return [w for w in re.split(r"[^A-Za-z0-9]+", text.lower()) if w]


def tokens(text: str) -> list[str]:
    out = []
    for w in split_words(text):
        if w in STOPWORDS or len(w) < 2 or w.isdigit():
            continue
        s = stem(w)
        if s not in out:
            out.append(s)
    return out


JS_KEYWORDS = {"if", "for", "while", "switch", "catch", "return", "function", "with", "else", "do",
               "try", "new", "typeof", "await", "super", "constructor"}
SYMBOL_RULES: dict[str, list[tuple[str, re.Pattern]]] = {}


def _rules(*pairs):
    return [(kind, re.compile(pattern, re.M)) for kind, pattern in pairs]


SYMBOL_RULES["py"] = _rules(("function", r"^[ \t]*(?:async[ \t]+)?def[ \t]+([A-Za-z_]\w*)"),
                            ("class", r"^[ \t]*class[ \t]+([A-Za-z_]\w*)"))
SYMBOL_RULES["js"] = _rules(
    ("function", r"^[ \t]*(?:export[ \t]+)?(?:default[ \t]+)?(?:async[ \t]+)?function[ \t]*\*?[ \t]*([A-Za-z_$][\w$]*)"),
    ("class", r"^[ \t]*(?:export[ \t]+)?(?:default[ \t]+)?(?:abstract[ \t]+)?class[ \t]+([A-Za-z_$][\w$]*)"),
    ("type", r"^[ \t]*(?:export[ \t]+)?(?:interface|type|enum)[ \t]+([A-Za-z_$][\w$]*)"),
    ("function", r"^[ \t]*(?:export[ \t]+)?(?:const|let|var)[ \t]+([A-Za-z_$][\w$]*)[ \t]*(?::[^=]+)?=[ \t]*"
                 r"(?:async[ \t]*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)[ \t]*(?::[^=]+)?=>"),
    ("method", r"^[ \t]+(?:(?:public|private|protected|static|async|readonly|override)[ \t]+)*"
               r"([A-Za-z_$][\w$]*)[ \t]*\([^)]*\)[ \t]*(?::[^{;]+)?\{"),
)
SYMBOL_RULES["go"] = _rules(("function", r"^func[ \t]+(?:\([^)]*\)[ \t]*)?([A-Za-z_]\w*)"),
                            ("type", r"^type[ \t]+([A-Za-z_]\w*)"))
SYMBOL_RULES["jvm"] = _rules(
    ("class", r"^[ \t]*(?:(?:public|private|protected|internal|static|final|abstract|sealed|partial|readonly)[ \t]+)*"
              r"(?:class|interface|enum|record|struct)[ \t]+([A-Za-z_]\w*)"),
    ("method", r"^[ \t]*(?:(?:public|private|protected|internal|static|final|abstract|virtual|override|async|"
               r"synchronized|sealed|partial|new)[ \t]+)+[\w<>\[\],.?]+(?:[ \t]*<[^>]*>)?[ \t]+([A-Za-z_]\w*)[ \t]*\("),
)
SYMBOL_RULES["php"] = _rules(
    ("function", r"^[ \t]*(?:(?:public|private|protected|static|final|abstract)[ \t]+)*function[ \t]+&?[ \t]*([A-Za-z_]\w*)"),
    ("class", r"^[ \t]*(?:(?:final|abstract|readonly)[ \t]+)*(?:class|interface|trait|enum)[ \t]+([A-Za-z_]\w*)"),
)
EXT_LANG = {".py": "py", ".ts": "js", ".tsx": "js", ".js": "js", ".jsx": "js", ".mjs": "js", ".cjs": "js",
            ".go": "go", ".java": "jvm", ".cs": "jvm", ".php": "php"}


def extract_symbols(text: str, lang: str) -> list[tuple[str, str, int]]:
    found = {}
    for kind, pattern in SYMBOL_RULES[lang]:
        for m in pattern.finditer(text):
            name = m.group(1)
            if lang == "js" and name in JS_KEYWORDS:
                continue
            line = text.count("\n", 0, m.start(1)) + 1
            found.setdefault((line, name), kind)
    return sorted(((name, kind, line) for (line, name), kind in found.items()), key=lambda x: (x[2], x[0]))


def score(intent: list[str], name_tokens: set[str], path_tokens: set[str], *, symmetric: bool) -> tuple[int, int, int]:
    """Code (symmetric): 2(N + P/2) / (I + S), a Dice/F1-style overlap that also penalises long names.
    Skills (not symmetric): (N + P/2) / I, the share of the intent a skill covers."""
    n = len([t for t in intent if t in name_tokens])
    p = len([t for t in intent if t not in name_tokens and t in path_tokens])
    if symmetric:
        value = 2 * (n + 0.5 * p) / (len(intent) + max(1, len(name_tokens)))
    else:
        value = (n + 0.5 * p) / len(intent)
    return int(round(100 * min(1.0, value))), n, p


def load_index(path: Path) -> list[dict]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError) as exc:
        raise InputProblem(f"cannot read {path}: {exc}") from exc
    except json.JSONDecodeError as exc:
        raise InputProblem(f"{path} is not valid JSON: {exc}") from exc
    skills = data.get("skills") if isinstance(data, dict) else data
    if not isinstance(skills, list) or not all(isinstance(s, dict) and isinstance(s.get("name"), str) for s in skills):
        raise InputProblem(f"{path} must hold a list of skills with a 'name' (as in skills/index.json)")
    return skills


def run_find(args) -> dict:
    intent = tokens(args.intent)
    if not intent:
        raise InputProblem("the intent has no meaningful words after stopwords; describe what the code does")
    if args.root is None and args.index is None:
        raise InputProblem("give --root DIR, --index FILE, or both")
    if args.fail_if_match is not None and not 1 <= args.fail_if_match <= 100:
        raise InputProblem("--fail-if-match must be between 1 and 100")
    if args.limit < 1:
        raise InputProblem("--limit must be at least 1")
    candidates = []
    files_scanned = 0
    if args.root is not None:
        root = args.root
        if not root.is_dir():
            raise InputProblem(f"--root {root} is not a directory")
        for path in walk(root):
            lang = EXT_LANG.get(path.suffix.lower())
            if lang is None:
                continue
            files_scanned += 1
            rpath = rel(path, root)
            path_tokens = set(tokens(re.sub(r"\.[A-Za-z0-9]+$", "", rpath)))
            matched_symbol = False
            for name, kind, line in extract_symbols(read_text(path), lang):
                name_tokens = set(tokens(name))
                value, n, p = score(intent, name_tokens, path_tokens, symmetric=True)
                if n == 0:
                    continue
                matched_symbol = True
                candidates.append({"type": "code", "name": name, "kind": kind, "location": f"{rpath}:{line}",
                                   "path": rpath, "line": line, "score": value, "name_hits": n,
                                   "extra": len(name_tokens - set(intent))})
            if not matched_symbol:
                value, n, p = score(intent, set(), path_tokens, symmetric=True)
                if p:
                    candidates.append({"type": "code", "name": rpath, "kind": "file", "location": rpath,
                                       "path": rpath, "line": 0, "score": value, "name_hits": 0,
                                       "extra": len(path_tokens - set(intent))})
    skill_count = 0
    if args.index is not None:
        for skill in load_index(args.index):
            skill_count += 1
            tags = skill.get("tags") or []
            if isinstance(tags, str):
                tags = tags.split(",")
            head = set(tokens(skill["name"])) | set(tokens(" ".join(str(t) for t in tags)))
            desc = set(tokens(str(skill.get("description") or "")))
            value, n, p = score(intent, head, desc, symmetric=False)
            if n + p == 0:
                continue
            candidates.append({"type": "skill", "name": skill["name"], "kind": "skill",
                               "location": str(skill.get("path") or skill["name"]), "path": str(skill.get("path") or ""),
                               "line": 0, "score": value, "name_hits": n, "extra": len(head - set(intent))})
    candidates.sort(key=lambda c: (-c["score"], -c["name_hits"], c["extra"], c["type"], c["path"], c["line"], c["name"]))
    shown = candidates[: args.limit]
    best = candidates[0] if candidates else None
    gate = args.fail_if_match
    ok = gate is None or best is None or best["score"] < gate
    return {"schema_version": 1, "tool": TOOL, "ok": ok, "command": "find", "intent": args.intent,
            "intent_tokens": intent, "files_scanned": files_scanned, "skills_scanned": skill_count,
            "fail_if_match": gate, "candidates_total": len(candidates),
            "candidates": [{k: c[k] for k in ("type", "name", "kind", "location", "score")} for c in shown]}


def render_find(r: dict) -> str:
    best = r["candidates"][0] if r["candidates"] else None
    gate = r["fail_if_match"]
    where = f"{r['files_scanned']} files" + (f", {r['skills_scanned']} skills" if r["skills_scanned"] else "")
    if gate is None:
        head = f"RESULT: {r['candidates_total']} candidate(s) for \"{r['intent']}\" in {where}"
    elif not r["ok"]:
        head = (f"FAIL: reuse before writing: {best['name']} ({best['location']}) scores {best['score']} "
                f">= {gate}")
    else:
        top = f"; best {best['score']}" if best else ""
        head = f"PASS: no existing candidate scores >= {gate} for \"{r['intent']}\" in {where}{top}"
    lines = [head, "intent tokens: " + ", ".join(r["intent_tokens"])]
    if r["candidates"]:
        lines.append("score  type   kind      name                              location")
        for c in r["candidates"]:
            lines.append(f"{c['score']:>5}  {c['type']:<5}  {c['kind']:<8}  {c['name'][:32]:<32}  {c['location']}")
    else:
        lines.append("no candidates: nothing in the scanned code or skills shares a word with the intent")
    return "\n".join(lines)


# ---------------------------------------------------------------- dupes

DUPE_EXTS = {".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".go", ".java", ".cs", ".php", ".rb",
             ".kt", ".rs", ".swift", ".scala", ".c", ".h", ".cc", ".cpp", ".hpp"}
HASH_COMMENT = {".py", ".rb"}
C_LIKE = DUPE_EXTS - HASH_COMMENT
IMPORT_LINE = re.compile(r"^(?:import\b|from\s+\S+\s+import\b|package\b|using\b|#include\b|use\s+[\w\\]+.*;$|"
                         r"(?:const|let|var)\s+\w+\s*=\s*require\()")
KEYWORDS = set("""
if else elif for while do return break continue def class function func fn let const var new try
catch except finally raise throw throws import from as with in is not and or none null nil true false
self this super public private protected static final void int float double bool boolean string
async await yield lambda pass switch case default struct interface type enum package go defer range
map chan select end then begin unless until module require use namespace echo foreach array
""".split())


def normalise(text: str, ext: str, ignore_ids: bool) -> list[tuple[int, str]]:
    if ext in C_LIKE:
        # Replace block comments with the same number of newlines so line numbers stay right.
        text = re.sub(r"/\*.*?\*/", lambda m: "\n" * m.group(0).count("\n"), text, flags=re.S)
    out = []
    for number, line in enumerate(text.splitlines(), 1):
        if ext in C_LIKE:
            line = re.sub(r"//.*$", "", line)
        if ext in HASH_COMMENT or ext == ".php":
            line = re.sub(r"#.*$", "", line)
        line = " ".join(line.split())
        if not re.search(r"[A-Za-z0-9]", line) or IMPORT_LINE.match(line):
            continue
        if ignore_ids:
            line = re.sub(r"\"(?:\\.|[^\"\\])*\"|'(?:\\.|[^'\\])*'|`[^`]*`", "S", line)
            line = re.sub(r"\b\d+(?:\.\d+)?\b", "N", line)
            line = re.sub(r"[A-Za-z_$][\w$]*", lambda m: m.group(0) if m.group(0) in KEYWORDS else "ID", line)
        out.append((number, line))
    return out


def run_dupes(args) -> dict:
    root = args.root
    if not root.is_dir():
        raise InputProblem(f"--root {root} is not a directory")
    if args.min_lines < 2:
        raise InputProblem("--min-lines must be at least 2")
    if args.max_dupes < 0:
        raise InputProblem("--max-dupes must be 0 or more")
    files: list[tuple[str, list[tuple[int, str]]]] = []
    for path in walk(root):
        if path.suffix.lower() in DUPE_EXTS:
            files.append((rel(path, root), normalise(read_text(path), path.suffix.lower(), args.ignore_identifiers)))
    k = args.min_lines
    windows: dict[str, list[tuple[int, int]]] = {}
    for fi, (_, lines) in enumerate(files):
        for start in range(len(lines) - k + 1):
            body = "\n".join(text for _, text in lines[start:start + k])
            digest = hashlib.sha256(body.encode("utf-8")).hexdigest()
            windows.setdefault(digest, []).append((fi, start))
    matches = set()
    for places in windows.values():
        if len(places) < 2:
            continue
        for i in range(len(places)):
            for j in range(i + 1, len(places)):
                a, b = places[i], places[j]
                if a[0] == b[0] and abs(a[1] - b[1]) < k:
                    continue
                matches.add((a, b) if a < b else (b, a))
    blocks = []
    for a, b in sorted(matches):
        if ((a[0], a[1] - 1), (b[0], b[1] - 1)) in matches:
            continue  # not the start of a run
        run = 1
        while ((a[0], a[1] + run), (b[0], b[1] + run)) in matches:
            run += 1
        span = run + k - 1
        la, lb = files[a[0]][1], files[b[0]][1]
        blocks.append({
            "a": f"{files[a[0]][0]}:{la[a[1]][0]}-{la[a[1] + span - 1][0]}",
            "b": f"{files[b[0]][0]}:{lb[b[1]][0]}-{lb[b[1] + span - 1][0]}",
            "lines": span,
        })
    blocks.sort(key=lambda x: (-x["lines"], x["a"], x["b"]))
    ok = len(blocks) <= args.max_dupes
    return {"schema_version": 1, "tool": TOOL, "ok": ok, "command": "dupes", "files_scanned": len(files),
            "min_lines": k, "max_dupes": args.max_dupes, "ignore_identifiers": args.ignore_identifiers,
            "duplicates": blocks, "duplicated_lines": sum(b["lines"] for b in blocks)}


def render_dupes(r: dict) -> str:
    mode = ", identifiers ignored" if r["ignore_identifiers"] else ""
    count = len(r["duplicates"])
    verdict = "PASS" if r["ok"] else "FAIL"
    lines = [f"{verdict}: {count} duplicated block(s) (limit {r['max_dupes']}), {r['duplicated_lines']} normalised "
             f"lines, {r['files_scanned']} files, window {r['min_lines']} lines{mode}"]
    for b in r["duplicates"]:
        lines.append(f"{b['a']}  ==  {b['b']}  ({b['lines']} lines)")
    return "\n".join(lines)


# ---------------------------------------------------------------- deps

# ecosystem -> {package name: (category, family)}. Names as published in each registry.
EQUIVALENTS: dict[str, dict[str, tuple[str, str]]] = {
    "npm": {
        "axios": ("http-client", "axios"), "node-fetch": ("http-client", "node-fetch"),
        "got": ("http-client", "got"), "superagent": ("http-client", "superagent"),
        "request": ("http-client", "request"), "ky": ("http-client", "ky"),
        "cross-fetch": ("http-client", "cross-fetch"), "isomorphic-fetch": ("http-client", "isomorphic-fetch"),
        "undici": ("http-client", "undici"),
        "moment": ("date-time", "moment"), "moment-timezone": ("date-time", "moment"),
        "dayjs": ("date-time", "dayjs"), "date-fns": ("date-time", "date-fns"),
        "date-fns-tz": ("date-time", "date-fns"), "luxon": ("date-time", "luxon"),
        "lodash": ("utility-belt", "lodash"), "lodash-es": ("utility-belt", "lodash"),
        "underscore": ("utility-belt", "underscore"), "ramda": ("utility-belt", "ramda"),
        "winston": ("logging", "winston"), "pino": ("logging", "pino"), "bunyan": ("logging", "bunyan"),
        "log4js": ("logging", "log4js"), "loglevel": ("logging", "loglevel"),
        "jest": ("test-framework", "jest"), "mocha": ("test-framework", "mocha"), "vitest": ("test-framework", "vitest"),
        "jasmine": ("test-framework", "jasmine"), "ava": ("test-framework", "ava"),
        "joi": ("schema-validation", "joi"), "yup": ("schema-validation", "yup"), "zod": ("schema-validation", "zod"),
        "valibot": ("schema-validation", "valibot"), "superstruct": ("schema-validation", "superstruct"),
        "commander": ("cli-args", "commander"), "yargs": ("cli-args", "yargs"), "minimist": ("cli-args", "minimist"),
        "meow": ("cli-args", "meow"),
    },
    "pypi": {
        "requests": ("http-client", "requests"), "httpx": ("http-client", "httpx"),
        "urllib3": ("http-client", "urllib3"), "httplib2": ("http-client", "httplib2"),
        "arrow": ("date-time", "arrow"), "pendulum": ("date-time", "pendulum"),
        "loguru": ("logging", "loguru"), "structlog": ("logging", "structlog"), "logbook": ("logging", "logbook"),
        "pytest": ("test-framework", "pytest"), "nose": ("test-framework", "nose"), "nose2": ("test-framework", "nose2"),
        "orjson": ("json", "orjson"), "ujson": ("json", "ujson"), "simplejson": ("json", "simplejson"),
        "python-rapidjson": ("json", "python-rapidjson"),
        "pydantic": ("schema-validation", "pydantic"), "marshmallow": ("schema-validation", "marshmallow"),
        "cerberus": ("schema-validation", "cerberus"), "voluptuous": ("schema-validation", "voluptuous"),
    },
    "go": {
        "github.com/sirupsen/logrus": ("logging", "logrus"), "go.uber.org/zap": ("logging", "zap"),
        "github.com/rs/zerolog": ("logging", "zerolog"),
        "github.com/gin-gonic/gin": ("http-router", "gin"), "github.com/labstack/echo": ("http-router", "echo"),
        "github.com/gofiber/fiber": ("http-router", "fiber"), "github.com/go-chi/chi": ("http-router", "chi"),
        "github.com/gorilla/mux": ("http-router", "gorilla-mux"),
    },
    "composer": {
        "guzzlehttp/guzzle": ("http-client", "guzzle"), "symfony/http-client": ("http-client", "symfony-http-client"),
    },
    "nuget": {
        "newtonsoft.json": ("json", "newtonsoft"), "system.text.json": ("json", "system-text-json"),
        "serilog": ("logging", "serilog"), "nlog": ("logging", "nlog"), "log4net": ("logging", "log4net"),
        "xunit": ("test-framework", "xunit"), "nunit": ("test-framework", "nunit"),
        "mstest": ("test-framework", "mstest"), "mstest.testframework": ("test-framework", "mstest"),
        "moq": ("mocking", "moq"), "nsubstitute": ("mocking", "nsubstitute"), "fakeiteasy": ("mocking", "fakeiteasy"),
    },
    "maven": {
        "com.fasterxml.jackson.core:jackson-databind": ("json", "jackson"),
        "com.google.code.gson:gson": ("json", "gson"),
        "ch.qos.logback:logback-classic": ("logging-backend", "logback"),
        "org.apache.logging.log4j:log4j-core": ("logging-backend", "log4j2"),
        "org.slf4j:slf4j-simple": ("logging-backend", "slf4j-simple"),
        "org.apache.httpcomponents:httpclient": ("http-client", "apache-httpclient4"),
        "org.apache.httpcomponents.client5:httpclient5": ("http-client", "apache-httpclient5"),
        "com.squareup.okhttp3:okhttp": ("http-client", "okhttp"),
        "junit:junit": ("test-framework", "junit4"), "org.junit.jupiter:junit-jupiter": ("test-framework", "junit5"),
        "org.junit.jupiter:junit-jupiter-api": ("test-framework", "junit5"),
        "org.junit.jupiter:junit-jupiter-engine": ("test-framework", "junit5"),
        "org.testng:testng": ("test-framework", "testng"),
    },
}
MANIFEST_NAMES = ("package.json", "pyproject.toml", "go.mod", "composer.json", "pom.xml")


def norm(ecosystem: str, name: str) -> str:
    name = name.strip()
    if ecosystem == "pypi":
        return re.sub(r"[-_.]+", "-", name).lower()
    if ecosystem in ("nuget", "npm", "composer", "maven"):
        return name.lower()
    return name


def classify(ecosystem: str, name: str):
    table = EQUIVALENTS.get(ecosystem, {})
    key = norm(ecosystem, name)
    if key in table:
        return table[key]
    if ecosystem == "go":
        base = re.sub(r"/v\d+$", "", key)
        return table.get(base)
    return None


def load_json(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError) as exc:
        raise InputProblem(f"cannot read {path}: {exc}") from exc
    except json.JSONDecodeError as exc:
        raise InputProblem(f"{path} is not valid JSON: {exc}") from exc
    if not isinstance(data, dict):
        raise InputProblem(f"{path} must be a JSON object")
    return data


def pep508_name(spec: str) -> str | None:
    m = re.match(r"\s*([A-Za-z0-9][A-Za-z0-9._-]*)", spec)
    return m.group(1) if m else None


def parse_manifest(path: Path) -> list[tuple[str, str, str]]:
    """Return (ecosystem, name, section) for each direct dependency."""
    name = path.name
    deps: list[tuple[str, str, str]] = []
    if name == "package.json" or name == "composer.json":
        data = load_json(path)
        eco = "npm" if name == "package.json" else "composer"
        sections = (("dependencies", "devDependencies", "optionalDependencies", "peerDependencies")
                    if eco == "npm" else ("require", "require-dev"))
        for section in sections:
            block = data.get(section) or {}
            if not isinstance(block, dict):
                raise InputProblem(f"{path}: '{section}' must be an object")
            for dep in block:
                if eco == "composer" and (dep == "php" or dep.startswith("ext-")):
                    continue
                deps.append((eco, dep, section))
    elif name.startswith("requirements") and name.endswith(".txt"):
        for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
            line = line.split("#", 1)[0].strip()
            if not line or line.startswith("-"):
                continue
            dep = pep508_name(line)
            if dep:
                deps.append(("pypi", dep, ""))
    elif name == "pyproject.toml":
        try:
            import tomllib
        except ImportError:
            try:
                import tomli as tomllib
            except ImportError as exc:
                raise InputProblem(
                    f"{path}: reading pyproject.toml needs Python 3.11+ (tomllib) or tomli"
                ) from exc
        try:
            data = tomllib.loads(path.read_text(encoding="utf-8"))
        except (tomllib.TOMLDecodeError, UnicodeDecodeError) as exc:
            raise InputProblem(f"{path} is not valid TOML: {exc}") from exc
        project = data.get("project") or {}
        for spec in project.get("dependencies") or []:
            if isinstance(spec, str) and pep508_name(spec):
                deps.append(("pypi", pep508_name(spec), "project.dependencies"))
        for group, specs in sorted((project.get("optional-dependencies") or {}).items()):
            for spec in specs or []:
                if isinstance(spec, str) and pep508_name(spec):
                    deps.append(("pypi", pep508_name(spec), f"optional-dependencies.{group}"))
        for group, specs in sorted((data.get("dependency-groups") or {}).items()):
            for spec in specs or []:
                if isinstance(spec, str) and pep508_name(spec):
                    deps.append(("pypi", pep508_name(spec), f"dependency-groups.{group}"))
        poetry = (data.get("tool") or {}).get("poetry") or {}
        tables = [("tool.poetry.dependencies", poetry.get("dependencies")),
                  ("tool.poetry.dev-dependencies", poetry.get("dev-dependencies"))]
        for group, body in sorted((poetry.get("group") or {}).items()):
            tables.append((f"tool.poetry.group.{group}", (body or {}).get("dependencies")))
        for section, table in tables:
            for dep in sorted(table or {}):
                if dep.lower() != "python":
                    deps.append(("pypi", dep, section))
    elif name == "go.mod":
        in_block = False
        for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
            stripped = line.strip()
            if stripped.startswith("require ("):
                in_block = True
                continue
            if in_block and stripped.startswith(")"):
                in_block = False
                continue
            body = stripped[len("require "):] if stripped.startswith("require ") and not in_block else (
                stripped if in_block else None)
            if not body or "// indirect" in body or body.startswith("//"):
                continue
            parts = body.split()
            if len(parts) >= 2:
                deps.append(("go", parts[0], "require"))
    elif name.endswith(".csproj"):
        text = path.read_text(encoding="utf-8", errors="replace")
        for m in re.finditer(r"<PackageReference\b[^>]*?\bInclude\s*=\s*\"([^\"]+)\"", text, re.I):
            deps.append(("nuget", m.group(1), "PackageReference"))
    elif name == "pom.xml":
        import xml.etree.ElementTree as ET
        try:
            root = ET.fromstring(path.read_text(encoding="utf-8"))
        except (ET.ParseError, UnicodeDecodeError) as exc:
            raise InputProblem(f"{path} is not valid XML: {exc}") from exc
        ns = re.match(r"\{[^}]*\}", root.tag)
        p = ns.group(0) if ns else ""
        block = root.find(f"{p}dependencies")
        for dep in (block.findall(f"{p}dependency") if block is not None else []):
            group, artifact = dep.findtext(f"{p}groupId"), dep.findtext(f"{p}artifactId")
            if group and artifact:
                scope = dep.findtext(f"{p}scope") or "compile"
                deps.append(("maven", f"{group.strip()}:{artifact.strip()}", scope.strip()))
    return deps


def is_manifest(path: Path) -> bool:
    n = path.name
    return (n in MANIFEST_NAMES or n.endswith(".csproj")
            or (n.startswith("requirements") and n.endswith(".txt")))


def run_deps(args) -> dict:
    root = args.root
    if not root.is_dir():
        raise InputProblem(f"--root {root} is not a directory")
    known_categories = sorted({c for table in EQUIVALENTS.values() for c, _ in table.values()})
    for category in args.allow:
        if category not in known_categories:
            raise InputProblem(f"--allow {category}: unknown category; known: {', '.join(known_categories)}")
    additions = []
    for pkg in args.add:
        hits = [(eco, classify(eco, pkg)) for eco in sorted(EQUIVALENTS) if classify(eco, pkg)]
        if not hits:
            additions.append({"package": pkg, "known": False})
        for eco, (category, family) in hits:
            additions.append({"package": pkg, "known": True, "ecosystem": eco, "category": category, "family": family})
    projects: dict[str, dict] = {}
    for path in walk(root):
        if not is_manifest(path):
            continue
        key = "." if args.across else (rel(path.parent, root) or ".")
        project = projects.setdefault(key, {"manifests": [], "deps": []})
        project["manifests"].append(rel(path, root))
        for eco, name, section in parse_manifest(path):
            project["deps"].append((eco, name, f"{rel(path, root)}:{section}" if section else rel(path, root)))
    if not projects:
        raise InputProblem(f"no dependency manifests under {root} (package.json, requirements*.txt, pyproject.toml, "
                           f"go.mod, composer.json, *.csproj, pom.xml)")
    report_projects = []
    fail_count = 0
    for key in sorted(projects):
        project = projects[key]
        ecosystems = sorted({eco for eco, _, _ in project["deps"]} |
                            {"npm" for m in project["manifests"] if m.endswith("package.json")} |
                            {"pypi" for m in project["manifests"] if m.endswith((".txt", "pyproject.toml"))} |
                            {"go" for m in project["manifests"] if m.endswith("go.mod")} |
                            {"composer" for m in project["manifests"] if m.endswith("composer.json")} |
                            {"nuget" for m in project["manifests"] if m.endswith(".csproj")} |
                            {"maven" for m in project["manifests"] if m.endswith("pom.xml")})
        categories: dict[str, dict[str, set]] = {}
        for eco, name, where in project["deps"]:
            hit = classify(eco, name)
            if hit:
                category, family = hit
                categories.setdefault(category, {}).setdefault(family, set()).add(f"{name} ({where})")
        for add in additions:
            if add["known"] and add["ecosystem"] in ecosystems:
                categories.setdefault(add["category"], {}).setdefault(add["family"], set()).add(
                    f"{add['package']} (proposed --add)")
        rows = []
        for category in sorted(categories):
            families = categories[category]
            entries = sorted(e for fam in families.values() for e in fam)
            if len(families) > 1:
                status = "allowed" if category in args.allow else "FAIL"
                if status == "FAIL":
                    fail_count += 1
            else:
                status = "use"
            rows.append({"category": category, "status": status, "families": sorted(families), "packages": entries})
        report_projects.append({"project": key, "manifests": sorted(project["manifests"]),
                                "dependencies": len(project["deps"]), "categories": rows})
    ok = fail_count == 0
    return {"schema_version": 1, "tool": TOOL, "ok": ok, "command": "deps", "across": args.across,
            "allowed": sorted(args.allow), "proposed": additions, "overlaps": fail_count,
            "projects": report_projects}


def render_deps(r: dict) -> str:
    n = len(r["projects"])
    if r["ok"]:
        lines = [f"PASS: no overlapping libraries in {n} project(s)"]
    else:
        failing = sorted({row["category"] for p in r["projects"] for row in p["categories"] if row["status"] == "FAIL"})
        lines = [f"FAIL: {r['overlaps']} overlap(s) in {n} project(s): {', '.join(failing)}"]
    for add in r["proposed"]:
        if not add["known"]:
            lines.append(f"note: --add {add['package']} is not in the equivalence table; check it by hand")
    for p in r["projects"]:
        lines.append(f"project {p['project']} ({', '.join(p['manifests'])}): {p['dependencies']} direct dependencies")
        if not p["categories"]:
            lines.append("  no libraries from the equivalence table")
        for row in p["categories"]:
            tag = {"FAIL": "[FAIL]", "allowed": "[allowed]", "use": "[use]"}[row["status"]]
            if row["status"] == "use":
                lines.append(f"  {tag} {row['category']}: {', '.join(row['packages'])}")
            else:
                lines.append(f"  {tag} {row['category']}: {len(row['families'])} libraries for one job: "
                             f"{'; '.join(row['packages'])}")
    return "\n".join(lines)


# ---------------------------------------------------------------- main

def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--json", action="store_true", help="print a JSON report")
    sub = parser.add_subparsers(dest="command", required=True)
    f = sub.add_parser("find", parents=[common], help="rank existing code and skills for an intent")
    f.add_argument("intent", help="what you are about to write, in words, e.g. \"format money amount\"")
    f.add_argument("--root", type=Path, help="project directory to scan")
    f.add_argument("--index", type=Path, help="skills index JSON (skills/index.json)")
    f.add_argument("--limit", type=int, default=10, help="candidates to print (default 10)")
    f.add_argument("--fail-if-match", type=int, metavar="SCORE", help="exit 1 when a candidate scores >= SCORE (1-100)")
    d = sub.add_parser("dupes", parents=[common], help="find duplicated code blocks")
    d.add_argument("--root", type=Path, required=True)
    d.add_argument("--min-lines", type=int, default=6, help="window size in normalised lines (default 6)")
    d.add_argument("--max-dupes", type=int, default=0, help="duplicate pairs tolerated before FAIL (default 0)")
    d.add_argument("--ignore-identifiers", action="store_true", help="also match copies with renamed identifiers")
    p = sub.add_parser("deps", parents=[common], help="flag overlapping direct dependencies")
    p.add_argument("--root", type=Path, required=True)
    p.add_argument("--add", action="append", default=[], metavar="PACKAGE", help="check a package before adding it")
    p.add_argument("--allow", action="append", default=[], metavar="CATEGORY", help="accept an overlap (repeatable)")
    p.add_argument("--across", action="store_true", help="treat the whole root as one project")
    args = parser.parse_args(argv)
    runners = {"find": (run_find, render_find), "dupes": (run_dupes, render_dupes), "deps": (run_deps, render_deps)}
    run, render = runners[args.command]
    try:
        report = run(args)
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
