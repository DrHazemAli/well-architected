#!/usr/bin/env python3
"""Check a project directory for supply-chain gaps: unpinned GitHub Actions, workflows without a
permissions block, manifests without lockfiles, and (optionally) SBOM licenses outside an allowlist.

Usage:
    python3 scripts/supply_chain_check.py DIR [--sbom BOM.json --allow-license ID ... |
        --license-allowlist FILE] [--missing-permissions warn|fail] [--trust-owner OWNER ...] [--json]

Input:
  DIR      a project checkout. Files are read as text; nothing is imported, built or executed.
           Directories skipped: .git, node_modules, vendor, dist, build, target, .venv, venv,
           __pycache__, .tox.
  --sbom   a CycloneDX JSON SBOM. Components are read from "components" (nested
           "components" too); licenses from components[].licenses[], where each entry is
           {"license": {"id": SPDX-ID}} or {"license": {"name": TEXT}} or {"expression": SPDX-EXPR}
           (field names as in the CycloneDX JSON format, cyclonedx.org).
  --allow-license / --license-allowlist   SPDX ids (or exact license names, or "ID WITH EXCEPTION"
           terms) that policy allows. The file form takes one entry per line; '#' starts a comment.

Rules (FAIL makes the exit code 1; WARN does not):
  Workflows (.github/workflows/*.yml|yaml) and composite actions (action.yml|yaml anywhere):
  FAIL unpinned-action      `uses: owner/repo[/path]@REF` where REF is not a full 40-hex-character
                            commit SHA (tags, branches and short SHAs are mutable or ambiguous).
                            GitHub's "Secure use reference" says to pin actions to a full-length
                            commit SHA.
  WARN unpinned-action      the same, for an owner passed with --trust-owner (GitHub: tag only if
                            you trust the action's creator).
  FAIL unpinned-docker      `uses: docker://IMAGE` without an @sha256:<64 hex> digest.
  FAIL missing-ref          `uses: owner/repo` with no @REF.
  ok                        `uses: ./local/path` (same repository) is not checked.
  WARN|FAIL missing-permissions   no top-level `permissions:` and at least one job without its own
                            `permissions:` (the GITHUB_TOKEN then gets the repository default).
                            WARN by default; --missing-permissions fail makes it FAIL.
  WARN|FAIL broad-permissions     `permissions: write-all` at workflow or job level (same severity
                            switch as missing-permissions).
  WARN pull-request-target  the workflow triggers on pull_request_target (GitHub: avoid it unless
                            necessary; never check out untrusted code in it).
  FAIL unparseable-workflow a workflow file that is not valid YAML.

  Manifests (lockfile looked up in the manifest's folder, then each parent up to DIR, so a
  workspace root lockfile counts):
  FAIL missing-lockfile     package.json with dependencies/devDependencies/optionalDependencies/
                            peerDependencies entries and none of package-lock.json,
                            npm-shrinkwrap.json, yarn.lock, pnpm-lock.yaml, bun.lock, bun.lockb.
  FAIL missing-lockfile     go.mod with a `require` directive and no go.sum next to it.
  FAIL missing-lockfile     Cargo.toml for a binary (src/main.rs, src/bin/ or [[bin]]) with
                            dependencies and no Cargo.lock.
  WARN missing-lockfile     Cargo.toml for a library only (Cargo.lock does not reach consumers).
  FAIL missing-lockfile     composer.json with require/require-dev entries and no composer.lock
                            (WARN when "type": "library").
  FAIL missing-lockfile     pyproject.toml that declares dependencies ([project] dependencies or
                            [tool.poetry.dependencies] beyond python) with none of poetry.lock,
                            uv.lock, pdm.lock, Pipfile.lock, pylock.toml, pylock.*.toml, and no
                            fully pinned requirements*.txt in the same folder.
  FAIL unpinned-requirement a requirements*.txt line not pinned with == or === (and no lockfile in
                            the folder). `name @ URL` counts as pinned only with a sha256= or a
                            40-hex commit in the URL. Options (-r, -c, --hash ...) are skipped.

  SBOM (only with --sbom):
  FAIL license-missing      a component with no licenses.
  FAIL license-not-allowed  a license id/name not in the allowlist, or an SPDX expression that the
                            allowlist does not satisfy. Expression semantics follow SPDX (Annex
                            "SPDX license expressions"): precedence WITH > AND > OR, parentheses
                            override; OR needs one allowed side, AND needs both; `A WITH E` is
                            allowed when "A WITH E" or A is allowed. Ids compare case-insensitively.
                            Several entries in one licenses[] array must all be allowed.
  FAIL license-unparsed     an expression the parser cannot read (operators are case-sensitive).

Heuristic limits: YAML/TOML/JSON are matched with regexes or parsed structurally as noted; a
manifest whose dependencies come from includes, templates or generated files may be missed. The
tool does not resolve tags to SHAs, check that a SHA belongs to the action's repository rather than
a fork, verify signatures or provenance, or look up vulnerabilities.

Exit codes: 0 no FAIL findings, 1 at least one FAIL, 2 invalid input.
Deterministic: standard library plus PyYAML (workflows); sorted traversal; no clock or network.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

TOOL = "supply-chain-check"
SKIP_DIRS = {".git", "node_modules", "vendor", "dist", "build", "target", ".venv", "venv", "__pycache__", ".tox"}
SHA40 = re.compile(r"^[0-9a-fA-F]{40}$")
HEX_SHORT = re.compile(r"^[0-9a-fA-F]{7,39}$")
DIGEST = re.compile(r"@sha256:[0-9a-f]{64}$")
USES = re.compile(r"""^\s*(?:-\s+)?uses:\s*(['"]?)([^'"\s#]+)\1""")
NPM_LOCKS = ("package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "bun.lockb")
PY_LOCKS = ("poetry.lock", "uv.lock", "pdm.lock", "Pipfile.lock", "pylock.toml")
REQ_NAME = re.compile(r"^requirements[\w.-]*\.txt$")


class InputProblem(Exception):
    pass


def walk(root: Path):
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        for name in sorted(filenames):
            yield Path(dirpath) / name


def rel(root: Path, path: Path) -> str:
    return path.relative_to(root).as_posix()


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace")


# ---------------------------------------------------------------- workflows

def check_uses(ref: str, trusted: set[str]) -> tuple[str, str, str] | None:
    """Return (severity, rule, message) for one `uses:` value, or None when it is pinned."""
    if ref.startswith("./") or ref.startswith("../"):
        return None
    if ref.startswith("docker://"):
        if DIGEST.search(ref):
            return None
        return ("FAIL", "unpinned-docker", f"{ref} has no @sha256 digest; a tag can be re-pointed")
    if "@" not in ref:
        return ("FAIL", "missing-ref", f"{ref} has no @ref; pin a full 40-character commit SHA")
    target, version = ref.rsplit("@", 1)
    if SHA40.match(version):
        return None
    owner = target.split("/", 1)[0].lower()
    kind = "a short SHA" if HEX_SHORT.match(version) else "a tag or branch"
    severity = "WARN" if owner in trusted else "FAIL"
    suffix = " (owner trusted with --trust-owner)" if severity == "WARN" else ""
    return (severity, "unpinned-action",
            f"{ref} is pinned to {kind}, not a full 40-character commit SHA{suffix}")


def triggers(doc: dict) -> set[str]:
    on = doc.get("on", doc.get(True))  # PyYAML (YAML 1.1) reads a bare `on` key as True
    if isinstance(on, str):
        return {on}
    if isinstance(on, list):
        return {str(x) for x in on}
    if isinstance(on, dict):
        return {str(k) for k in on}
    return set()


def check_workflow(root: Path, path: Path, text: str, perm_severity: str, add) -> None:
    where = rel(root, path)
    try:
        import yaml
    except ImportError as exc:  # pragma: no cover
        raise InputProblem("PyYAML is required to read workflows: pip install pyyaml") from exc
    try:
        doc = yaml.safe_load(text)
    except yaml.YAMLError as exc:
        add("FAIL", "unparseable-workflow", where, f"not valid YAML: {str(exc).splitlines()[0]}")
        return
    if not isinstance(doc, dict):
        add("FAIL", "unparseable-workflow", where, "not a workflow mapping")
        return
    jobs = doc.get("jobs") if isinstance(doc.get("jobs"), dict) else {}
    top = doc.get("permissions")
    if top == "write-all":
        add(perm_severity, "broad-permissions", where, "workflow-level permissions: write-all; grant only the scopes each job needs")
    for job_id in sorted(jobs, key=str):
        job = jobs[job_id] if isinstance(jobs[job_id], dict) else {}
        if job.get("permissions") == "write-all":
            add(perm_severity, "broad-permissions", f"{where} job {job_id}", "permissions: write-all; grant only the scopes this job needs")
    if top is None:
        missing = sorted(str(j) for j in jobs if not (isinstance(jobs[j], dict) and "permissions" in jobs[j]))
        if missing:
            add(perm_severity, "missing-permissions", where,
                f"no top-level permissions block and job(s) {', '.join(missing)} set none; "
                "start from `permissions: contents: read` and widen per job")
    if "pull_request_target" in triggers(doc):
        add("WARN", "pull-request-target", where,
            "triggers on pull_request_target, which runs with the base repository's token and secrets; "
            "never check out or run the pull request's code in it")


def scan_uses(root: Path, path: Path, text: str, trusted: set[str], add) -> int:
    count = 0
    for number, line in enumerate(text.splitlines(), 1):
        match = USES.match(line)
        if not match:
            continue
        count += 1
        result = check_uses(match.group(2), trusted)
        if result:
            severity, rule, message = result
            add(severity, rule, f"{rel(root, path)}:{number}", message)
    return count


# ---------------------------------------------------------------- manifests

def has_lock(root: Path, folder: Path, names: tuple[str, ...]) -> bool:
    current = folder
    while True:
        if any((current / n).exists() for n in names):
            return True
        if current == root:
            return False
        current = current.parent


def npm_has_deps(text: str) -> bool:
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return False
    if not isinstance(data, dict):
        return False
    return any(isinstance(data.get(k), dict) and data[k]
               for k in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"))


def toml_section(text: str, header: str) -> str | None:
    match = re.search(rf"(?m)^\[{re.escape(header)}\]\s*$", text)
    if not match:
        return None
    rest = text[match.end():]
    nxt = re.search(r"(?m)^\[", rest)
    return rest[: nxt.start()] if nxt else rest


def pyproject_has_deps(text: str) -> bool:
    project = toml_section(text, "project")
    if project:
        match = re.search(r"(?ms)^dependencies\s*=\s*\[(.*?)\]", project)
        if match and re.search(r"['\"]", match.group(1)):
            return True
    poetry = toml_section(text, "tool.poetry.dependencies")
    if poetry:
        keys = re.findall(r"(?m)^\s*([A-Za-z0-9_.-]+)\s*=", poetry)
        if any(k.lower() != "python" for k in keys):
            return True
    return False


def unpinned_requirements(text: str) -> list[tuple[int, str]]:
    bad = []
    for number, raw in enumerate(text.splitlines(), 1):
        line = raw.split(" #", 1)[0].strip()
        if not line or line.startswith("#") or line.startswith("-") or line.startswith("\\"):
            continue
        line = line.rstrip("\\").strip()
        if " @ " in line or line.startswith("git+") or "://" in line:
            if "sha256=" in line or re.search(r"@[0-9a-fA-F]{40}\b", line):
                continue
            bad.append((number, line.split(";")[0].strip()))
            continue
        spec = line.split(";")[0]
        if re.search(r"===?\s*[^\s,*]+$", spec.strip()) and "," not in spec and "*" not in spec:
            continue
        bad.append((number, spec.strip()))
    return bad


def check_manifests(root: Path, files: list[Path], add) -> int:
    count = 0
    for path in files:
        name, folder, where = path.name, path.parent, rel(root, path)
        if name == "package.json":
            count += 1
            if npm_has_deps(read(path)) and not has_lock(root, folder, NPM_LOCKS):
                add("FAIL", "missing-lockfile", where, "dependencies declared but no package-lock.json, "
                    "npm-shrinkwrap.json, yarn.lock, pnpm-lock.yaml or bun.lock(b); installs resolve fresh versions")
        elif name == "go.mod":
            count += 1
            if re.search(r"(?m)^\s*require\b", read(path)) and not (folder / "go.sum").exists():
                add("FAIL", "missing-lockfile", where, "require directives but no go.sum; module checksums are not recorded")
        elif name == "Cargo.toml":
            count += 1
            text = read(path)
            deps = any(toml_section(text, h) and toml_section(text, h).strip()
                       for h in ("dependencies", "workspace.dependencies"))
            if not deps or has_lock(root, folder, ("Cargo.lock",)):
                continue
            binary = (folder / "src" / "main.rs").exists() or (folder / "src" / "bin").is_dir() or "[[bin]]" in text
            if binary:
                add("FAIL", "missing-lockfile", where, "binary crate with dependencies but no Cargo.lock; builds are not reproducible")
            else:
                add("WARN", "missing-lockfile", where, "library crate without Cargo.lock; CI and contributors may build different dependency versions")
        elif name == "composer.json":
            count += 1
            try:
                data = json.loads(read(path))
            except json.JSONDecodeError:
                data = {}
            data = data if isinstance(data, dict) else {}
            deps = any(isinstance(data.get(k), dict) and data[k] for k in ("require", "require-dev"))
            if deps and not (folder / "composer.lock").exists():
                severity = "WARN" if data.get("type") == "library" else "FAIL"
                add(severity, "missing-lockfile", where, "require entries but no composer.lock")
        elif name == "pyproject.toml":
            count += 1
            if not pyproject_has_deps(read(path)):
                continue
            locks = any((folder / n).exists() for n in PY_LOCKS) or any(folder.glob("pylock.*.toml"))
            reqs = [p for p in sorted(folder.iterdir()) if p.is_file() and REQ_NAME.match(p.name)]
            pinned_reqs = reqs and all(not unpinned_requirements(read(p)) for p in reqs)
            if not locks and not pinned_reqs:
                add("FAIL", "missing-lockfile", where, "dependencies declared but no poetry.lock, uv.lock, pdm.lock, "
                    "Pipfile.lock, pylock.toml or fully pinned requirements file")
        elif REQ_NAME.match(name):
            count += 1
            if any((folder / n).exists() for n in PY_LOCKS):
                continue
            for number, spec in unpinned_requirements(read(path)):
                add("FAIL", "unpinned-requirement", f"{where}:{number}", f"'{spec}' is not pinned with ==; installs can pick a new release")
    return count


# ---------------------------------------------------------------- SBOM licenses

class ExprError(Exception):
    pass


def tokenize(expr: str) -> list[str]:
    return re.findall(r"\(|\)|[^\s()]+", expr)


def evaluate(expr: str, allowed: set[str]) -> tuple[bool, list[str]]:
    """Return (allowed?, license terms that were not allowed) for an SPDX expression."""
    tokens = tokenize(expr)
    pos = 0
    rejected: list[str] = []

    def peek():
        return tokens[pos] if pos < len(tokens) else None

    def take():
        nonlocal pos
        if pos >= len(tokens):
            raise ExprError("unexpected end of expression")
        pos += 1
        return tokens[pos - 1]

    def atom() -> bool:
        token = take()
        if token == "(":
            value = or_expr()
            if take() != ")":
                raise ExprError("missing )")
            return value
        if token in ("AND", "OR", "WITH", ")"):
            raise ExprError(f"unexpected {token}")
        if peek() == "WITH":
            take()
            exception = take()
            if exception in ("AND", "OR", "WITH", "(", ")"):
                raise ExprError("WITH needs an exception id")
            term = f"{token} WITH {exception}"
            ok = term.lower() in allowed or token.lower() in allowed
            if not ok:
                rejected.append(term)
            return ok
        ok = token.lower() in allowed
        if not ok:
            rejected.append(token)
        return ok

    def and_expr() -> bool:
        value = atom()
        while peek() == "AND":
            take()
            right = atom()
            value = value and right
        return value

    def or_expr() -> bool:
        value = and_expr()
        while peek() == "OR":
            take()
            right = and_expr()
            value = value or right
        return value

    if not tokens:
        raise ExprError("empty expression")
    result = or_expr()
    if pos != len(tokens):
        raise ExprError(f"unexpected {tokens[pos]}")
    return result, rejected


def components(items, prefix=""):
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict):
            continue
        label = f"{item.get('name', '?')}@{item.get('version', '?')}"
        yield prefix + label, item
        yield from components(item.get("components"), prefix + label + " > ")


def check_sbom(path: Path, allowed: set[str], add) -> int:
    try:
        bom = json.loads(path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
    except json.JSONDecodeError as exc:
        raise InputProblem(f"{path} is not valid JSON: {exc}") from exc
    if not isinstance(bom, dict) or bom.get("bomFormat") != "CycloneDX":
        raise InputProblem(f"{path} is not a CycloneDX JSON SBOM (bomFormat must be \"CycloneDX\")")
    count = 0
    for label, comp in components(bom.get("components")):
        count += 1
        where = f"sbom {label}"
        licenses = comp.get("licenses")
        if not isinstance(licenses, list) or not licenses:
            add("FAIL", "license-missing", where, "no licenses; the component cannot be cleared")
            continue
        for entry in licenses:
            entry = entry if isinstance(entry, dict) else {}
            if "expression" in entry:
                try:
                    ok, rejected = evaluate(str(entry["expression"]), allowed)
                except ExprError as exc:
                    add("FAIL", "license-unparsed", where, f"'{entry['expression']}': {exc}")
                    continue
                if not ok:
                    add("FAIL", "license-not-allowed", where,
                        f"'{entry['expression']}' is not satisfied by the allowlist (rejected: {', '.join(sorted(set(rejected)))})")
            elif isinstance(entry.get("license"), dict):
                lic = entry["license"]
                term = lic.get("id") or lic.get("name")
                if not term:
                    add("FAIL", "license-missing", where, "license entry without id or name")
                elif str(term).lower() not in allowed:
                    kind = "id" if lic.get("id") else "name"
                    add("FAIL", "license-not-allowed", where, f"license {kind} '{term}' is not in the allowlist")
            else:
                add("FAIL", "license-missing", where, "licenses entry has neither license nor expression")
    return count


# ---------------------------------------------------------------- main

def load_allowlist(values: list[str], file: Path | None) -> set[str]:
    allowed = {v.strip().lower() for v in values if v.strip()}
    if file is not None:
        try:
            for line in file.read_text(encoding="utf-8").splitlines():
                line = line.split("#", 1)[0].strip()
                if line:
                    allowed.add(line.lower())
        except OSError as exc:
            raise InputProblem(f"cannot read {file}: {exc.strerror}") from exc
    return allowed


def analyse(root: Path, sbom: Path | None, allowed: set[str], perm_severity: str, trusted: set[str]) -> dict:
    findings: list[dict] = []

    def add(severity: str, rule: str, where: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "where": where, "message": message})

    files = list(walk(root))
    workflows = [p for p in files if p.suffix in (".yml", ".yaml")
                 and (rel(root, p).startswith(".github/workflows/") or p.stem == "action")]
    uses_count = 0
    for path in workflows:
        text = read(path)
        uses_count += scan_uses(root, path, text, trusted, add)
        if rel(root, path).startswith(".github/workflows/"):
            check_workflow(root, path, text, perm_severity, add)
    manifest_count = check_manifests(root, files, add)
    component_count = check_sbom(sbom, allowed, add) if sbom else 0

    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (order[f["severity"]], f["rule"], f["where"], f["message"]))
    return {
        "schema_version": 1,
        "tool": TOOL,
        "ok": not any(f["severity"] == "FAIL" for f in findings),
        "root": root.name or str(root),
        "workflow_files": len(workflows),
        "uses_references": uses_count,
        "manifests": manifest_count,
        "sbom_components": component_count,
        "findings": findings,
    }


def render(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    verdict = "PASS" if report["ok"] else "FAIL"
    lines = [f"{verdict}: supply chain of {report['root']}: {fails} fail, {warns} warn",
             f"scanned {report['workflow_files']} workflow/action files ({report['uses_references']} uses), "
             f"{report['manifests']} manifests, {report['sbom_components']} SBOM components"]
    lines += [f"[{f['severity']}] {f['rule']}: {f['where']}: {f['message']}" for f in report["findings"]]
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("root", type=Path, help="project directory")
    parser.add_argument("--sbom", type=Path, help="CycloneDX JSON SBOM to check against the license allowlist")
    parser.add_argument("--allow-license", action="append", default=[], metavar="ID",
                        help="allowed SPDX id, license name or 'ID WITH EXCEPTION' (repeatable)")
    parser.add_argument("--license-allowlist", type=Path, metavar="FILE", help="file with one allowed license per line")
    parser.add_argument("--missing-permissions", choices=("warn", "fail"), default="warn",
                        help="severity for workflows without a permissions block (default warn)")
    parser.add_argument("--trust-owner", action="append", default=[], metavar="OWNER",
                        help="action owner whose tag pins are only a WARN (repeatable)")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if not args.root.is_dir():
            raise InputProblem(f"{args.root} is not a directory")
        allowed = load_allowlist(args.allow_license, args.license_allowlist)
        if args.sbom and not allowed:
            raise InputProblem("--sbom needs a license allowlist (--allow-license or --license-allowlist)")
        if allowed and not args.sbom:
            raise InputProblem("a license allowlist was given without --sbom")
        report = analyse(args.root.resolve(), args.sbom, allowed, args.missing_permissions.upper(),
                         {o.lower() for o in args.trust_owner})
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
