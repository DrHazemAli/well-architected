#!/usr/bin/env python3
"""Estimate Prometheus time-series counts per metric and flag unbounded labels and naming problems.

Usage:
    python3 scripts/metric_cardinality.py METRICS.yaml   [--max-series N] [--max-total N] [--json]
    python3 scripts/metric_cardinality.py scrape.prom    [--max-series N] [--max-total N] [--json]

Input 1, declared label cardinalities (YAML or JSON):

    metrics:
      - name: http_server_request_duration_seconds
        type: histogram          # counter | gauge | histogram | summary | untyped
        buckets: 10              # histogram: configured upper bounds, not counting +Inf
        labels:
          method: 7              # number of distinct values the label can take
          route: 40              # templated route (/orders/{id}), not the raw path
          status_code: 12
      - name: cart_checkout_total
        type: counter
        labels:
          user_id: unbounded     # "unbounded" means the value set grows without limit

Input 2, a Prometheus text exposition file (a saved /metrics scrape, extension .prom or .txt):
observed series are counted per metric family, using the # TYPE lines to group _bucket, _sum and
_count samples of histograms and _sum, _count of summaries under their family.

Formulas:
  declared series per metric = product of label value counts x samples per label set, where samples
  per label set are 1 for counter, gauge and untyped; buckets + 1 (+Inf) + 2 (_sum, _count) for a
  classic histogram; quantiles + 2 for a summary (quantiles defaults to 0 when not given). These
  follow the exposition rules on prometheus.io: every unique label set is a new time series, a
  histogram x exposes x_bucket{le=...} including le="+Inf", x_sum and x_count, and a summary
  exposes x{quantile=...}, x_sum and x_count.
  observed series per family = number of distinct sample lines (name plus label set) in the file.

Rules (FAIL makes the exit code 1; WARN does not):
  FAIL unbounded-label     a label is declared "unbounded", or its name is an identifier that grows
                           without limit: user_id, customer_id, account_id, session_id, request_id,
                           trace_id, span_id, order_id, email, uuid, guid (prometheus.io: do not use labels
                           for user IDs, email addresses or other unbounded sets of values).
  FAIL id-like-values      in a scrape, a label's values look like identifiers (UUIDs, 16+ hex digits,
                           e-mail addresses) or raw paths with numeric or UUID segments.
  FAIL max-series          a metric's series count exceeds --max-series (default 1000, a team budget,
                           not a Prometheus limit).
  FAIL max-total           the sum over all metrics exceeds --max-total (only when given).
  FAIL reserved-label      a label name starts with "__" (reserved for Prometheus internal use).
  WARN high-cardinality    a metric has more than 100 series (prometheus.io instrumentation guidance:
                           over 100, or able to grow that large, consider fewer dimensions).
  WARN path-label          a label named url, uri, path or ip: bounded only if templated or bucketed.
  WARN name                a metric name outside [a-zA-Z_:][a-zA-Z0-9_:]* or a label name outside
                           [a-zA-Z_][a-zA-Z0-9_]* (the recommended character sets).
  WARN counter-suffix      a counter whose name does not end in _total.
  WARN base-unit           a name ending in _milliseconds, _ms, _microseconds, _us, _minutes, _hours,
                           _kilobytes, _megabytes, _gigabytes or _percent (use seconds, bytes, ratio).

Exit codes: 0 no FAIL, 1 at least one FAIL, 2 invalid input. Deterministic, standard library plus
PyYAML for YAML input. A scrape shows the series present at that moment, not how many can appear.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

TOOL = "metric-cardinality"
TYPES = {"counter", "gauge", "histogram", "summary", "untyped"}
METRIC_RE = re.compile(r"^[a-zA-Z_:][a-zA-Z0-9_:]*$")
LABEL_RE = re.compile(r"^[a-zA-Z_][a-zA-Z0-9_]*$")
UNBOUNDED_NAMES = {"user_id", "userid", "customer_id", "account_id", "session_id", "request_id", "trace_id",
                   "span_id", "order_id", "email", "uuid", "guid"}
PATH_NAMES = {"url", "uri", "path", "ip", "client_ip", "remote_addr"}
BAD_UNITS = ("_milliseconds", "_ms", "_microseconds", "_us", "_minutes", "_hours", "_kilobytes",
             "_megabytes", "_gigabytes", "_percent")
UUID_RE = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
HEX_RE = re.compile(r"^[0-9a-fA-F]{16,}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$")
RAW_PATH_RE = re.compile(r"/(\d+|[0-9a-fA-F-]{32,36})(/|$)")
SAMPLE_RE = re.compile(r'^([a-zA-Z_:][a-zA-Z0-9_:]*)\s*(\{.*\})?\s+(\S+)(\s+-?\d+)?\s*$')


class InputProblem(Exception):
    pass


def naming(name: str, kind: str, labels: list[str], add, declared_unbounded: frozenset = frozenset()) -> None:
    if not METRIC_RE.match(name):
        add("WARN", "name", name, f"metric name outside the recommended set [a-zA-Z_:][a-zA-Z0-9_:]*")
    if kind == "counter" and not name.endswith("_total"):
        add("WARN", "counter-suffix", name, "counter names end in _total")
    stem = name[:-len("_total")] if name.endswith("_total") else name
    for suffix in BAD_UNITS:
        if stem.endswith(suffix):
            add("WARN", "base-unit", name, f"'{suffix}' is not a base unit; use seconds, bytes or a 0-1 ratio")
            break
    for label in labels:
        if label.startswith("__"):
            add("FAIL", "reserved-label", name, f"label '{label}': names starting with __ are reserved")
        elif not LABEL_RE.match(label):
            add("WARN", "name", name, f"label '{label}' outside the recommended set [a-zA-Z_][a-zA-Z0-9_]*")
        if label in declared_unbounded:
            continue
        if label.lower() in UNBOUNDED_NAMES:
            add("FAIL", "unbounded-label", name, f"label '{label}' is an identifier with unbounded values; "
                "drop it, or record it in logs or traces instead")
        elif label.lower() in PATH_NAMES:
            add("WARN", "path-label", name, f"label '{label}' is bounded only if templated or bucketed")


def declared(data: dict, add) -> list[dict]:
    raw = data.get("metrics")
    if not isinstance(raw, list) or not raw:
        raise InputProblem("the file must contain a non-empty 'metrics' list")
    out = []
    seen = set()
    for index, item in enumerate(raw, 1):
        label = f"metrics[{index}]"
        if not isinstance(item, dict) or not isinstance(item.get("name"), str) or not item["name"]:
            raise InputProblem(f"{label} needs a name")
        name = item["name"]
        if name in seen:
            raise InputProblem(f"duplicate metric '{name}'")
        seen.add(name)
        kind = item.get("type", "untyped")
        if kind not in TYPES:
            raise InputProblem(f"{name}: type must be one of {', '.join(sorted(TYPES))}")
        labels = item.get("labels") or {}
        if not isinstance(labels, dict):
            raise InputProblem(f"{name}: labels must map label names to value counts")
        product, unbounded = 1, []
        for lname, count in sorted(labels.items()):
            if count == "unbounded":
                unbounded.append(lname)
                add("FAIL", "unbounded-label", name, f"label '{lname}' is declared unbounded; drop it, or record "
                    "it in logs or traces instead")
                continue
            if isinstance(count, bool) or not isinstance(count, int) or count < 1:
                raise InputProblem(f"{name}.labels.{lname}: expected a positive integer or 'unbounded'")
            product *= count
        per_set = 1
        if kind == "histogram":
            buckets = item.get("buckets")
            if isinstance(buckets, bool) or not isinstance(buckets, int) or buckets < 1:
                raise InputProblem(f"{name}: a histogram needs 'buckets' (upper bounds, not counting +Inf)")
            per_set = buckets + 1 + 2
        elif kind == "summary":
            quantiles = item.get("quantiles", 0)
            if isinstance(quantiles, bool) or not isinstance(quantiles, int) or quantiles < 0:
                raise InputProblem(f"{name}: quantiles must be an integer >= 0")
            per_set = quantiles + 2
        naming(name, kind, sorted(labels), add, frozenset(unbounded))
        series = None if unbounded else product * per_set
        out.append({"name": name, "type": kind, "labels": {k: labels[k] for k in sorted(labels)},
                    "samples_per_label_set": per_set, "series": series})
    return out


def parse_labels(text: str, where: str) -> list[tuple[str, str]]:
    body = text[1:-1]
    pairs, i = [], 0
    while i < len(body):
        while i < len(body) and body[i] in " \t,":
            i += 1
        if i >= len(body):
            break
        m = re.match(r'"?([^"=\s]+)"?\s*=\s*"', body[i:])
        if not m:
            raise InputProblem(f"{where}: cannot parse labels")
        name = m.group(1)
        i += m.end()
        value = []
        while True:
            if i >= len(body):
                raise InputProblem(f"{where}: unterminated label value")
            ch = body[i]
            if ch == "\\" and i + 1 < len(body):
                value.append({"n": "\n", "\\": "\\", '"': '"'}.get(body[i + 1], body[i + 1]))
                i += 2
                continue
            if ch == '"':
                i += 1
                break
            value.append(ch)
            i += 1
        pairs.append((name, "".join(value)))
    return pairs


def scraped(text: str, add) -> list[dict]:
    types: dict[str, str] = {}
    families: dict[str, dict] = {}
    samples = 0
    for number, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#"):
            parts = line[1:].split()
            if len(parts) >= 3 and parts[0] == "TYPE":
                if parts[2] not in TYPES:
                    raise InputProblem(f"line {number}: unknown TYPE '{parts[2]}'")
                types[parts[1]] = parts[2]
            continue
        m = SAMPLE_RE.match(line)
        if not m:
            raise InputProblem(f"line {number}: not a sample line")
        name, label_text, value = m.group(1), m.group(2), m.group(3)
        try:
            float(value)
        except ValueError as exc:
            raise InputProblem(f"line {number}: value '{value}' is not a number") from exc
        labels = parse_labels(label_text, f"line {number}") if label_text else []
        family = name
        for suffix in ("_bucket", "_sum", "_count"):
            base = name[: -len(suffix)]
            if name.endswith(suffix) and types.get(base) in ("histogram", "summary"):
                family = base
                break
        entry = families.setdefault(family, {"series": set(), "values": {}})
        key = (name, tuple(sorted(labels)))
        if key in entry["series"]:
            raise InputProblem(f"line {number}: duplicate series {name}{label_text or ''}")
        entry["series"].add(key)
        skip = {"histogram": {"le"}, "summary": {"quantile"}}.get(types.get(family, ""), set())
        for lname, lvalue in labels:
            if lname not in skip:  # le and quantile are part of the type, not dimensions
                entry["values"].setdefault(lname, set()).add(lvalue)
        samples += 1
    if samples == 0:
        raise InputProblem("no samples found in the exposition file")
    out = []
    for family in sorted(families):
        entry = families[family]
        kind = types.get(family, "untyped")
        label_names = sorted(entry["values"])
        naming(family, kind, label_names, add)
        for lname in label_names:
            values = sorted(entry["values"][lname])
            idlike = [v for v in values if UUID_RE.search(v) or HEX_RE.match(v) or EMAIL_RE.match(v)
                      or (v.startswith("/") and RAW_PATH_RE.search(v))]
            if idlike:  # values are not printed: they may be personal data
                add("FAIL", "id-like-values", family, f"label '{lname}': {len(idlike)} of {len(values)} values look like "
                    "identifiers (UUID, 16+ hex digits, e-mail, or a raw path with a numeric or UUID segment); "
                    "each one is a new series. Use a route template or drop the label")
        out.append({"name": family, "type": kind,
                    "labels": {k: len(entry["values"][k]) for k in label_names},
                    "series": len(entry["series"])})
    return out


def analyse(path: Path, max_series: int, max_total: int | None) -> dict:
    findings: list[dict] = []

    def add(severity: str, rule: str, metric: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "metric": metric, "message": message})

    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
    suffix = path.suffix.lower()
    if suffix in (".yaml", ".yml", ".json"):
        if suffix == ".json":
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
            raise InputProblem("the file must contain a mapping with a 'metrics' list")
        mode, metrics = "declared", declared(data, add)
    else:
        mode, metrics = "scrape", scraped(text, add)

    total = 0
    for metric in metrics:
        series = metric["series"]
        if series is None:
            continue
        total += series
        if series > max_series:
            add("FAIL", "max-series", metric["name"], f"{series} series > --max-series {max_series}")
        elif series > 100:
            add("WARN", "high-cardinality", metric["name"], f"{series} series; over 100, consider fewer dimensions")
    if max_total is not None and total > max_total:
        add("FAIL", "max-total", "*", f"{total} series in total > --max-total {max_total}")
    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (order[f["severity"]], f["metric"], f["rule"], f["message"]))
    return {"schema_version": 1, "tool": TOOL, "ok": not any(f["severity"] == "FAIL" for f in findings),
            "mode": mode, "max_series": max_series, "max_total": max_total, "total_series": total,
            "unbounded_metrics": sorted(m["name"] for m in metrics if m["series"] is None),
            "metrics": metrics, "findings": findings}


def render(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    unbounded = len(report["unbounded_metrics"])
    lines = [f"{'PASS' if report['ok'] else 'FAIL'}: {len(report['metrics'])} metrics, {report['total_series']} series"
             f"{f' + {unbounded} unbounded' if unbounded else ''} ({report['mode']}): {fails} fail, {warns} warn",
             "metric                                         type        series  labels"]
    for m in report["metrics"]:
        series = "unbounded" if m["series"] is None else str(m["series"])
        labels = ", ".join(f"{k}={v}" for k, v in m["labels"].items()) or "-"
        lines.append(f"{m['name']:<46} {m['type']:<10} {series:>7}  {labels}")
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['metric']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("input", type=Path, help="YAML/JSON declared metrics, or a Prometheus text exposition file")
    parser.add_argument("--max-series", type=int, default=1000, help="series budget per metric (default 1000)")
    parser.add_argument("--max-total", type=int, help="series budget for all metrics together")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if args.max_series < 1 or (args.max_total is not None and args.max_total < 1):
            raise InputProblem("--max-series and --max-total must be at least 1")
        report = analyse(args.input, args.max_series, args.max_total)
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
