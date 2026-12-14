#!/usr/bin/env python3
"""Classify the change between JSON Schema versions of an event as BACKWARD, FORWARD, FULL or NONE compatible.

Usage:
    python3 scripts/schema_compat.py OLD.json NEW.json [--mode BACKWARD] [--policy strict] [--json]
    python3 scripts/schema_compat.py V1.json V2.json V3.json --mode FULL_TRANSITIVE

Files are JSON Schema documents (JSON, or YAML with PyYAML), oldest first; the last file is the
candidate. Non-transitive modes compare the candidate with the file before it; *_TRANSITIVE modes
compare it with every earlier file.

Definitions (Confluent Schema Registry, "Schema Evolution and Compatibility"):
  BACKWARD  consumers using the new schema can read data produced with the last schema
            -> every instance valid under OLD is valid under NEW (NEW accepts a superset).
  FORWARD   data produced with a new schema can be read by consumers using the last schema
            -> every instance valid under NEW is valid under OLD (NEW accepts a subset).
  FULL      both. NONE: neither (no guarantee).
--mode is the level you require (default BACKWARD, the Schema Registry default); the check fails
when the result is weaker. Mode NONE never fails.

Each difference gets a BW and a FW verdict; the result is BW = all BW, FW = all FW.

Objects (properties, required, additionalProperties). Content model: closed when
additionalProperties is false, open when it is true or absent, partially open when it is a schema.
--policy strict (Schema Registry's default policy) assumes an open object may already carry any
undeclared property with any value; --policy lenient ignores the content model. These rules
reproduce Confluent's JSON Schema tables (blank cell = incompatible):

  change                    strict/open   strict/closed   lenient
  add optional property     FW            BW              BW FW
  remove optional property  BW            FW              BW FW
  add required property     FW            -               FW
  remove required property  BW            -               BW
For properties whose schema is {} or true (accepts anything), the open-model penalty does not apply.
Derived from the definitions above (not in Confluent's tables):
  make a property required  FW only        make a property optional  BW only
  close the model (true -> false)  FW only  open it (false -> true)  BW only
  adding or removing properties on a partially open object  NONE under strict (not analysed)

Values:
  type        type sets compared; "integer" counts as part of "number"; absent = any type.
              Widening (a superset, e.g. integer -> number, string -> [string, null]) is BW only,
              narrowing is FW only, any other change is NONE (Confluent: widen a scalar type BW,
              narrow FW; add a union variant BW, remove FW).
  enum/const  value sets: adding values BW only, removing values FW only, both NONE.
  bounds      minimum, exclusiveMinimum, minLength, minItems, minProperties and the max*
              counterparts: loosening BW only, tightening FW only, adding a bound FW only,
              removing it BW only.
  anyOf/oneOf variants compared as a set of whole subschemas: adding BW only, removing FW only.
  pattern, format, multipleOf, uniqueItems: adding FW only, removing BW only, changing NONE.
  properties, items (single schema), additionalProperties (schema): compared recursively.
  Ignored annotations: title, description, $comment, examples, default, deprecated, readOnly,
  writeOnly, $id.
  Every other keyword ($ref, $defs, definitions, allOf, not, if/then/else, patternProperties,
  dependentRequired, prefixItems, items as a list, ...): any change is NONE and is listed as
  "not analysed". $ref is NOT resolved: references and definitions are compared as text.

Exit codes: 0 the result meets --mode, 1 it does not, 2 invalid input.
Deterministic: standard library (PyYAML only for YAML files); no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

TOOL = "schema-compat"
MODES = ("BACKWARD", "BACKWARD_TRANSITIVE", "FORWARD", "FORWARD_TRANSITIVE", "FULL", "FULL_TRANSITIVE", "NONE")
ANNOTATIONS = {"title", "description", "$comment", "examples", "default", "deprecated", "readOnly", "writeOnly", "$id"}
LOWER = ("minimum", "exclusiveMinimum", "minLength", "minItems", "minProperties")
UPPER = ("maximum", "exclusiveMaximum", "maxLength", "maxItems", "maxProperties")
SIMPLE_CONSTRAINTS = ("pattern", "format", "multipleOf", "uniqueItems")
HANDLED = {"type", "enum", "const", "properties", "required", "additionalProperties", "items", "anyOf", "oneOf",
           *LOWER, *UPPER, *SIMPLE_CONSTRAINTS}


class InputProblem(Exception):
    pass


def load(path: Path):
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
    if path.suffix.lower() in (".yaml", ".yml"):
        try:
            import yaml  # PyYAML, only needed for YAML input
        except ImportError as exc:
            raise InputProblem("PyYAML is required for YAML input: pip install pyyaml") from exc
        try:
            data = yaml.safe_load(text)
        except yaml.YAMLError as exc:
            raise InputProblem(f"{path} is not valid YAML: {exc}") from exc
    else:
        try:
            data = json.loads(text)
        except json.JSONDecodeError as exc:
            raise InputProblem(f"{path} is not valid JSON: {exc}") from exc
    if not isinstance(data, (dict, bool)):
        raise InputProblem(f"{path} is not a JSON Schema (expected an object or a boolean)")
    return data


def canon(value) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


def norm(schema, path: str) -> dict:
    if schema is True:
        return {}
    if isinstance(schema, dict):
        return schema
    if schema is False:
        return {"not": {}}
    raise InputProblem(f"{path}: a subschema must be an object or a boolean, got {type(schema).__name__}")


def is_number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


class Comparer:
    def __init__(self, policy: str):
        self.policy = policy
        self.changes: list[dict] = []

    def add(self, path: str, change: str, bw: bool, fw: bool) -> None:
        self.changes.append({"path": path or "#", "change": change, "backward": bw, "forward": fw})

    # --- helpers -----------------------------------------------------------------------------
    @staticmethod
    def types(schema: dict, path: str):
        t = schema.get("type")
        if t is None:
            return None
        values = [t] if isinstance(t, str) else t
        if not isinstance(values, list) or not all(isinstance(v, str) for v in values):
            raise InputProblem(f"{path}/type must be a string or a list of strings")
        return set(values)

    @staticmethod
    def covers(a, b) -> bool:
        """Does type set a accept every instance that type set b accepts?"""
        if a is None:
            return True
        if b is None:
            return False
        return all(t in a or (t == "integer" and "number" in a) for t in b)

    @staticmethod
    def values(schema: dict):
        if "enum" in schema and not isinstance(schema["enum"], list):
            raise InputProblem("enum must be a list")
        if "const" in schema and "enum" in schema:
            return {canon(schema["const"])} & {canon(v) for v in schema["enum"]}
        if "const" in schema:
            return {canon(schema["const"])}
        if "enum" in schema:
            if not isinstance(schema["enum"], list):
                raise InputProblem("enum must be a list")
            return {canon(v) for v in schema["enum"]}
        return None

    @staticmethod
    def model(schema: dict) -> str:
        ap = schema.get("additionalProperties", True)
        if ap is False:
            return "closed"
        if ap is True or ap == {}:
            return "open"
        return "partial"

    @staticmethod
    def unconstrained(sub) -> bool:
        return sub is True or sub == {}

    # --- comparison --------------------------------------------------------------------------
    def compare(self, old, new, path: str) -> None:
        old, new = norm(old, path or "#"), norm(new, path or "#")
        self.compare_type(old, new, path)
        self.compare_values(old, new, path)
        self.compare_bounds(old, new, path)
        self.compare_simple(old, new, path)
        self.compare_variants(old, new, path)
        self.compare_object(old, new, path)
        self.compare_items(old, new, path)
        for key in sorted((set(old) | set(new)) - HANDLED - ANNOTATIONS):
            if canon(old.get(key)) != canon(new.get(key)):
                self.add(f"{path}/{key}", f"'{key}' changed (not analysed; review by hand)", False, False)

    def compare_type(self, old: dict, new: dict, path: str) -> None:
        a, b = self.types(old, path), self.types(new, path)
        if a == b:
            return
        bw, fw = self.covers(b, a), self.covers(a, b)
        desc = lambda s: "any" if s is None else "|".join(sorted(s))
        kind = "widened" if bw and not fw else "narrowed" if fw and not bw else "changed"
        self.add(f"{path}/type", f"type {kind}: {desc(a)} -> {desc(b)}", bw, fw)

    def compare_values(self, old: dict, new: dict, path: str) -> None:
        a, b = self.values(old), self.values(new)
        if a == b:
            return
        bw = b is None or (a is not None and a <= b)
        fw = a is None or (b is not None and b <= a)
        if a is None:
            change = "enum/const added"
        elif b is None:
            change = "enum/const removed"
        else:
            added, removed = len(b - a), len(a - b)
            change = f"enum values: {added} added, {removed} removed"
        self.add(f"{path}/enum", change, bw, fw)

    def compare_bounds(self, old: dict, new: dict, path: str) -> None:
        for key, lower in [(k, True) for k in LOWER] + [(k, False) for k in UPPER]:
            a, b = old.get(key), new.get(key)
            if a == b:
                continue
            if (a is not None and not is_number(a)) or (b is not None and not is_number(b)):
                self.add(f"{path}/{key}", f"'{key}' changed (non-numeric form not analysed)", False, False)
                continue
            if a is None:
                bw, fw, change = False, True, f"{key} {b} added"
            elif b is None:
                bw, fw, change = True, False, f"{key} {a} removed"
            else:
                looser = b < a if lower else b > a
                bw, fw = looser, not looser
                change = f"{key} {'loosened' if looser else 'tightened'}: {a} -> {b}"
            self.add(f"{path}/{key}", change, bw, fw)

    def compare_simple(self, old: dict, new: dict, path: str) -> None:
        for key in SIMPLE_CONSTRAINTS:
            a, b = old.get(key), new.get(key)
            if key == "uniqueItems":
                a, b = (True if a is True else None), (True if b is True else None)
            if canon(a) == canon(b):
                continue
            if a is None:
                self.add(f"{path}/{key}", f"{key} added", False, True)
            elif b is None:
                self.add(f"{path}/{key}", f"{key} removed", True, False)
            else:
                self.add(f"{path}/{key}", f"{key} changed", False, False)

    def compare_variants(self, old: dict, new: dict, path: str) -> None:
        for key in ("anyOf", "oneOf"):
            a, b = old.get(key), new.get(key)
            if canon(a) == canon(b):
                continue
            for value in (a, b):
                if value is not None and not isinstance(value, list):
                    raise InputProblem(f"{path}/{key} must be a list")
            sa = None if a is None else {canon(v) for v in a}
            sb = None if b is None else {canon(v) for v in b}
            if sa == sb:
                continue  # same variants, different order
            bw = sb is None or (sa is not None and sa <= sb)
            fw = sa is None or (sb is not None and sb <= sa)
            if sa is None or sb is None:
                change = f"{key} {'added' if sa is None else 'removed'}"
            else:
                change = f"{key} variants: {len(sb - sa)} added, {len(sa - sb)} removed"
            self.add(f"{path}/{key}", change, bw, fw)

    def compare_object(self, old: dict, new: dict, path: str) -> None:
        po, pn = old.get("properties") or {}, new.get("properties") or {}
        for label, props in (("old", po), ("new", pn)):
            if not isinstance(props, dict):
                raise InputProblem(f"{path}/properties in the {label} schema must be an object")
        ro, rn = old.get("required") or [], new.get("required") or []
        for label, req in (("old", ro), ("new", rn)):
            if not isinstance(req, list) or not all(isinstance(r, str) for r in req):
                raise InputProblem(f"{path}/required in the {label} schema must be a list of strings")
        ro, rn = set(ro), set(rn)
        mo, mn = self.model(old), self.model(new)
        lenient = self.policy == "lenient"

        for name in sorted(set(pn) - set(po)):
            where, req = f"{path}/properties/{name}", name in rn
            what = f"{'required' if req else 'optional'} property '{name}' added"
            if lenient:
                self.add(where, what, not req, True)
            elif mo == "partial":
                self.add(where, what + " to a partially open object (not analysed)", False, False)
            elif mo == "closed":
                self.add(where, what + " (closed model)", not req, False)
            else:
                bw = (not req) and self.unconstrained(pn[name])
                self.add(where, what + " (open model: old data may already carry it)", bw, True)
        for name in sorted(set(po) - set(pn)):
            where, req = f"{path}/properties/{name}", name in ro
            what = f"{'required' if req else 'optional'} property '{name}' removed"
            if lenient:
                self.add(where, what, True, not req)
            elif mn == "partial":
                self.add(where, what + " from a partially open object (not analysed)", False, False)
            elif mn == "closed":
                self.add(where, what + " (closed model)", False, not req)
            else:
                fw = (not req) and self.unconstrained(po[name])
                self.add(where, what + " (open model: new data may carry it with any value)", True, fw)
        moved = set(pn) ^ set(po)
        for name in sorted((rn - ro) - moved):
            self.add(f"{path}/required/{name}", f"property '{name}' made required", False, True)
        for name in sorted((ro - rn) - moved):
            self.add(f"{path}/required/{name}", f"property '{name}' made optional", True, False)
        for name in sorted(set(po) & set(pn)):
            self.compare(po[name], pn[name], f"{path}/properties/{name}")

        ao, an = old.get("additionalProperties", True), new.get("additionalProperties", True)
        if canon(ao) != canon(an):
            where = f"{path}/additionalProperties"
            if isinstance(ao, dict) and isinstance(an, dict):
                self.compare(ao, an, where)
            elif self.unconstrained(an):
                self.add(where, f"content model opened ({mo} -> open)", True, False)
            elif an is False or self.unconstrained(ao):
                self.add(where, f"content model narrowed ({mo} -> {mn})", False, True)
            else:  # false -> schema
                self.add(where, "content model widened (closed -> partially open)", True, False)

    def compare_items(self, old: dict, new: dict, path: str) -> None:
        a, b = old.get("items"), new.get("items")
        if canon(a) == canon(b):
            return
        if isinstance(a, list) or isinstance(b, list):
            self.add(f"{path}/items", "tuple-form items changed (not analysed; review by hand)", False, False)
            return
        self.compare({} if a is None else a, {} if b is None else b, f"{path}/items")


def level(bw: bool, fw: bool) -> str:
    return "FULL" if bw and fw else "BACKWARD" if bw else "FORWARD" if fw else "NONE"


def meets(mode: str, bw: bool, fw: bool) -> bool:
    base = mode.replace("_TRANSITIVE", "")
    return {"BACKWARD": bw, "FORWARD": fw, "FULL": bw and fw, "NONE": True}[base]


def analyse(paths: list[Path], mode: str, policy: str) -> dict:
    schemas = [load(p) for p in paths]
    candidate = len(schemas) - 1
    earlier = range(candidate) if mode.endswith("_TRANSITIVE") else [candidate - 1]
    comparisons = []
    for i in earlier:
        comparer = Comparer(policy)
        comparer.compare(schemas[i], schemas[candidate], "#")
        changes = sorted(comparer.changes, key=lambda c: (c["path"], c["change"]))
        bw = all(c["backward"] for c in changes)
        fw = all(c["forward"] for c in changes)
        comparisons.append({"old": paths[i].name, "new": paths[candidate].name, "level": level(bw, fw),
                            "backward": bw, "forward": fw, "changes": changes})
    bw = all(c["backward"] for c in comparisons)
    fw = all(c["forward"] for c in comparisons)
    return {"schema_version": 1, "tool": TOOL, "ok": meets(mode, bw, fw), "mode": mode, "policy": policy.upper(),
            "candidate": paths[candidate].name, "level": level(bw, fw), "comparisons": comparisons}


def render(report: dict) -> str:
    n = len(report["comparisons"])
    against = report["comparisons"][0]["old"] if n == 1 else f"{n} earlier versions"
    verdict = "PASS" if report["ok"] else "FAIL"
    lines = [f"{verdict}: {report['candidate']} is {report['level']} compatible with {against} "
             f"(required {report['mode']}, policy {report['policy']})"]
    for comp in report["comparisons"]:
        lines.append(f"{comp['old']} -> {comp['new']}: {comp['level']} ({len(comp['changes'])} change(s))")
        for c in comp["changes"]:
            mark = lambda ok: "yes" if ok else "no "
            lines.append(f"  BW {mark(c['backward'])} FW {mark(c['forward'])}  {c['path']}: {c['change']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("schemas", nargs="+", type=Path, help="schema versions, oldest first; the last is the candidate")
    parser.add_argument("--mode", default="BACKWARD", type=str.upper, choices=MODES,
                        help="required compatibility (default BACKWARD)")
    parser.add_argument("--policy", default="strict", type=str.lower, choices=("strict", "lenient"),
                        help="content-model policy for JSON Schema (default strict)")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if len(args.schemas) < 2:
            raise InputProblem("give at least two schema files, oldest first")
        report = analyse(args.schemas, args.mode, args.policy)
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
