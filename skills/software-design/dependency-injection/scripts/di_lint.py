#!/usr/bin/env python3
"""Lint a dependency-injection registration manifest, or scan source text for service-locator calls.

Usage:
    python3 scripts/di_lint.py manifest REGISTRATIONS.yaml [--json]
    python3 scripts/di_lint.py locator PATH [PATH ...] [--allow GLOB ...] [--no-default-allow] [--json]

manifest: input is a YAML (or JSON) file that lists what the container registers:

    name: orders-api
    external:                      # provided by the framework or host, not by this manifest
      ILogger: singleton           # mapping form: name -> lifetime (checked like any service)
      IServiceScopeFactory: singleton
    # or a list: external: [ILogger]  (lifetime unknown, so no lifetime checks against it)
    services:
      - service: IOrderRepository  # the type or key consumers ask for
        implementation: SqlOrderRepository   # optional, for messages only
        lifetime: scoped           # singleton | scoped | transient
        depends_on: [AppDbContext] # constructor (or factory) dependencies, by service name
        collection: false          # true when several registrations of one service are intended
                                   # (IEnumerable<T> in .NET, tagged bindings in Laravel)

Rules (FAIL makes the exit code 1; WARN does not):
  FAIL unregistered        a dependency is neither a registered service nor listed under external.
  FAIL cycle               services that depend on each other, directly or through others
                           (strongly connected components of the dependency graph, Tarjan's algorithm).
  FAIL captive-dependency  a singleton depends on a scoped service, directly or through transient
                           services it holds. Microsoft's .NET guidance calls a longer-lived service
                           holding a shorter-lived one a "captive dependency" and says not to resolve a
                           scoped service from a singleton; the scoped service then behaves like a singleton.
  WARN captive-transient   a singleton depends on a transient service; the transient instance lives as
                           long as the singleton ("scope leakage" in the same guidance). Fine for
                           stateless, thread-safe transients; a bug for anything with per-use state.
  WARN duplicate           a service is registered more than once without collection: true on every
                           registration; in .NET the last registration wins for single injection.
  Scoped -> transient and transient -> anything are not findings: the shorter-lived consumer cannot
  hold the dependency past its own lifetime. A singleton that needs scoped work should depend on a
  scope factory (IServiceScopeFactory in .NET) and create an explicit scope.
  When a dependency has several registrations, every registration is checked (conservative).

locator: scans source files as text for calls that pull services from a container at run time
(the service-locator pattern), one finding per matching line. Patterns, by file extension:
  .cs             GetService / GetRequiredService / GetServices / GetKeyedService /
                  GetRequiredKeyedService followed by < or (
  .java .kt       getBean(
  .ts .tsx .js .jsx .mjs .cjs   moduleRef.get( / moduleRef.resolve( (NestJS),
                  container.get( / container.get< / container.resolve( (InversifyJS, tsyringe style)
  .php            app(SomeClass::class) / app('key') / app()->make( / App::make( / resolve( /
                  $this->app->make( / $app->make( / Container::getInstance()
  Lines whose first non-blank characters start a comment (//, #, *, /*) are skipped.
  Composition roots legitimately resolve services, so these files are allowed by default:
  Program.cs, Startup.cs, *ServiceCollectionExtensions.cs, and PHP files under a Providers/ directory
  (Laravel service providers). --allow GLOB adds more; --no-default-allow removes the defaults.
  Directories skipped: .git, node_modules, vendor, dist, build, bin, obj, .venv, venv, __pycache__,
  and test directories (test, tests, __tests__, spec), where resolving from a container is common.
  Any finding is a FAIL. Limits: regex on text; it does not know types, so a method named
  GetService on a non-container object is reported, and locator calls built by reflection or
  hidden behind wrappers are missed.

Exit codes: 0 no FAIL findings, 1 at least one FAIL, 2 invalid input.
Deterministic: standard library plus PyYAML for YAML input; files and findings are sorted; no
clock, randomness or network. Source files are read as text, never imported or executed.
"""
from __future__ import annotations

import argparse
import fnmatch
import json
import os
import re
import sys
from pathlib import Path

TOOL = "di-lint"
LIFETIMES = {"singleton": 3, "scoped": 2, "transient": 1}
SKIP_DIRS = {".git", "node_modules", "vendor", "dist", "build", "bin", "obj", ".venv", "venv",
             "__pycache__", "test", "tests", "__tests__", "spec"}
DEFAULT_ALLOW = ["Program.cs", "Startup.cs", "*ServiceCollectionExtensions.cs", "*/Providers/*.php",
                 "Providers/*.php"]
LOCATOR_PATTERNS = {
    ".cs": [r"\b(?:GetService|GetRequiredService|GetServices|GetKeyedService|GetRequiredKeyedService)\s*[<(]"],
    ".java": [r"\bgetBean\s*\("],
    ".kt": [r"\bgetBean\s*\("],
    ".ts": [r"\bmoduleRef\s*\.\s*(?:get|resolve)\s*[<(]", r"\bcontainer\s*\.\s*(?:get|resolve)\s*[<(]"],
    ".php": [r"(?<![\w>$:])app\(\s*(?:['\"]|\\?[A-Z][\w\\]*::class)", r"(?<![\w>$:])app\(\s*\)\s*->\s*make\w*\s*\(",
             r"\bApp::make\w*\s*\(", r"(?<![\w>$:])resolve\(\s*", r"\$this->app->make\w*\s*\(",
             r"\$app->make\w*\s*\(", r"\bContainer::getInstance\s*\(\s*\)"],
}
for _ext in (".tsx", ".js", ".jsx", ".mjs", ".cjs"):
    LOCATOR_PATTERNS[_ext] = LOCATOR_PATTERNS[".ts"]
COMMENT_START = re.compile(r"^\s*(?://|#|\*|/\*)")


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
        raise InputProblem("the file must contain a mapping with a 'services' list")
    return data


def lifetime(value, label: str) -> str:
    if not isinstance(value, str) or value.lower() not in LIFETIMES:
        raise InputProblem(f"{label} must be one of singleton, scoped, transient; got {value!r}")
    return value.lower()


def parse(data: dict) -> tuple[str, list[dict], dict]:
    name = str(data.get("name") or "registrations")
    raw_ext = data.get("external") or {}
    external: dict[str, str | None] = {}
    if isinstance(raw_ext, list):
        for item in raw_ext:
            if not isinstance(item, str) or not item.strip():
                raise InputProblem("external entries must be non-empty strings")
            external[item] = None
    elif isinstance(raw_ext, dict):
        for key, value in raw_ext.items():
            external[str(key)] = lifetime(value, f"external.{key}")
    else:
        raise InputProblem("'external' must be a list of names or a mapping of name -> lifetime")
    raw = data.get("services")
    if not isinstance(raw, list) or not raw:
        raise InputProblem("'services' must be a non-empty list")
    regs = []
    for index, item in enumerate(raw, 1):
        label = f"services[{index}]"
        if not isinstance(item, dict):
            raise InputProblem(f"{label} must be a mapping")
        service = item.get("service")
        if not isinstance(service, str) or not service.strip():
            raise InputProblem(f"{label}.service must be a non-empty string")
        deps = item.get("depends_on") or []
        if not isinstance(deps, list) or not all(isinstance(d, str) and d.strip() for d in deps):
            raise InputProblem(f"{label}.depends_on must be a list of service names")
        collection = item.get("collection", False)
        if not isinstance(collection, bool):
            raise InputProblem(f"{label}.collection must be true or false")
        if service in external:
            raise InputProblem(f"{label}: '{service}' is listed under external and registered here; pick one")
        impl = item.get("implementation")
        regs.append({
            "service": service,
            "implementation": str(impl) if impl else service,
            "lifetime": lifetime(item.get("lifetime"), f"{label}.lifetime"),
            "depends_on": sorted(set(deps)),
            "collection": collection,
        })
    return name, regs, external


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

    sys.setrecursionlimit(max(1000, 10 * len(nodes) + 100))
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
                return [start] + list(reversed(path[:-1])) + [start] if node != start else [start, start]
            if nxt not in previous:
                previous[nxt] = node
                queue.append(nxt)
    return [start, start]


def analyse_manifest(name: str, regs: list[dict], external: dict) -> dict:
    findings = []

    def add(severity: str, rule: str, subject: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "service": subject, "message": message})

    by_service: dict[str, list[dict]] = {}
    for reg in regs:
        by_service.setdefault(reg["service"], []).append(reg)
    services = sorted(by_service)

    def lifetimes_of(service: str) -> list[str]:
        if service in by_service:
            return sorted({r["lifetime"] for r in by_service[service]}, key=lambda x: -LIFETIMES[x])
        if external.get(service):
            return [external[service]]
        return []

    # unregistered
    for reg in regs:
        for dep in reg["depends_on"]:
            if dep not in by_service and dep not in external:
                add("FAIL", "unregistered", reg["service"],
                    f"{reg['implementation']} needs '{dep}', which is not registered and not listed as external")

    # duplicates
    for service in services:
        group = by_service[service]
        if len(group) > 1 and not all(r["collection"] for r in group):
            impls = ", ".join(r["implementation"] for r in group)
            add("WARN", "duplicate", service,
                f"registered {len(group)} times ({impls}); single injection gets only one of them. "
                "Mark every registration collection: true if a collection is intended, or remove the extras")

    # cycles
    edges = {s: sorted({d for r in by_service[s] for d in r["depends_on"] if d in by_service}) for s in services}
    for component in tarjan(services, edges):
        if len(component) > 1 or component[0] in edges.get(component[0], []):
            path = cycle_path(component, edges)
            members = f" (members: {', '.join(component)})" if len(component) > len(path) - 1 else ""
            add("FAIL", "cycle", component[0],
                f"dependency cycle: {' -> '.join(path)}{members}; "
                "break it by extracting the shared part into a third service, or by raising an event")

    # captive dependencies: singleton -> scoped (direct or through transients) and singleton -> transient
    for reg in regs:
        if reg["lifetime"] != "singleton":
            continue
        seen: set[str] = set()
        queue: list[tuple[str, list[str]]] = [(d, [d]) for d in reg["depends_on"]]
        reported: set[str] = set()
        while queue:
            dep, path = queue.pop(0)
            if dep in seen:
                continue
            seen.add(dep)
            lts = lifetimes_of(dep)
            chain = " -> ".join([reg["implementation"]] + path)
            if "scoped" in lts and dep not in reported:
                reported.add(dep)
                add("FAIL", "captive-dependency", reg["service"],
                    f"singleton holds scoped '{dep}' ({chain}); it becomes a singleton and keeps stale per-request state. "
                    "Make the consumer scoped, or inject a scope factory and create a scope per unit of work")
            if "transient" in lts:
                if len(path) == 1:
                    add("WARN", "captive-transient", reg["service"],
                        f"singleton holds transient '{dep}'; it lives as long as the singleton. "
                        "Fine only if it is stateless and thread-safe")
                for nxt in sorted({d for r in by_service.get(dep, []) if r["lifetime"] == "transient" for d in r["depends_on"]}):
                    queue.append((nxt, path + [nxt]))

    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (order[f["severity"]], f["rule"], f["service"], f["message"]))
    counts = {lt: sum(1 for r in regs if r["lifetime"] == lt) for lt in ("singleton", "scoped", "transient")}
    return {
        "schema_version": 1,
        "tool": TOOL,
        "mode": "manifest",
        "ok": not any(f["severity"] == "FAIL" for f in findings),
        "name": name,
        "registrations": len(regs),
        "services": len(services),
        "external": sorted(external),
        "lifetimes": counts,
        "findings": findings,
    }


def allowed(rel: str, globs: list[str]) -> bool:
    base = rel.rsplit("/", 1)[-1]
    return any(fnmatch.fnmatchcase(rel, g) or fnmatch.fnmatchcase(base, g) for g in globs)


def iter_files(paths: list[Path]) -> list[tuple[Path, str]]:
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
    return sorted(files, key=lambda x: (str(x[0].parent), x[1]))


def scan_locator(paths: list[Path], allow: list[str]) -> dict:
    findings = []
    scanned = 0
    skipped_allowed = []
    for full, rel in iter_files(paths):
        patterns = LOCATOR_PATTERNS.get(full.suffix.lower())
        if not patterns:
            continue
        if allowed(rel, allow):
            skipped_allowed.append(rel)
            continue
        scanned += 1
        try:
            text = full.read_text(encoding="utf-8", errors="replace")
        except OSError as exc:
            raise InputProblem(f"cannot read {full}: {exc.strerror}") from exc
        compiled = [re.compile(p) for p in patterns]
        for no, line in enumerate(text.splitlines(), 1):
            if COMMENT_START.match(line):
                continue
            if any(c.search(line) for c in compiled):
                findings.append({"severity": "FAIL", "rule": "service-locator", "file": rel, "line": no,
                                 "code": line.strip()[:160]})
    findings.sort(key=lambda f: (f["file"], f["line"]))
    return {
        "schema_version": 1,
        "tool": TOOL,
        "mode": "locator",
        "ok": not findings,
        "files_scanned": scanned,
        "allowed_files": sorted(skipped_allowed),
        "allow_globs": allow,
        "findings": findings,
    }


def render_manifest(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    lines = [f"{'PASS' if report['ok'] else 'FAIL'}: {report['name']}: {fails} fail, {warns} warn",
             f"{report['registrations']} registrations of {report['services']} services "
             f"(singleton {report['lifetimes']['singleton']}, scoped {report['lifetimes']['scoped']}, "
             f"transient {report['lifetimes']['transient']}), {len(report['external'])} external"]
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['service']}: {f['message']}")
    return "\n".join(lines)


def render_locator(report: dict) -> str:
    n = len(report["findings"])
    verdict = "PASS" if report["ok"] else "FAIL"
    lines = [f"{verdict}: {n} service-locator call(s) in {report['files_scanned']} file(s) scanned",
             f"allowed composition-root files: {', '.join(report['allowed_files']) or 'none'}"]
    for f in report["findings"]:
        lines.append(f"[FAIL] service-locator: {f['file']}:{f['line']}: {f['code']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="mode", required=True)
    m = sub.add_parser("manifest", help="lint a registration manifest")
    m.add_argument("file", type=Path)
    m.add_argument("--json", action="store_true", help="print a JSON report")
    loc = sub.add_parser("locator", help="scan source text for service-locator calls")
    loc.add_argument("paths", type=Path, nargs="+")
    loc.add_argument("--allow", action="append", default=[], metavar="GLOB",
                     help="file glob (relative path or file name) where resolving is allowed, e.g. a composition root")
    loc.add_argument("--no-default-allow", action="store_true", help="do not allow the default composition-root files")
    loc.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if args.mode == "manifest":
            report = analyse_manifest(*parse(load(args.file)))
            text = render_manifest(report)
        else:
            globs = ([] if args.no_default_allow else list(DEFAULT_ALLOW)) + list(args.allow)
            report = scan_locator(args.paths, globs)
            text = render_locator(report)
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
