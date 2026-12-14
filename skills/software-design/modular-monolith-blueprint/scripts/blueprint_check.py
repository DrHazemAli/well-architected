#!/usr/bin/env python3
"""Check a modular-monolith blueprint and repository tree.

Usage:
    python3 scripts/blueprint_check.py BLUEPRINT.yaml [--json]

Input: a YAML (or JSON) manifest that declares the project type, module API style, layer layout,
DTO policy, repository-port layer, edge adapter, shared paths, composition root and modules:

    schema_version: 1
    root: shop
    blueprint: modular-monolith
    module_api: api-folder
    layer_layout: in-module
    dto_policy: boundary-specific
    repository_ports: domain
    edge_adapter: interface
    shared_style: kernel-and-platform
    shared_paths: [src/shared/kernel, src/shared/platform]
    composition_root: src/bootstrap
    data_ownership: true
    modules:
      - name: ordering
        path: src/modules/ordering
        owns: [ordering]
      - name: billing
        path: src/modules/billing
        owns: [billing]

Checks:
  * Manifest schema, required enums and required paths.
  * Module API entry exists for the chosen style.
  * Required layer folders exist for the chosen layout and edge adapter.
  * Module A may import module B only through B's public API; anything else is a deep import.
  * The module import graph has no cycles.
  * Shared paths do not import a module.
  * Schema-qualified SQL under a module writes only tables that module owns.
  * The composition root exists.

Import extraction: relative TypeScript/JavaScript and Python imports resolve by path; absolute
imports resolve by the module name appearing as a path segment. This is a static heuristic, not a
compiler. Dynamic imports, reflection, ORM relationships and SQL built at run time are not seen.

Exit codes: 0 no FAIL findings, 1 at least one FAIL, 2 invalid input. `--json` prints
`schema_version`, `tool`, `ok`, `modules`, `files`, `findings` and `warnings`.

Deterministic: standard library plus PyYAML; files and findings are sorted; no clock, randomness or
network. Source files are read as text, never imported or executed.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

try:
    import yaml
except ImportError:  # pragma: no cover
    sys.exit("PyYAML is required: pip install pyyaml")

TOOL = "blueprint-check"
SKIP_DIRS = {".git", "node_modules", "vendor", "dist", "build", "bin", "obj", "out", "target",
             ".venv", "__pycache__"}
SOURCE_SUFFIXES = (".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".go", ".rs", ".java",
                   ".kt", ".cs")
TS_SUFFIXES = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs")
PY_SUFFIXES = (".py",)
BLUEPRINTS = {"modular-monolith", "layered-service", "hexagonal-service", "vertical-slice"}
API_STYLES = {"api-folder", "root-plus-internal", "contracts-project"}
LAYER_LAYOUTS = {"in-module", "separate-projects"}
DTO_POLICIES = {"boundary-specific", "application-only", "api-only"}
REPO_PORTS = {"domain", "application"}
EDGE_ADAPTERS = {"interface", "presentation", "web", "entrypoints"}
SHARED_STYLES = {"kernel-and-platform", "building-blocks", "seedwork", "common", "none"}
REQUIRED = {"schema_version", "root", "blueprint", "module_api", "layer_layout", "dto_policy",
            "repository_ports", "edge_adapter", "shared_style", "composition_root", "modules"}
SQL_RE = re.compile(r"\b(?:CREATE|ALTER|DROP)\s+TABLE\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?"
                    r"([A-Za-z_][\w.]*)", re.I)
DML_RE = re.compile(r"\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+([A-Za-z_][\w.]*)", re.I)


class BlueprintError(Exception):
    pass


def as_list(value: object, where: str) -> list[str]:
    if not isinstance(value, list) or not all(isinstance(item, str) and item for item in value):
        raise BlueprintError(f"{where} must be a list of non-empty strings")
    return value


def load_manifest(path: Path) -> dict:
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise BlueprintError(f"cannot read {path}: {exc}") from exc
    except yaml.YAMLError as exc:
        raise BlueprintError(f"{path}: invalid YAML: {exc}") from exc
    if not isinstance(data, dict):
        raise BlueprintError("manifest must be a mapping")
    extra = set(data) - REQUIRED - {"shared_paths", "data_ownership"}
    if extra:
        raise BlueprintError(f"unknown keys: {sorted(extra)}")
    missing = REQUIRED - set(data)
    if missing:
        raise BlueprintError(f"missing keys: {sorted(missing)}")
    if data["schema_version"] != 1:
        raise BlueprintError("schema_version must be 1")
    choices = {
        "blueprint": BLUEPRINTS, "module_api": API_STYLES, "layer_layout": LAYER_LAYOUTS,
        "dto_policy": DTO_POLICIES, "repository_ports": REPO_PORTS,
        "edge_adapter": EDGE_ADAPTERS, "shared_style": SHARED_STYLES,
    }
    for key, allowed in choices.items():
        if data[key] not in allowed:
            raise BlueprintError(f"{key} must be one of {sorted(allowed)}")
    root_value = data["root"]
    if not isinstance(root_value, str) or not root_value:
        raise BlueprintError("root must be a non-empty string")
    root = (path.parent / root_value).resolve()
    if not root.is_dir():
        raise BlueprintError(f"root does not exist or is not a directory: {root}")
    modules_value = data["modules"]
    if not isinstance(modules_value, list) or not modules_value:
        raise BlueprintError("modules must be a non-empty list")
    modules: list[dict] = []
    names: set[str] = set()
    for index, module in enumerate(modules_value):
        where = f"modules[{index}]"
        if not isinstance(module, dict):
            raise BlueprintError(f"{where} must be a mapping")
        extra = set(module) - {"name", "path", "owns"}
        if extra:
            raise BlueprintError(f"{where}: unknown keys {sorted(extra)}")
        name = module.get("name")
        if not isinstance(name, str) or not re.fullmatch(r"[a-z][a-z0-9-]*", name):
            raise BlueprintError(f"{where}.name must be lowercase-kebab-case")
        if name in names:
            raise BlueprintError(f"duplicate module '{name}'")
        names.add(name)
        module_path = module.get("path")
        if not isinstance(module_path, str) or not module_path:
            raise BlueprintError(f"{where}.path must be a non-empty string")
        owns = as_list(module.get("owns", []), f"{where}.owns")
        absolute = (root / module_path).resolve()
        if not absolute.is_dir() or not absolute.is_relative_to(root):
            raise BlueprintError(f"{where}.path is not a directory under root: {module_path}")
        modules.append({"name": name, "path": module_path.rstrip("/"), "owns": owns})
    shared_style = data["shared_style"]
    shared_paths = as_list(data.get("shared_paths", []), "shared_paths")
    if shared_style != "none" and not shared_paths:
        raise BlueprintError("shared_paths is required unless shared_style is none")
    for shared in shared_paths:
        if not (root / shared).is_dir():
            raise BlueprintError(f"shared path does not exist: {shared}")
    composition = data["composition_root"]
    if not isinstance(composition, str) or not composition:
        raise BlueprintError("composition_root must be a non-empty string")
    if not (root / composition).exists():
        raise BlueprintError(f"composition_root does not exist: {composition}")
    data_ownership = data.get("data_ownership", False)
    if not isinstance(data_ownership, bool):
        raise BlueprintError("data_ownership must be true or false")
    return {"path": path, "root": root, "manifest": data, "modules": modules,
            "shared_paths": shared_paths, "composition_root": composition,
            "data_ownership": data_ownership}


def find_file(base: Path, suffixes: tuple[str, ...]) -> Path | None:
    candidates = [base]
    candidates.extend(base.with_name(base.name + suffix) for suffix in suffixes)
    for suffix in suffixes:
        candidates.append(base / ("index" + suffix))
    candidates.append(base / "__init__.py")
    candidates.append(base / "mod.rs")
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    return None


def extract_imports(path: Path, text: str) -> list[tuple[int, str]]:
    suffix = path.suffix
    found: list[tuple[int, str]] = []
    for number, line in enumerate(text.splitlines(), 1):
        stripped = line.strip()
        if not stripped or stripped.startswith(("//", "#", "*", "/*")):
            continue
        modules: list[str] = []
        if suffix in TS_SUFFIXES:
            modules.extend(re.findall(r"""(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]""",
                                      line))
            modules.extend(re.findall(r"""^\s*import\s+['"]([^'"]+)['"]""", line))
        elif suffix in PY_SUFFIXES:
            match = re.match(r"\s*from\s+([.\w]+)\s+import\b", line)
            if match:
                modules.append(match.group(1))
            match = re.match(r"\s*import\s+([\w.]+)", line)
            if match:
                modules.append(match.group(1))
        elif suffix == ".go":
            match = re.match(r'\s*(?:import\s+)?(?:[A-Za-z_]\w*\s+)?"([^"]+)"\s*$', line)
            if match:
                modules.append(match.group(1))
        elif suffix == ".rs":
            match = re.match(r"\s*use\s+([^;]+);", line)
            if match:
                modules.append(match.group(1).strip())
        elif suffix in {".java", ".kt"}:
            match = re.match(r"\s*import\s+(?:static\s+)?([\w.]+)(?:\.\*)?\s*;?", line)
            if match:
                modules.append(match.group(1))
        elif suffix == ".cs":
            match = re.match(r"\s*(?:global\s+)?using\s+(?:static\s+)?"
                             r"(?:[A-Za-z_]\w*\s*=\s*)?([\w.]+)\s*;", line)
            if match:
                modules.append(match.group(1))
        for module in modules:
            if module.strip():
                found.append((number, module.strip()))
    return found


def module_for_path(rel: str, modules: list[dict]) -> str | None:
    best: tuple[int, str] | None = None
    for module in modules:
        prefix = module["path"] + "/"
        if rel == module["path"] or rel.startswith(prefix):
            if best is None or len(module["path"]) > best[0]:
                best = (len(module["path"]), module["name"])
    return best[1] if best else None


def module_for_import(module: str, modules: list[dict]) -> str | None:
    lowered = module.lower()
    for module_info in modules:
        name = module_info["name"].lower()
        if re.search(rf"(^|[./\\:]){re.escape(name)}([./\\:]|$)", lowered):
            return module_info["name"]
    return None


def resolve_import(source: Path, module: str, root: Path, modules: list[dict]) -> tuple[str | None, str]:
    module = module.strip()
    if module.startswith("."):
        if source.suffix in PY_SUFFIXES:
            dots = len(module) - len(module.lstrip("."))
            base = source.parent
            for _ in range(max(0, dots - 1)):
                base = base.parent
            rest = module.lstrip(".").replace(".", "/")
            found = find_file(base / rest if rest else base, PY_SUFFIXES)
        else:
            base = (source.parent / module).resolve()
            found = find_file(base, TS_SUFFIXES)
        if found is not None and found.is_relative_to(root):
            rel = found.relative_to(root).as_posix()
            return module_for_path(rel, modules), rel
        return None, module
    target = module_for_import(module, modules)
    if target is not None:
        return target, module.replace(".", "/").replace("\\", "/")
    return None, module


def public_target(target: str, target_module: str, manifest: dict, modules: list[dict]) -> bool:
    info = next(module for module in modules if module["name"] == target_module)
    prefix = info["path"].rstrip("/")
    style = manifest["module_api"]
    lowered = target.lower()
    if style == "api-folder":
        return "/api/" in f"/{lowered}/" or lowered.endswith("/api")
    if style == "contracts-project":
        return "/contracts/" in f"/{lowered}/"
    return "/internal/" not in f"/{lowered}/" and not any(
        f"/{layer}/" in f"/{lowered}/" for layer in ("domain", "application", "infrastructure",
                                                    "interface", "presentation", "web", "entrypoints"))


def api_entry_exists(module: dict, style: str, root: Path) -> bool:
    base = root / module["path"]
    if style == "api-folder":
        api = base / "api"
        if not api.is_dir():
            return False
        return any(api.glob("index.*")) or (api / "__init__.py").is_file() or \
            (api / "mod.rs").is_file() or (api / "api.go").is_file() or (api / "Api.cs").is_file()
    if style == "root-plus-internal":
        return (base / "internal").is_dir() and any(
            path.is_file() for path in base.iterdir() if path.name != "internal")
    return (base / "Contracts").is_dir() or (base / "contracts").is_dir()


def layer_dirs_exist(module: dict, manifest: dict, root: Path) -> list[str]:
    base = root / module["path"]
    if manifest["layer_layout"] == "in-module":
        names = ["domain", "application", "infrastructure", manifest["edge_adapter"]]
        return [name for name in names if not (base / name).is_dir()]
    existing = {path.name.casefold() for path in base.iterdir() if path.is_dir()}
    wanted = ["domain", "application", "infrastructure", manifest["edge_adapter"]]
    return [name for name in wanted if name.casefold() not in existing]


def detect_cycles(edges: dict[str, set[str]]) -> list[list[str]]:
    cycles: list[list[str]] = []
    seen: set[tuple[str, ...]] = set()

    def walk(node: str, stack: list[str]) -> None:
        if node in stack:
            cycle = stack[stack.index(node):] + [node]
            key = tuple(sorted(set(cycle)))
            if key not in seen:
                seen.add(key)
                cycles.append(cycle)
            return
        for target in sorted(edges.get(node, set())):
            walk(target, stack + [node])

    for node in sorted(edges):
        walk(node, [])
    return cycles


def check(manifest_path: Path) -> tuple[int, dict]:
    loaded = load_manifest(manifest_path)
    root: Path = loaded["root"]
    manifest = loaded["manifest"]
    modules: list[dict] = loaded["modules"]
    findings: list[dict] = []
    warnings: list[dict] = []
    shared_prefixes = [shared.rstrip("/") + "/" for shared in loaded["shared_paths"]]

    for module in modules:
        if not api_entry_exists(module, manifest["module_api"], root):
            findings.append({"kind": "missing-path", "file": module["path"], "line": 0,
                             "message": f"module '{module['name']}' has no public API entry for "
                                        f"{manifest['module_api']}"})
        missing = layer_dirs_exist(module, manifest, root)
        for name in missing:
            findings.append({"kind": "layer-order", "file": module["path"], "line": 0,
                             "message": f"module '{module['name']}' is missing layer folder '{name}'"})

    edges: dict[str, set[str]] = {module["name"]: set() for module in modules}
    files = 0
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(name for name in dirnames if name not in SKIP_DIRS)
        for filename in sorted(filenames):
            path = Path(dirpath) / filename
            if path.suffix not in SOURCE_SUFFIXES:
                continue
            files += 1
            rel = path.relative_to(root).as_posix()
            source_module = module_for_path(rel, modules)
            is_shared = any(rel.startswith(prefix) for prefix in shared_prefixes)
            text = path.read_text(encoding="utf-8", errors="replace")
            for line, imported in extract_imports(path, text):
                target_module, target_ref = resolve_import(path, imported, root, modules)
                if target_module is not None and is_shared:
                    findings.append({"kind": "shared-leak", "file": rel, "line": line,
                                     "message": f"shared code imports module '{target_module}'"})
                if source_module is None or target_module is None or source_module == target_module:
                    continue
                edges[source_module].add(target_module)
                if not public_target(target_ref, target_module, manifest, modules):
                    findings.append({"kind": "deep-import", "file": rel, "line": line,
                                     "message": f"module '{source_module}' imports "
                                                f"'{target_module}' outside its public API: {imported}"})
    for cycle in detect_cycles(edges):
        findings.append({"kind": "module-cycle", "file": "<modules>", "line": 0,
                         "message": "module cycle: " + " -> ".join(cycle)})
    if loaded["data_ownership"]:
        for module in modules:
            base = root / module["path"]
            for sql in sorted(base.rglob("*.sql")):
                text = sql.read_text(encoding="utf-8", errors="replace")
                for number, line in enumerate(text.splitlines(), 1):
                    for match in [*SQL_RE.finditer(line), *DML_RE.finditer(line)]:
                        name = match.group(1)
                        if "." not in name:
                            continue
                        schema = name.split(".", 1)[0]
                        owner = next((item["name"] for item in modules if schema in item["owns"]),
                                     None)
                        if owner != module["name"]:
                            findings.append({"kind": "foreign-table",
                                             "file": sql.relative_to(root).as_posix(),
                                             "line": number,
                                             "message": f"module '{module['name']}' writes "
                                                        f"{name}, owned by "
                                                        f"{owner or 'no declared module'}"})
    findings.sort(key=lambda item: (item["file"], item["line"], item["kind"], item["message"]))
    payload = {"schema_version": 1, "tool": TOOL, "ok": not findings,
               "modules": [module["name"] for module in modules], "files": files,
               "findings": findings, "warnings": warnings}
    return (0 if not findings else 1), payload


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check a modular-monolith blueprint.")
    parser.add_argument("blueprint", help="YAML or JSON blueprint manifest")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        code, payload = check(Path(args.blueprint))
    except BlueprintError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps(payload, indent=2, sort_keys=True))
        return code
    status = "PASS" if payload["ok"] else "FAIL"
    print(f"{status}: {len(payload['modules'])} modules, {payload['files']} files, "
          f"{len(payload['findings'])} fail, {len(payload['warnings'])} warn")
    for finding in payload["findings"]:
        print(f"[FAIL] {finding['kind']}: {finding['file']}:{finding['line']} "
              f"({finding['message']})")
    for warning in payload["warnings"]:
        print(f"[WARN] {warning['kind']}: {warning['file']}:{warning['line']} "
              f"({warning['message']})")
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
