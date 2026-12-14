#!/usr/bin/env python3
"""Check module dependency rules and cycles, and print coupling metrics, from source imports.

Usage:
    python3 scripts/arch_rules.py RULES.yaml [--root DIR] [--max-unstable-deps N] [--json]

Input: a YAML (or JSON) rules file. Paths are relative to `root` (default: the rules file's folder;
--root overrides it):

    root: ../shop                       # source tree to scan
    modules:                            # first matching module wins when globs overlap
      - name: orders
        paths: ["src/orders/**"]        # files that belong to the module (* = one path segment,
                                        # ** = any depth)
        namespaces: ["shop.orders", "@shop/orders", "Shop.Orders", "App\\\\Orders",
                     "example.com/shop/orders", "com.example.shop.orders"]
                                        # import prefixes that point into the module (non-relative imports)
        allow: [shared, billing]        # optional allowlist: any other module is a violation
        forbid: [web]                   # optional denylist
      - name: shared
        paths: ["src/shared/**"]
        namespaces: ["shop.shared"]
        allow: []                       # depends on no other module

Import extraction (regex on text, one import per match; lines starting with //, #, * or /*
are skipped):
  Python  .py           import a.b[, c] / from a.b import x / from .rel import x (relative: by path)
  TS/JS   .ts .tsx .js .jsx .mjs .cjs   from '...' / import '...' / import('...') / require('...')
                        (relative './x' resolved by path, trying .ts .tsx .js .jsx .mjs .cjs, /index.*,
                        and .ts for a '.js' specifier)
  Go      .go           import "p" and import ( ... "p" ... ) blocks
  Java/Kotlin .java .kt import a.b.C; / import static a.b.C.m; / import a.b.* / import a.b.C as D
  C#      .cs           using A.B; / global using A.B; / using static A.B; / using X = A.B;
                        (namespace-level: one using covers every type in the namespace)
  PHP     .php          use A\\B; / use function A\\f; / use A\\{B, C}; ; require/include of a
                        relative '...php' path
A non-relative import maps to the module with the longest matching namespace prefix (the next
character must be one of . / \\ : or the end); imports that match no module are external and ignored.

Metrics (Robert C. Martin, "OO Design Quality Metrics: An Analysis of Dependencies", 1994), with
files standing in for classes and only dependencies between declared modules counted:
  Ca (afferent)  = number of files outside the module that import something in it
  Ce (efferent)  = number of files in the module that import something in another module
  I  (instability) = Ce / (Ca + Ce), range [0, 1]; 0 = maximally stable, 1 = maximally unstable;
                   undefined (shown "-") when Ca + Ce = 0
The same paper calls dependencies on stable modules "good" and advises against depending on
unstable ones, which gives the unstable-dependency rule.

Rules (FAIL makes the exit code 1; WARN does not):
  FAIL forbidden            an import from module A into module B that A's allow/forbid lists reject
  FAIL cycle                modules that depend on each other directly or transitively (strongly
                            connected components, Tarjan's algorithm)
  WARN unstable-dependency  A depends on B and I(B) > I(A): the dependency points toward a less
                            stable module. Turned into FAIL when their number exceeds
                            --max-unstable-deps N.
  WARN unassigned           source files that match no module (count only)

Limits: regex heuristics, not a compiler. Imports built at run time, reflection, dependency
injection by name, fully qualified type names used without an import (C#, Java), Python imports
inside strings or docstrings, TypeScript path aliases not listed as namespaces, and Go/Java
packages split across modules are not resolved. Comments are skipped only when a line starts
with a comment marker.

Exit codes: 0 no FAIL findings, 1 at least one FAIL, 2 invalid input.
Deterministic: standard library plus PyYAML for YAML input; files, modules and findings are
sorted; no clock, randomness or network. Source files are read as text, never imported or executed.
"""
from __future__ import annotations

import argparse
import json
import os
import posixpath
import re
import sys
from fractions import Fraction
from pathlib import Path

TOOL = "arch-rules"
SKIP_DIRS = {".git", "node_modules", "vendor", "dist", "build", "bin", "obj", "out", "target", ".venv",
             "venv", "__pycache__", ".gradle", ".idea", ".next"}
JS_EXT = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs")
LANG = {".py": "python", ".go": "go", ".java": "java", ".kt": "java", ".cs": "csharp", ".php": "php"}
LANG.update({ext: "js" for ext in JS_EXT})
COMMENT = re.compile(r"^\s*(?://|#|\*|/\*)")
PY_IMPORT = re.compile(r"^\s*import\s+([\w.]+(?:\s+as\s+\w+)?(?:\s*,\s*[\w.]+(?:\s+as\s+\w+)?)*)")
PY_FROM = re.compile(r"^\s*from\s+(\.*)([\w.]*)\s+import\s+(.+)")
JS_SPEC = re.compile(r"""(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]""")
GO_SINGLE = re.compile(r"""^\s*import\s+(?:[\w.]+\s+)?"([^"]+)\"""")
GO_BLOCK = re.compile(r"\bimport\s*\((.*?)\)", re.S)
GO_STR = re.compile(r'"([^"]+)"')
JAVA_IMPORT = re.compile(r"^\s*import\s+(?:static\s+)?([\w.]+?)(?:\.\*)?(?:\s+as\s+\w+)?\s*;?\s*$")
CS_USING = re.compile(r"^\s*(?:global\s+)?using\s+(?:static\s+)?(?:\w+\s*=\s*)?([\w.]+)\s*;")
PHP_USE = re.compile(r"^\s*use\s+(?:function\s+|const\s+)?\\?([\w\\]+)")
PHP_REQ = re.compile(r"""\b(?:require|include)(?:_once)?\s*\(?\s*(?:__DIR__\s*\.\s*)?['"]([^'"]+\.php)['"]""")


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
        raise InputProblem("the rules file must contain a mapping with a 'modules' list")
    return data


def glob_to_regex(glob: str) -> re.Pattern:
    out, i = [], 0
    while i < len(glob):
        if glob.startswith("**/", i):
            out.append("(?:.*/)?")
            i += 3
        elif glob.startswith("**", i):
            out.append(".*")
            i += 2
        elif glob[i] == "*":
            out.append("[^/]*")
            i += 1
        elif glob[i] == "?":
            out.append("[^/]")
            i += 1
        else:
            out.append(re.escape(glob[i]))
            i += 1
    return re.compile("^" + "".join(out) + "$")


def str_list(value, label: str) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, list) or not all(isinstance(v, str) and v.strip() for v in value):
        raise InputProblem(f"{label} must be a list of non-empty strings")
    return list(value)


def parse(data: dict) -> list[dict]:
    raw = data.get("modules")
    if not isinstance(raw, list) or not raw:
        raise InputProblem("'modules' must be a non-empty list")
    modules, names = [], set()
    for index, item in enumerate(raw, 1):
        label = f"modules[{index}]"
        if not isinstance(item, dict):
            raise InputProblem(f"{label} must be a mapping")
        name = item.get("name")
        if not isinstance(name, str) or not name.strip():
            raise InputProblem(f"{label}.name must be a non-empty string")
        if name in names:
            raise InputProblem(f"module '{name}' is declared twice")
        names.add(name)
        paths = str_list(item.get("paths"), f"{label}.paths")
        if not paths:
            raise InputProblem(f"{label}.paths must list at least one glob")
        modules.append({
            "name": name,
            "paths": paths,
            "regex": [glob_to_regex(p) for p in paths],
            "namespaces": str_list(item.get("namespaces"), f"{label}.namespaces"),
            "allow": None if item.get("allow") is None else str_list(item.get("allow"), f"{label}.allow"),
            "forbid": str_list(item.get("forbid"), f"{label}.forbid"),
        })
    for module in modules:
        for key in ("allow", "forbid"):
            for other in module[key] or []:
                if other not in names:
                    raise InputProblem(f"module '{module['name']}' {key}s unknown module '{other}'")
    return modules


def collect_files(root: Path) -> list[str]:
    files = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        for fn in sorted(filenames):
            if Path(fn).suffix.lower() in LANG:
                files.append((Path(dirpath) / fn).relative_to(root).as_posix())
    return sorted(files)


def module_of(rel: str, modules: list[dict]) -> str | None:
    for module in modules:
        if any(rx.match(rel) for rx in module["regex"]):
            return module["name"]
    return None


def resolve_path(base: str, file_set: set[str], exts: tuple[str, ...], index_names: tuple[str, ...]) -> str | None:
    base = posixpath.normpath(base)
    if base in file_set:
        return base
    for ext in exts:
        if base + ext in file_set:
            return base + ext
    for name in index_names:
        if posixpath.join(base, name) in file_set:
            return posixpath.join(base, name)
    prefix = base + "/"
    under = [f for f in sorted(file_set) if f.startswith(prefix)]
    return under[0] if under else None


def extract(rel: str, text: str, file_set: set[str]) -> list[tuple[int, str, str]]:
    """Return (line, kind, target) where kind is 'path' (a file in the tree) or 'name' (a namespace)."""
    lang = LANG[Path(rel).suffix.lower()]
    here = posixpath.dirname(rel)
    found: list[tuple[int, str, str]] = []
    lines = text.splitlines()
    if lang == "go":
        for match in GO_BLOCK.finditer(text):
            start = text.count("\n", 0, match.start()) + 1
            for offset, line in enumerate(match.group(1).splitlines()):
                if COMMENT.match(line):
                    continue
                for spec in GO_STR.findall(line):
                    found.append((start + offset, "name", spec))
    for no, line in enumerate(lines, 1):
        if COMMENT.match(line):
            continue
        if lang == "python":
            m = PY_FROM.match(line)
            if m:
                dots, mod = m.group(1), m.group(2)
                if dots:
                    base = here
                    for _ in range(len(dots) - 1):
                        base = posixpath.dirname(base)
                    targets = [mod] if mod else [n.strip().split(" as ")[0] for n in m.group(3).strip("() ").split(",")]
                    for t in targets:
                        if not t or t == "*":
                            continue
                        hit = resolve_path(posixpath.join(base, t.replace(".", "/")), file_set, (".py",), ("__init__.py",))
                        if hit:
                            found.append((no, "path", hit))
                else:
                    found.append((no, "name", mod))
                continue
            m = PY_IMPORT.match(line)
            if m:
                for part in m.group(1).split(","):
                    found.append((no, "name", part.strip().split()[0]))
        elif lang == "js":
            for spec in JS_SPEC.findall(line):
                if spec.startswith("."):
                    base = posixpath.join(here, spec)
                    hit = resolve_path(base, file_set, JS_EXT, tuple("index" + e for e in JS_EXT))
                    if hit is None and spec.endswith(".js"):
                        hit = resolve_path(base[:-3], file_set, (".ts", ".tsx"), ())
                    if hit:
                        found.append((no, "path", hit))
                else:
                    found.append((no, "name", spec))
        elif lang == "go":
            m = GO_SINGLE.match(line)
            if m:
                found.append((no, "name", m.group(1)))
        elif lang == "java":
            m = JAVA_IMPORT.match(line)
            if m:
                found.append((no, "name", m.group(1)))
        elif lang == "csharp":
            m = CS_USING.match(line)
            if m:
                found.append((no, "name", m.group(1)))
        elif lang == "php":
            m = PHP_USE.match(line)
            if m:
                found.append((no, "name", m.group(1).rstrip("\\")))
            for spec in PHP_REQ.findall(line):
                spec = spec.lstrip("/") if spec.startswith("/") and "__DIR__" in line else spec
                hit = resolve_path(posixpath.join(here, spec), file_set, (), ())
                if hit:
                    found.append((no, "path", hit))
    return sorted(set(found))


def match_namespace(name: str, modules: list[dict]) -> str | None:
    best, best_len = None, -1
    for module in modules:
        for ns in module["namespaces"]:
            norm_ns = ns.replace("\\\\", "\\")
            if name == norm_ns or (name.startswith(norm_ns) and name[len(norm_ns)] in "./\\:"):
                if len(norm_ns) > best_len:
                    best, best_len = module["name"], len(norm_ns)
    return best


def tarjan(nodes: list[str], edges: dict[str, list[str]]) -> list[list[str]]:
    index_of: dict[str, int] = {}
    low: dict[str, int] = {}
    stack: list[str] = []
    on_stack: set[str] = set()
    result: list[list[str]] = []
    counter = [0]

    def visit(node: str) -> None:
        index_of[node] = low[node] = counter[0]
        counter[0] += 1
        stack.append(node)
        on_stack.add(node)
        for nxt in edges.get(node, []):
            if nxt not in index_of:
                visit(nxt)
                low[node] = min(low[node], low[nxt])
            elif nxt in on_stack:
                low[node] = min(low[node], index_of[nxt])
        if low[node] == index_of[node]:
            component = []
            while True:
                top = stack.pop()
                on_stack.discard(top)
                component.append(top)
                if top == node:
                    break
            result.append(sorted(component))

    for node in nodes:
        if node not in index_of:
            visit(node)
    return result


def cycle_path(component: list[str], edges: dict[str, list[str]]) -> list[str]:
    """Shortest real cycle through the first (alphabetical) member, following edges inside the component."""
    start, members = component[0], set(component)
    previous: dict[str, str] = {}
    queue = [start]
    while queue:
        node = queue.pop(0)
        for nxt in edges.get(node, []):
            if nxt not in members:
                continue
            if nxt == start:
                path = [node]
                while path[-1] != start:
                    path.append(previous[path[-1]])
                return [start] + list(reversed(path[:-1])) + [start]
            if nxt not in previous:
                previous[nxt] = node
                queue.append(nxt)
    return [start, start]


def fmt(value: Fraction | None) -> str:
    return "-" if value is None else f"{float(value):.2f}"


def analyse(modules: list[dict], root: Path, max_unstable: int | None) -> dict:
    files = collect_files(root)
    file_set = set(files)
    owner = {f: module_of(f, modules) for f in files}
    names = [m["name"] for m in modules]
    by_name = {m["name"]: m for m in modules}
    edges: dict[tuple[str, str], list[dict]] = {}
    imports_total = 0
    for rel in files:
        src = owner[rel]
        if src is None:
            continue
        try:
            text = (root / rel).read_text(encoding="utf-8", errors="replace")
        except OSError as exc:
            raise InputProblem(f"cannot read {rel}: {exc.strerror}") from exc
        for no, kind, target in extract(rel, text, file_set):
            dst = owner.get(target) if kind == "path" else match_namespace(target, modules)
            if dst is None:
                continue
            imports_total += 1
            if dst != src:
                edges.setdefault((src, dst), []).append({"file": rel, "line": no, "import": target})

    findings = []

    def add(severity: str, rule: str, subject: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "subject": subject, "message": message})

    for (src, dst), sites in sorted(edges.items()):
        module = by_name[src]
        reason = None
        if dst in module["forbid"]:
            reason = f"{src} forbids {dst}"
        elif module["allow"] is not None and dst not in module["allow"]:
            reason = f"{src} allows only [{', '.join(module['allow'])}]"
        if reason:
            first = sites[0]
            more = f" (+{len(sites) - 1} more)" if len(sites) > 1 else ""
            add("FAIL", "forbidden", f"{src} -> {dst}",
                f"{reason}; {first['file']}:{first['line']} imports {first['import']}{more}")

    adjacency = {n: sorted({d for (s, d) in edges if s == n}) for n in names}
    for component in tarjan(names, adjacency):
        if len(component) > 1:
            path = cycle_path(component, adjacency)
            members = f" (members: {', '.join(component)})" if len(component) > len(path) - 1 else ""
            add("FAIL", "cycle", component[0], f"module cycle: {' -> '.join(path)}{members}")

    metrics = {}
    for name in names:
        ca_files = {s["file"] for (src, dst), sites in edges.items() if dst == name for s in sites}
        ce_files = {s["file"] for (src, dst), sites in edges.items() if src == name for s in sites}
        ca, ce = len(ca_files), len(ce_files)
        inst = Fraction(ce, ca + ce) if ca + ce else None
        metrics[name] = {"files": sum(1 for f in files if owner[f] == name), "ca": ca, "ce": ce,
                         "instability": inst, "depends_on": adjacency[name]}

    unstable = []
    for (src, dst) in sorted(edges):
        i_src, i_dst = metrics[src]["instability"], metrics[dst]["instability"]
        if i_src is not None and i_dst is not None and i_dst > i_src:
            unstable.append((src, dst, i_src, i_dst))
    over = max_unstable is not None and len(unstable) > max_unstable
    for src, dst, i_src, i_dst in unstable:
        add("FAIL" if over else "WARN", "unstable-dependency", f"{src} -> {dst}",
            f"{src} (I={fmt(i_src)}) depends on less stable {dst} (I={fmt(i_dst)})")

    unassigned = sorted(f for f in files if owner[f] is None)
    if unassigned:
        add("WARN", "unassigned", "files", f"{len(unassigned)} source file(s) match no module, e.g. {unassigned[0]}")

    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (order[f["severity"]], f["rule"], f["subject"], f["message"]))
    return {
        "schema_version": 1,
        "tool": TOOL,
        "ok": not any(f["severity"] == "FAIL" for f in findings),
        "files_scanned": len(files),
        "module_imports": imports_total,
        "unassigned_files": len(unassigned),
        "max_unstable_deps": max_unstable,
        "modules": [
            {"name": n, "files": metrics[n]["files"], "ca": metrics[n]["ca"], "ce": metrics[n]["ce"],
             "instability": None if metrics[n]["instability"] is None else round(float(metrics[n]["instability"]), 4),
             "depends_on": metrics[n]["depends_on"]}
            for n in names
        ],
        "findings": findings,
    }


def render(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    lines = [f"{'PASS' if report['ok'] else 'FAIL'}: {len(report['modules'])} modules, {fails} fail, {warns} warn",
             f"{report['files_scanned']} source files, {report['module_imports']} imports between or within modules",
             f"{'module':<16} {'files':>5} {'Ca':>4} {'Ce':>4} {'I':>5}  depends on"]
    for m in report["modules"]:
        inst = "-" if m["instability"] is None else f"{m['instability']:.2f}"
        lines.append(f"{m['name']:<16} {m['files']:>5} {m['ca']:>4} {m['ce']:>4} {inst:>5}  {', '.join(m['depends_on']) or '-'}")
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['subject']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("rules", type=Path, help="YAML or JSON rules file")
    parser.add_argument("--root", type=Path, help="source root (overrides 'root' in the rules file)")
    parser.add_argument("--max-unstable-deps", type=int, default=None, metavar="N",
                        help="FAIL when more than N dependencies point to a less stable module (default: only WARN)")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if args.max_unstable_deps is not None and args.max_unstable_deps < 0:
            raise InputProblem("--max-unstable-deps must be >= 0")
        data = load(args.rules)
        modules = parse(data)
        if args.root is not None:
            root = args.root
        else:
            raw_root = data.get("root", ".")
            if not isinstance(raw_root, str):
                raise InputProblem("'root' must be a path string")
            root = args.rules.parent / raw_root
        if not root.is_dir():
            raise InputProblem(f"source root {root} is not a directory")
        report = analyse(modules, root, args.max_unstable_deps)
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
