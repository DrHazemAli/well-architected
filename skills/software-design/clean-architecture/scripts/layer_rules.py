#!/usr/bin/env python3
"""Check layer dependency rules and DTO boundaries from source imports.

Usage:
    python3 scripts/layer_rules.py RULES.yaml [--json]

Input: a YAML (or JSON) rules file. Paths are relative to the rules file's folder unless `root`
overrides it:

    root: ../shop
    layers:
      - name: domain
        paths: ["src/modules/*/domain/**"]
        namespaces: ["shop.domain", "Shop.Domain"]
        allow: [domain, shared-kernel]
      - name: application
        paths: ["src/modules/*/application/**"]
        namespaces: ["shop.application", "Shop.Application"]
        allow: [application, domain, shared-kernel]
      - name: infrastructure
        paths: ["src/modules/*/infrastructure/**"]
        namespaces: ["shop.infrastructure", "Shop.Infrastructure"]
        allow: [infrastructure, application, domain, shared-platform]
      - name: interface
        paths: ["src/modules/*/interface/**"]
        allow: [interface, application, shared-platform]
      - name: shared-kernel
        paths: ["src/shared/kernel/**"]
        allow: [shared-kernel]
    framework_imports: [typeorm, hibernate, gorm.io, sqlx, diesel, sqlalchemy, fastapi]
    forbid:
      - from: ["**/dto/**", "**/*.dto.*", "**/api/**"]
        to: ["**/domain/**", "**/infrastructure/**"]
        message: "DTOs must not import domain entities or persistence types"
    exceptions:
      - path: src/modules/legacy/**
        rule: layer-violation
        owner: payments
        remove_by: "2026-06-30"
        reason: "port extraction tracked in PAY-184"

Rules:
  * First matching layer wins. A file that matches no layer is ignored.
  * `allow` is an allowlist. Omit it to allow every layer; cycles are still reported.
  * `framework_imports` fails when a domain import contains a listed substring.
  * `forbid` fails when a source path matches `from` and the target path or import matches `to`.
  * `exceptions` downgrade matching findings to WARN. `owner` and `remove_by` are required.
  * `rust_crate_root` is the directory `crate::` resolves to (default: `root/src`).
  * `ignore` skips file globs entirely; use it for generated code, not real violations.

Import extraction: regex on text, one import per match. Python `import`/`from`; TypeScript and
JavaScript `from`, side-effect `import`, dynamic `import()` and `require()`; Go import blocks;
Rust `use crate::`, `super::`, `self::` and `mod`; Java/Kotlin `import`; C# `using`. Comments
whose line starts with `//`, `#`, `*` or `/*` are skipped. Relative imports resolve by path;
absolute imports resolve by the longest matching namespace prefix. Unmatched imports are external.

Findings: `layer-violation` (A imports B and B is not allowed from A), `framework-in-domain`,
`forbidden-import`, and `layer-cycle` (a directed cycle between layers). Exit 0 when there is no
FAIL, 1 when there is at least one FAIL, 2 for invalid input. `--json` prints
`schema_version`, `tool`, `ok`, `files`, `layers`, `findings` and `warnings`.

Deterministic: standard library plus PyYAML; files, layers and findings are sorted; no clock,
randomness or network. Source files are read as text, never imported or executed.
"""
from __future__ import annotations

import argparse
import fnmatch
import json
import os
import re
import sys
from pathlib import Path

try:
    import yaml
except ImportError:  # pragma: no cover
    sys.exit("PyYAML is required: pip install pyyaml")

TOOL = "layer-rules"
SKIP_DIRS = {".git", "node_modules", "vendor", "dist", "build", "bin", "obj", "out", "target",
             ".venv", "__pycache__", ".mypy_cache", ".pytest_cache"}
SOURCE_SUFFIXES = (".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".go", ".rs", ".java",
                   ".kt", ".cs")
TS_SUFFIXES = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs")
PY_SUFFIXES = (".py",)
GO_SUFFIXES = (".go",)
RUST_SUFFIXES = (".rs",)
JVM_SUFFIXES = (".java", ".kt")
CS_SUFFIXES = (".cs",)


class RulesError(Exception):
    pass


def glob_regex(pattern: str) -> re.Pattern[str]:
    """Translate a path glob where ** spans directories and * stays inside one segment."""
    out = ["^"]
    i = 0
    while i < len(pattern):
        if pattern.startswith("**/", i):
            out.append("(?:.*/)?")
            i += 3
        elif pattern.startswith("**", i):
            out.append(".*")
            i += 2
        elif pattern[i] == "*":
            out.append("[^/]*")
            i += 1
        elif pattern[i] == "?":
            out.append("[^/]")
            i += 1
        else:
            out.append(re.escape(pattern[i]))
            i += 1
    out.append("$")
    return re.compile("".join(out))


def matches(path: str, patterns: list[str]) -> bool:
    return any(fnmatch.fnmatchcase(path, pattern) for pattern in patterns)


def as_list(value: object, where: str) -> list[str]:
    if not isinstance(value, list) or not all(isinstance(item, str) and item for item in value):
        raise RulesError(f"{where} must be a list of non-empty strings")
    return value


def load_rules(path: Path) -> dict:
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise RulesError(f"cannot read {path}: {exc}") from exc
    except yaml.YAMLError as exc:
        raise RulesError(f"{path}: invalid YAML: {exc}") from exc
    if not isinstance(data, dict):
        raise RulesError("rules file must be a mapping")
    allowed = {"root", "layers", "framework_imports", "forbid", "exceptions", "rust_crate_root",
               "ignore"}
    extra = set(data) - allowed
    if extra:
        raise RulesError(f"unknown keys: {sorted(extra)}")
    root_value = data.get("root")
    if not isinstance(root_value, str) or not root_value:
        raise RulesError("root must be a non-empty string")
    root = (path.parent / root_value).resolve()
    if not root.is_dir():
        raise RulesError(f"root does not exist or is not a directory: {root}")
    layers_value = data.get("layers")
    if not isinstance(layers_value, list) or not layers_value:
        raise RulesError("layers must be a non-empty list")
    names: set[str] = set()
    layers: list[dict] = []
    for index, layer in enumerate(layers_value):
        where = f"layers[{index}]"
        if not isinstance(layer, dict):
            raise RulesError(f"{where} must be a mapping")
        extra = set(layer) - {"name", "paths", "namespaces", "allow"}
        if extra:
            raise RulesError(f"{where}: unknown keys {sorted(extra)}")
        name = layer.get("name")
        if not isinstance(name, str) or not re.fullmatch(r"[a-z][a-z0-9-]*", name):
            raise RulesError(f"{where}.name must be lowercase-kebab-case")
        if name in names:
            raise RulesError(f"duplicate layer '{name}'")
        names.add(name)
        paths = as_list(layer.get("paths"), f"{where}.paths")
        namespaces = as_list(layer.get("namespaces", []), f"{where}.namespaces")
        allow = as_list(layer["allow"], f"{where}.allow") if "allow" in layer else None
        layers.append({"name": name, "paths": paths, "namespaces": namespaces, "allow": allow,
                       "regexes": [glob_regex(item) for item in paths]})
    for layer in layers:
        for target in layer["allow"] or []:
            if target not in names:
                raise RulesError(f"layer '{layer['name']}' allows unknown layer '{target}'")
    framework_imports = as_list(data.get("framework_imports", []), "framework_imports")
    forbid: list[dict] = []
    forbid_value = data.get("forbid", [])
    if not isinstance(forbid_value, list):
        raise RulesError("forbid must be a list")
    for index, rule in enumerate(forbid_value):
        where = f"forbid[{index}]"
        if not isinstance(rule, dict):
            raise RulesError(f"{where} must be a mapping")
        extra = set(rule) - {"from", "to", "message"}
        if extra:
            raise RulesError(f"{where}: unknown keys {sorted(extra)}")
        source = as_list(rule.get("from"), f"{where}.from")
        target = as_list(rule.get("to"), f"{where}.to")
        message = rule.get("message", "forbidden import")
        if not isinstance(message, str) or not message:
            raise RulesError(f"{where}.message must be a non-empty string")
        forbid.append({"from": source, "to": target, "message": message,
                       "from_regex": [glob_regex(item) for item in source],
                       "to_regex": [glob_regex(item) for item in target]})
    exceptions: list[dict] = []
    exceptions_value = data.get("exceptions", [])
    if not isinstance(exceptions_value, list):
        raise RulesError("exceptions must be a list")
    for index, exc in enumerate(exceptions_value):
        where = f"exceptions[{index}]"
        if not isinstance(exc, dict):
            raise RulesError(f"{where} must be a mapping")
        extra = set(exc) - {"path", "rule", "owner", "remove_by", "reason"}
        if extra:
            raise RulesError(f"{where}: unknown keys {sorted(extra)}")
        for key in ("path", "rule", "owner", "remove_by"):
            if not isinstance(exc.get(key), str) or not exc[key]:
                raise RulesError(f"{where}.{key} must be a non-empty string")
        exceptions.append(exc)
    rust_crate_root = data.get("rust_crate_root")
    if rust_crate_root is not None and (not isinstance(rust_crate_root, str) or not rust_crate_root):
        raise RulesError("rust_crate_root must be a non-empty string")
    ignore = as_list(data.get("ignore", []), "ignore")
    return {"root": root, "layers": layers, "framework_imports": framework_imports,
            "forbid": forbid, "exceptions": exceptions, "rust_crate_root": rust_crate_root,
            "ignore": ignore}


def layer_for_path(rel: str, layers: list[dict]) -> str | None:
    for layer in layers:
        if any(regex.fullmatch(rel) for regex in layer["regexes"]):
            return layer["name"]
    return None


def layer_for_namespace(module: str, layers: list[dict]) -> str | None:
    best: tuple[int, str] | None = None
    for layer in layers:
        for namespace in layer["namespaces"]:
            if module == namespace or module.startswith(namespace + ".") or \
                    module.startswith(namespace + "::") or module.startswith(namespace + "/") or \
                    module.startswith(namespace + "\\"):
                if best is None or len(namespace) > best[0]:
                    best = (len(namespace), layer["name"])
    return best[1] if best else None


def strip_rust_generics(module: str) -> str:
    module = module.split("{", 1)[0].strip()
    module = re.sub(r"\s+as\s+\w+$", "", module)
    return module.rstrip(":")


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


def resolve_module(source: Path, module: str, rules: dict) -> tuple[str | None, str] | None:
    root: Path = rules["root"]
    layers: list[dict] = rules["layers"]
    source_rel = source.relative_to(root).as_posix()
    module = module.strip()
    if not module or module in {".", "..", "*"}:
        return None
    if module.startswith("crate::"):
        crate = (root / (rules["rust_crate_root"] or "src")).resolve()
        parts = [part for part in strip_rust_generics(module[7:]).split("::") if part]
        if parts and (parts[-1][:1].isupper() or parts[-1] == "*"):
            parts = parts[:-1]
        base = crate
        for part in parts:
            base = base / part
        found = find_file(base, RUST_SUFFIXES)
        if found is not None and found.is_relative_to(root):
            rel = found.relative_to(root).as_posix()
            return layer_for_path(rel, layers), rel
        rel = base.relative_to(root).as_posix() if base.is_relative_to(root) else module
        return layer_for_namespace(module, layers), rel
    if module.startswith("super::") or module.startswith("self::"):
        base = source.parent
        rest = module
        while rest.startswith("super::"):
            base = base.parent
            rest = rest[7:]
        if rest.startswith("self::"):
            rest = rest[6:]
        for part in [part for part in strip_rust_generics(rest).split("::") if part]:
            base = base / part
        found = find_file(base, RUST_SUFFIXES)
        if found is not None and found.is_relative_to(root):
            rel = found.relative_to(root).as_posix()
            return layer_for_path(rel, layers), rel
        return None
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
            return layer_for_path(rel, layers), rel
        return None
    namespace_layer = layer_for_namespace(module, layers)
    if namespace_layer is not None:
        return namespace_layer, module.replace(".", "/")
    # Absolute Python or source-root import: try the import path under the root and root/src.
    for prefix in (root, root / "src"):
        base = prefix / module.replace(".", "/").replace("\\", "/")
        found = find_file(base, SOURCE_SUFFIXES)
        if found is not None and found.is_relative_to(root):
            rel = found.relative_to(root).as_posix()
            return layer_for_path(rel, layers), rel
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
        elif suffix in GO_SUFFIXES:
            match = re.match(r'\s*(?:import\s+)?(?:[A-Za-z_]\w*\s+)?"([^"]+)"\s*$', line)
            if match:
                modules.append(match.group(1))
        elif suffix in RUST_SUFFIXES:
            match = re.match(r"\s*use\s+([^;]+);", line)
            if match:
                modules.append(match.group(1).strip())
        elif suffix in JVM_SUFFIXES:
            match = re.match(r"\s*import\s+(?:static\s+)?([\w.]+)(?:\.\*)?\s*;?", line)
            if match:
                modules.append(match.group(1))
        elif suffix in CS_SUFFIXES:
            match = re.match(r"\s*(?:global\s+)?using\s+(?:static\s+)?"
                             r"(?:[A-Za-z_]\w*\s*=\s*)?([\w.]+)\s*;", line)
            if match:
                modules.append(match.group(1))
        for module in modules:
            module = module.strip()
            if module:
                found.append((number, module))
    return found


def source_files(rules: dict) -> list[tuple[Path, str]]:
    root: Path = rules["root"]
    layers: list[dict] = rules["layers"]
    files: list[tuple[Path, str]] = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(name for name in dirnames if name not in SKIP_DIRS)
        for filename in sorted(filenames):
            path = Path(dirpath) / filename
            if path.suffix not in SOURCE_SUFFIXES:
                continue
            rel = path.relative_to(root).as_posix()
            if matches(rel, rules["ignore"]):
                continue
            layer = layer_for_path(rel, layers)
            if layer is not None:
                files.append((path, layer))
    return sorted(files, key=lambda item: item[0].relative_to(root).as_posix())


def exception_for(finding: dict, exceptions: list[dict]) -> dict | None:
    for exc in exceptions:
        if exc["rule"] not in {"*", finding["kind"]}:
            continue
        if fnmatch.fnmatchcase(finding["file"], exc["path"]):
            return exc
    return None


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


def run(path: Path) -> tuple[int, dict]:
    rules = load_rules(path)
    root: Path = rules["root"]
    findings: list[dict] = []
    warnings: list[dict] = []
    edges: dict[str, set[str]] = {layer["name"]: set() for layer in rules["layers"]}
    files = source_files(rules)
    for source, source_layer in files:
        text = source.read_text(encoding="utf-8", errors="replace")
        source_rel = source.relative_to(root).as_posix()
        for line, module in extract_imports(source, text):
            lowered = module.lower()
            if source_layer == "domain" and any(
                    pattern.lower() in lowered for pattern in rules["framework_imports"]):
                findings.append({
                    "kind": "framework-in-domain", "file": source_rel, "line": line,
                    "import": module, "from": source_layer, "to": "external",
                    "message": "domain imports a framework or infrastructure library",
                })
            resolved = resolve_module(source, module, rules)
            if resolved is None:
                continue
            target_layer, target_ref = resolved
            if target_layer is None:
                continue
            edges[source_layer].add(target_layer)
            allow = next(layer["allow"] for layer in rules["layers"]
                         if layer["name"] == source_layer)
            if allow is not None and target_layer not in allow:
                allowed = ", ".join(allow) if allow else "nothing"
                findings.append({
                    "kind": "layer-violation", "file": source_rel, "line": line,
                    "import": module, "from": source_layer, "to": target_layer,
                    "message": f"layer '{target_layer}' is not allowed from '{source_layer}' "
                               f"(allowed: {allowed})",
                })
            for rule in rules["forbid"]:
                if not any(regex.fullmatch(source_rel) for regex in rule["from_regex"]):
                    continue
                candidates = [target_ref, module, module.replace(".", "/") + "/"]
                if any(regex.fullmatch(candidate) for regex in rule["to_regex"]
                       for candidate in candidates):
                    findings.append({
                        "kind": "forbidden-import", "file": source_rel, "line": line,
                        "import": module, "from": source_layer, "to": target_layer,
                        "message": rule["message"],
                    })
    for cycle in detect_cycles(edges):
        findings.append({
            "kind": "layer-cycle", "file": "<layers>", "line": 0,
            "import": " -> ".join(cycle), "from": cycle[0], "to": cycle[-1],
            "message": "layer cycle: " + " -> ".join(cycle),
        })
    kept: list[dict] = []
    for finding in findings:
        exc = exception_for(finding, rules["exceptions"])
        if exc is None:
            kept.append(finding)
        else:
            warnings.append({**finding, "warning": f"exception owned by {exc['owner']} "
                                                   f"until {exc['remove_by']}"})
    kept.sort(key=lambda item: (item["file"], item["line"], item["kind"], item["import"]))
    warnings.sort(key=lambda item: (item["file"], item["line"], item["kind"], item["import"]))
    payload = {
        "schema_version": 1,
        "tool": TOOL,
        "ok": not kept,
        "files": len(files),
        "layers": [layer["name"] for layer in rules["layers"]],
        "findings": kept,
        "warnings": warnings,
    }
    return (0 if not kept else 1), payload


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check layer dependency rules from imports.")
    parser.add_argument("rules", help="YAML or JSON rules file")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    path = Path(args.rules)
    try:
        code, payload = run(path)
    except RulesError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps(payload, indent=2, sort_keys=True))
        return code
    status = "PASS" if payload["ok"] else "FAIL"
    print(f"{status}: {payload['files']} files, {len(payload['layers'])} layers, "
          f"{len(payload['findings'])} fail, {len(payload['warnings'])} warn")
    for finding in payload["findings"]:
        print(f"[FAIL] {finding['kind']}: {finding['file']}:{finding['line']} imports "
              f"{finding['import']} ({finding['message']})")
    for warning in payload["warnings"]:
        print(f"[WARN] {warning['kind']}: {warning['file']}:{warning['line']} imports "
              f"{warning['import']} ({warning['warning']})")
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
