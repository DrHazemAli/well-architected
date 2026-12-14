#!/usr/bin/env python3
"""Compare two OpenAPI 3.x documents and classify every change as breaking, risky or additive.

Usage:
    python3 scripts/openapi_diff.py OLD.yaml NEW.yaml [--allow RULE ...] [--allow-deprecated-removal]
                                    [--strict-enums] [--json]

Input: two OpenAPI 3.0 or 3.1 documents (YAML or JSON), each a single bundled file. Local
references ("$ref": "#/components/...", JSON Pointer with ~0 and ~1 escapes) are resolved before
comparison; a reference cycle is compared by name once and not followed again. External
references (other files or URLs) are rejected as invalid input: bundle the document first.

Operations are matched by HTTP method and path template, with parameter names in the template
ignored ("/orders/{id}" matches "/orders/{orderId}"); path parameters are matched by position.
Parameters are matched by name and location ("in"); operation-level parameters override
path-level ones. Schemas are compared recursively through properties, items and allOf (allOf
members are merged). oneOf/anyOf are compared only as a whole: any change is a WARN.

Direction matters. A request schema may accept more (widen) but not less; a response schema may
promise less variety (narrow) but not more, and may not drop what it promised.

Rules (FAIL = breaking for existing clients; WARN = may break some clients; INFO = additive):
  FAIL removed-path            a path template is gone (every operation under it)
  FAIL removed-operation       a method on a path is gone
  FAIL removed-success-response a 1xx/2xx/3xx status code (or range like 2XX) is gone
  WARN removed-error-response  a 4xx/5xx/default response is gone
  WARN added-success-response  a new success status code clients may not handle
  FAIL new-required-param      a parameter is new and required, or optional -> required
  WARN removed-param           a parameter is gone (clients still send it)
  FAIL new-required-body       a request body became required
  FAIL removed-media-type      a request or response media type is gone
  FAIL new-required-field      a request property is newly required
  WARN removed-request-field   a request property is gone (servers that reject unknown fields break clients)
  FAIL removed-response-field  a response property is gone
  FAIL response-field-optional a response property is no longer required (clients relied on it)
  FAIL type-changed            request accepts fewer types, or response may return a type it did not
                               (adding "null" to a response, removing it from a request, string <-> integer...).
                               integer counts as a subset of number.
  WARN format-changed          the "format" changed (for example int32 -> int64)
  FAIL enum-value-removed      a request enum lost a value clients may send
  WARN enum-value-added        a response enum gained a value: clients with exhaustive switches or
                               strict enum deserialisation fail on it (FAIL with --strict-enums)
  WARN composition-changed     oneOf/anyOf changed (compare by hand)
  FAIL changed-auth            an old way to authenticate (a security requirement alternative with its
                               scopes) no longer satisfies the new requirements, or auth became mandatory
  WARN operation-id-changed    generated SDK method names change
  INFO added-path, added-operation, added-optional-param, added-response-field, enum-value-added (request),
       enum-value-removed (response), deprecated (an operation or parameter newly marked deprecated)

Options:
  --allow RULE                 downgrade a FAIL rule to WARN (repeatable), for a planned major version
  --allow-deprecated-removal   removing an operation that the OLD document marked deprecated: true is a
                               WARN instead of a FAIL (your deprecation policy has run its course)
  --strict-enums               response enum additions are FAIL

Exit codes: 0 no FAIL, 1 at least one breaking change, 2 invalid input.
Limits: response headers, links, callbacks, webhooks, examples, discriminator mappings, readOnly /
writeOnly, pattern/min/max constraints and securityScheme definitions are not compared; semantic
changes with the same schema (a field that now means something else) are invisible to any diff.
Deterministic: standard library plus PyYAML for YAML input; no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

TOOL = "openapi-diff"
METHODS = ("get", "put", "post", "delete", "options", "head", "patch", "trace")
FAIL_RULES = {"removed-path", "removed-operation", "removed-success-response", "new-required-param",
              "new-required-body", "removed-media-type", "new-required-field", "removed-response-field",
              "response-field-optional", "type-changed", "enum-value-removed", "changed-auth"}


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
        raise InputProblem(f"{path}: the document must be a mapping")
    version = str(data.get("openapi", ""))
    if not re.match(r"^3\.\d+(\.\d+)?$", version):
        raise InputProblem(f"{path}: 'openapi' must be a 3.x version, got {data.get('openapi')!r}")
    if not isinstance(data.get("paths", {}), dict):
        raise InputProblem(f"{path}: 'paths' must be a mapping")
    return data


class Resolver:
    def __init__(self, doc: dict, label: str):
        self.doc, self.label = doc, label

    def pointer(self, ref: str):
        if not isinstance(ref, str) or not ref.startswith("#"):
            raise InputProblem(f"{self.label}: external $ref {ref!r} is not supported; bundle the document first")
        node = self.doc
        for raw in ref[1:].split("/")[1:]:
            part = raw.replace("~1", "/").replace("~0", "~")
            if isinstance(node, dict) and part in node:
                node = node[part]
            else:
                raise InputProblem(f"{self.label}: $ref {ref!r} does not resolve")
        return node

    def deref(self, node, seen: tuple = ()):
        """Follow a chain of $ref; returns (node, ref_names)."""
        refs = []
        while isinstance(node, dict) and "$ref" in node:
            ref = node["$ref"]
            if ref in seen or ref in refs:
                break
            refs.append(ref)
            node = self.pointer(ref)
        return node, tuple(refs)


def norm_path(path: str) -> tuple[str, list[str]]:
    names = re.findall(r"\{([^}]+)\}", path)
    return re.sub(r"\{[^}]+\}", "{}", path), names


def schema_types(s: dict) -> set | None:
    t = s.get("type")
    if t is None:
        types = None
    elif isinstance(t, list):
        types = set(map(str, t))
    else:
        types = {str(t)}
    if s.get("nullable") is True and types is not None:  # OpenAPI 3.0
        types = types | {"null"}
    return types


def accepted(t: str, types: set) -> bool:
    return t in types or (t == "integer" and "number" in types)


class Differ:
    def __init__(self, old: dict, new: dict, strict_enums: bool):
        self.old, self.new = old, new
        self.ro, self.rn = Resolver(old, "OLD"), Resolver(new, "NEW")
        self.strict_enums = strict_enums
        self.changes: list[dict] = []

    def add(self, severity: str, rule: str, where: str, message: str) -> None:
        self.changes.append({"severity": severity, "rule": rule, "where": where, "message": message})

    # ------------------------------------------------------------- schemas
    def merged(self, schema, resolver: Resolver, seen: tuple) -> tuple[dict, tuple]:
        schema, refs = resolver.deref(schema, seen)
        if not isinstance(schema, dict):
            return {}, refs
        if "allOf" not in schema:
            return schema, refs
        out = {k: v for k, v in schema.items() if k != "allOf"}
        props = dict(out.get("properties") or {})
        required = list(out.get("required") or [])
        for part in schema.get("allOf") or []:
            sub, sub_refs = self.merged(part, resolver, seen + refs)
            refs = refs + sub_refs
            props.update(sub.get("properties") or {})
            required += [r for r in sub.get("required") or [] if r not in required]
            for k in ("type", "enum", "format", "items", "nullable"):
                if k in sub and k not in out:
                    out[k] = sub[k]
        if props:
            out["properties"] = props
        if required:
            out["required"] = required
        return out, refs

    def schema(self, old, new, where: str, direction: str, seen_old: tuple = (), seen_new: tuple = ()) -> None:
        # merged() stops at a $ref already on the stack, so a cycle ends as an opaque {"$ref": ...} node.
        o, ro = self.merged(old, self.ro, seen_old)
        n, rn = self.merged(new, self.rn, seen_new)
        seen_old, seen_new = seen_old + ro, seen_new + rn
        ot, nt = schema_types(o), schema_types(n)
        if ot is not None and nt is not None:
            if direction == "request":
                lost = sorted(t for t in ot if not accepted(t, nt))
                if lost:
                    self.add("FAIL", "type-changed", where,
                             f"request type {sorted(ot)} -> {sorted(nt)}: no longer accepts {', '.join(lost)}")
            else:
                gained = sorted(t for t in nt if not accepted(t, ot))
                if gained:
                    self.add("FAIL", "type-changed", where,
                             f"response type {sorted(ot)} -> {sorted(nt)}: may now return {', '.join(gained)}")
        elif ot is not None and nt is None and direction == "response":
            self.add("FAIL", "type-changed", where, f"response type {sorted(ot)} -> unconstrained")
        if o.get("format") != n.get("format") and o.get("format") is not None and n.get("format") is not None:
            self.add("WARN", "format-changed", where, f"format {o.get('format')} -> {n.get('format')}")
        oe, ne = o.get("enum"), n.get("enum")
        if isinstance(oe, list) and isinstance(ne, list):
            removed = [v for v in oe if v not in ne]
            added = [v for v in ne if v not in oe]
            if direction == "request":
                if removed:
                    self.add("FAIL", "enum-value-removed", where, f"request no longer accepts {json.dumps(removed)}")
                if added:
                    self.add("INFO", "enum-value-added", where, f"request also accepts {json.dumps(added)}")
            else:
                if added:
                    self.add("FAIL" if self.strict_enums else "WARN", "enum-value-added", where,
                             f"response may now return {json.dumps(added)}; clients with exhaustive handling must accept unknown values")
                if removed:
                    self.add("INFO", "enum-value-removed", where, f"response no longer returns {json.dumps(removed)}")
        elif isinstance(oe, list) and ne is None and direction == "response":
            self.add("WARN", "enum-value-added", where, "response enum removed: any value may now be returned")
        elif oe is None and isinstance(ne, list) and direction == "request":
            self.add("FAIL", "enum-value-removed", where, f"request now restricted to {json.dumps(ne)}")
        for key in ("oneOf", "anyOf"):
            if key in o or key in n:
                if json.dumps(o.get(key), sort_keys=True) != json.dumps(n.get(key), sort_keys=True):
                    self.add("WARN", "composition-changed", where, f"{key} changed; compare the alternatives by hand")
        op, np_ = o.get("properties") or {}, n.get("properties") or {}
        oreq, nreq = set(o.get("required") or []), set(n.get("required") or [])
        for name in sorted(set(op) | set(np_)):
            loc = f"{where}.{name}"
            if name in op and name not in np_:
                if direction == "response":
                    self.add("FAIL", "removed-response-field", loc, "response property removed")
                else:
                    self.add("WARN", "removed-request-field", loc, "request property removed; clients still send it")
                continue
            if name not in op:
                if direction == "request" and name in nreq:
                    self.add("FAIL", "new-required-field", loc, "new required request property")
                elif direction == "response":
                    self.add("INFO", "added-response-field", loc, "new response property")
                continue
            if direction == "request" and name in nreq and name not in oreq:
                self.add("FAIL", "new-required-field", loc, "request property became required")
            if direction == "response" and name in oreq and name not in nreq:
                self.add("FAIL", "response-field-optional", loc, "response property no longer required")
            self.schema(op[name], np_[name], loc, direction, seen_old, seen_new)
        if "items" in o and "items" in n:
            self.schema(o["items"], n["items"], f"{where}[]", direction, seen_old, seen_new)

    # ------------------------------------------------------------- operations
    def params(self, path_item: dict, op: dict, resolver: Resolver, names: list[str], rename: dict) -> dict:
        out = {}
        for source in (path_item.get("parameters") or [], op.get("parameters") or []):
            for raw in source:
                p, _ = resolver.deref(raw)
                if not isinstance(p, dict) or "name" not in p or "in" not in p:
                    continue
                name = p["name"]
                if p["in"] == "path":
                    name = rename.get(name, name)
                out[(str(p["in"]), str(name))] = p
        return out

    def content(self, old_c: dict, new_c: dict, where: str, direction: str) -> None:
        old_c, new_c = old_c or {}, new_c or {}
        for media in sorted(old_c):
            if media not in new_c:
                self.add("FAIL", "removed-media-type", where, f"{direction} media type {media} removed")
                continue
            self.schema((old_c[media] or {}).get("schema", {}), (new_c[media] or {}).get("schema", {}),
                        f"{where} {media}", direction)

    def security(self, doc: dict, op: dict):
        sec = op.get("security", doc.get("security"))
        if sec is None:
            return None  # no requirement declared anywhere: anonymous
        alts = []
        for req in sec:
            alts.append({str(k): frozenset(map(str, v or [])) for k, v in (req or {}).items()})
        return alts

    def compare_security(self, old_alts, new_alts, where: str) -> None:
        if new_alts is None or any(len(a) == 0 for a in new_alts):
            return  # anonymous access still allowed: nothing an old client did can be refused for auth
        if old_alts is None or any(len(a) == 0 for a in old_alts):
            self.add("FAIL", "changed-auth", where, "authentication became mandatory")
            return
        for old in old_alts:
            ok = any(set(new) <= set(old) and all(new[s] <= old[s] for s in new) for new in new_alts)
            if not ok:
                desc = " + ".join(f"{s}{sorted(old[s]) if old[s] else ''}" for s in sorted(old))
                self.add("FAIL", "changed-auth", where, f"clients authenticating with {desc} no longer satisfy any requirement")

    def operation(self, key: str, opath: str, npath: str, oitem: dict, nitem: dict, oop: dict, nop: dict) -> None:
        _, onames = norm_path(opath)
        _, nnames = norm_path(npath)
        rename = {n: o for o, n in zip(onames, nnames)}
        if oop.get("operationId") and nop.get("operationId") and oop["operationId"] != nop["operationId"]:
            self.add("WARN", "operation-id-changed", key, f"operationId {oop['operationId']} -> {nop['operationId']}")
        if nop.get("deprecated") is True and oop.get("deprecated") is not True:
            self.add("INFO", "deprecated", key, "operation newly deprecated")
        op_params = self.params(oitem, oop, self.ro, onames, {})
        np_params = self.params(nitem, nop, self.rn, nnames, rename)
        for pk in sorted(set(op_params) | set(np_params)):
            loc = f"{key} {pk[0]}:{pk[1]}"
            if pk in op_params and pk not in np_params:
                self.add("WARN", "removed-param", loc, "parameter removed; clients still send it")
                continue
            newp = np_params[pk]
            if pk not in op_params:
                if newp.get("required") is True:
                    self.add("FAIL", "new-required-param", loc, "new required parameter")
                else:
                    self.add("INFO", "added-optional-param", loc, "new optional parameter")
                continue
            oldp = op_params[pk]
            if newp.get("required") is True and oldp.get("required") is not True:
                self.add("FAIL", "new-required-param", loc, "parameter became required")
            if newp.get("deprecated") is True and oldp.get("deprecated") is not True:
                self.add("INFO", "deprecated", loc, "parameter newly deprecated")
            self.schema(oldp.get("schema", {}), newp.get("schema", {}), loc, "request")
        ob, _ = self.ro.deref(oop.get("requestBody")) if oop.get("requestBody") else (None, ())
        nb, _ = self.rn.deref(nop.get("requestBody")) if nop.get("requestBody") else (None, ())
        if isinstance(nb, dict) and nb.get("required") is True and not (isinstance(ob, dict) and ob.get("required") is True):
            self.add("FAIL", "new-required-body", key, "request body became required")
        if isinstance(ob, dict) and isinstance(nb, dict):
            self.content(ob.get("content"), nb.get("content"), f"{key} body", "request")
        oresp, nresp = oop.get("responses") or {}, nop.get("responses") or {}
        for code in sorted(set(map(str, oresp)) | set(map(str, nresp))):
            loc = f"{key} {code}"
            success = code[:1] in "123"
            if code in map(str, oresp) and code not in map(str, nresp):
                if success:
                    self.add("FAIL", "removed-success-response", loc, "success response removed")
                else:
                    self.add("WARN", "removed-error-response", loc, "documented response removed")
                continue
            if code not in map(str, oresp):
                if success:
                    self.add("WARN", "added-success-response", loc, "new success status; clients may not handle it")
                continue
            o_r, _ = self.ro.deref({str(k): v for k, v in oresp.items()}[code])
            n_r, _ = self.rn.deref({str(k): v for k, v in nresp.items()}[code])
            if isinstance(o_r, dict) and isinstance(n_r, dict):
                self.content(o_r.get("content"), n_r.get("content"), loc, "response")
        self.compare_security(self.security(self.old, oop), self.security(self.new, nop), key)

    def run(self, allow_deprecated: bool) -> None:
        def index(doc):
            out = {}
            for raw_path, item in (doc.get("paths") or {}).items():
                norm, _ = norm_path(str(raw_path))
                out[norm] = (str(raw_path), item or {})
            return out
        oi, ni = index(self.old), index(self.new)
        for norm in sorted(set(oi) | set(ni)):
            if norm not in ni:
                opath, oitem = oi[norm]
                oitem, _ = self.ro.deref(oitem)
                ops = [m for m in METHODS if m in oitem]
                deprecated = bool(ops) and all((oitem[m] or {}).get("deprecated") is True for m in ops)
                sev = "WARN" if allow_deprecated and deprecated else "FAIL"
                self.add(sev, "removed-path", opath, f"path removed ({', '.join(m.upper() for m in ops) or 'no operations'})"
                         + (" [was deprecated]" if deprecated else ""))
                continue
            if norm not in oi:
                self.add("INFO", "added-path", ni[norm][0], "new path")
                continue
            (opath, oitem), (npath, nitem) = oi[norm], ni[norm]
            oitem, _ = self.ro.deref(oitem)
            nitem, _ = self.rn.deref(nitem)
            for m in METHODS:
                key = f"{m.upper()} {npath if m in nitem else opath}"
                if m in oitem and m not in nitem:
                    deprecated = (oitem[m] or {}).get("deprecated") is True
                    sev = "WARN" if allow_deprecated and deprecated else "FAIL"
                    self.add(sev, "removed-operation", key, "operation removed" + (" [was deprecated]" if deprecated else ""))
                elif m in nitem and m not in oitem:
                    self.add("INFO", "added-operation", key, "new operation")
                elif m in oitem:
                    self.operation(key, opath, npath, oitem, nitem, oitem[m] or {}, nitem[m] or {})


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("old", type=Path, help="the published (old) OpenAPI document")
    parser.add_argument("new", type=Path, help="the proposed (new) OpenAPI document")
    parser.add_argument("--allow", action="append", default=[], metavar="RULE",
                        help="downgrade this FAIL rule to WARN (repeatable)")
    parser.add_argument("--allow-deprecated-removal", action="store_true",
                        help="removing operations marked deprecated in OLD is a WARN")
    parser.add_argument("--strict-enums", action="store_true", help="response enum additions are breaking")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        unknown = sorted(set(args.allow) - FAIL_RULES - {"enum-value-added"})
        if unknown:
            raise InputProblem(f"--allow: unknown rule(s) {', '.join(unknown)}; choose from {', '.join(sorted(FAIL_RULES))}")
        old, new = load(args.old), load(args.new)
        differ = Differ(old, new, args.strict_enums)
        differ.run(args.allow_deprecated_removal)
    except InputProblem as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    changes = []
    seen = set()
    for c in differ.changes:
        if c["severity"] == "FAIL" and c["rule"] in args.allow:
            c = {**c, "severity": "WARN", "message": c["message"] + " [allowed]"}
        ident = (c["severity"], c["rule"], c["where"], c["message"])
        if ident not in seen:
            seen.add(ident)
            changes.append(c)
    order = {"FAIL": 0, "WARN": 1, "INFO": 2}
    changes.sort(key=lambda c: (order[c["severity"]], c["where"], c["rule"], c["message"]))
    counts = {s: sum(1 for c in changes if c["severity"] == s) for s in ("FAIL", "WARN", "INFO")}
    ov = str((old.get("info") or {}).get("version", "?"))
    nv = str((new.get("info") or {}).get("version", "?"))
    report = {"schema_version": 1, "tool": TOOL, "ok": counts["FAIL"] == 0, "old_version": ov, "new_version": nv,
              "counts": counts, "allowed_rules": sorted(args.allow), "changes": changes}
    if args.json:
        print(json.dumps(report, indent=2, sort_keys=True))
    else:
        verdict = "PASS" if report["ok"] else "FAIL"
        print(f"{verdict}: {counts['FAIL']} breaking, {counts['WARN']} risky, {counts['INFO']} additive change(s) "
              f"(info.version {ov} -> {nv})")
        for c in changes:
            print(f"[{c['severity']}] {c['rule']}: {c['where']}: {c['message']}")
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
