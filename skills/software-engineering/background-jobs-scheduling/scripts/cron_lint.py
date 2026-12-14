#!/usr/bin/env python3
"""Lint scheduled jobs: parse cron, list the next runs, and flag DST, overlap and retry hazards.

Usage:
    python3 scripts/cron_lint.py JOBS.yaml --from 2026-03-01T00:00:00Z [--count 5]
                                 [--horizon-days 366] [--json]

Input: a YAML (or JSON) file with a list of jobs:

    jobs:
      - name: nightly-invoices
        schedule: "30 2 * * *"         # 5-field cron or @hourly/@daily/@midnight/@weekly/@monthly/@yearly/@annually
        time_zone: America/New_York    # IANA name; omitted = the scheduler's own zone (computed here as UTC)
        max_runtime: 20m               # seconds (int) or 90s / 20m / 2h / 1h30m: the longest run you accept
        concurrency_policy: Forbid     # Allow | Forbid | Replace (Kubernetes CronJob; default Allow)
        idempotent: true               # is running it twice for the same slot harmless?
        retries: 3                     # automatic retries after a failed run (default 0)

--from is required (RFC 3339 with an offset) so the result never depends on the clock.

Cron semantics (POSIX crontab and Vixie/ISC cron as documented in crontab(1p) and crontab(5)):
  fields   minute 0-59, hour 0-23, day-of-month 1-31, month 1-12 (or jan-dec),
           day-of-week 0-7 (0 and 7 = Sunday, or sun-sat). Names are case-insensitive.
  syntax   "*" or "?" (Kubernetes treats "?" like "*"), N, N-M, lists "a,b", steps "*/S", "N-M/S".
           "N/S" is read as N through the field maximum in steps of S, as several implementations do.
  day rule if day-of-month and day-of-week are both restricted, a day matches when EITHER matches
           (POSIX: "any day matching either ... shall be matched"); if one is "*", only the other
           one restricts. Like Vixie cron (crontab(5) on Debian), a field counts as unrestricted when it
           starts with "*" or "?", and then both fields must match: "0 0 */2 * sun" runs on Sundays
           that are odd dates. POSIX does not define steps and implementations differ here, so the
           tool warns (rule dom-dow-step).

What it computes (exact, from the file and --from; no clock, randomness or network):
  * the next --count run times strictly after --from, as local wall-clock time and UTC;
  * every scheduled local time in the next --horizon-days days that falls in a DST gap (the local
    time does not exist, so a scheduler skips or shifts the run) or in a DST overlap (the local time
    happens twice, so a scheduler may run the job twice), using the IANA tz database (zoneinfo);
  * the smallest interval between consecutive runs (UTC) over the horizon, from at most the first
    10000 runs; overlap risk compares it with max_runtime.

Rules (FAIL makes the exit code 1; WARN does not):
  FAIL never-runs           the schedule has no run within the horizon (for example 30 2 31 2 *).
  FAIL dst-gap              a scheduled local time does not exist on a DST change day.
  FAIL dst-overlap          a scheduled local time happens twice and the job is not idempotent: true
                            (WARN when it is idempotent).
  FAIL overlap              concurrency_policy Allow (the Kubernetes default) and max_runtime > the
                            smallest interval: two runs can execute at the same time.
  WARN overlap-skip         Forbid and max_runtime > smallest interval: runs will be skipped.
  WARN overlap-replace      Replace and max_runtime > smallest interval: running work will be cancelled.
  FAIL retry-non-idempotent retries > 0 on a job marked idempotent: false.
  WARN idempotency          idempotent not declared, or false without retries (Kubernetes documents that
                            a CronJob may create two Jobs, or none, for one schedule time).
  WARN no-max-runtime       overlap cannot be checked.
  WARN no-time-zone         the schedule follows the scheduler's local zone (kube-controller-manager's for
                            Kubernetes); runs are computed here in UTC.
  WARN dom-dow-step         a stepped "*/S" in day-of-month or day-of-week next to a restricted other field.

Exit codes: 0 no FAIL finding, 1 at least one FAIL, 2 invalid input (message on stderr).
Standard library plus PyYAML for YAML input.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

try:
    from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
except ImportError:  # pragma: no cover - Python < 3.9
    print("ERROR: Python 3.9+ is required (zoneinfo)", file=sys.stderr)
    sys.exit(2)

TOOL = "cron-lint"
UTC = timezone.utc
MAX_GAP_RUNS = 10000
POLICIES = ("Allow", "Forbid", "Replace")
MACROS = {
    "@yearly": "0 0 1 1 *", "@annually": "0 0 1 1 *", "@monthly": "0 0 1 * *",
    "@weekly": "0 0 * * 0", "@daily": "0 0 * * *", "@midnight": "0 0 * * *", "@hourly": "0 * * * *",
}
MONTHS = {n: i for i, n in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], 1)}
DAYS = {n: i for i, n in enumerate(["sun", "mon", "tue", "wed", "thu", "fri", "sat"])}
FIELDS = [("minute", 0, 59, {}), ("hour", 0, 23, {}), ("day-of-month", 1, 31, {}),
          ("month", 1, 12, MONTHS), ("day-of-week", 0, 7, DAYS)]
DURATION_RE = re.compile(r"^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$")


class InputProblem(Exception):
    pass


def load(path: Path) -> dict:
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise InputProblem(f"cannot read {path}: {exc.strerror}") from exc
    if path.suffix.lower() == ".json":
        try:
            return json.loads(text)
        except json.JSONDecodeError as exc:
            raise InputProblem(f"{path} is not valid JSON: {exc}") from exc
    try:
        import yaml  # PyYAML, only needed for YAML input
    except ImportError as exc:
        raise InputProblem("PyYAML is required for YAML input: pip install pyyaml") from exc
    try:
        return yaml.safe_load(text)
    except yaml.YAMLError as exc:
        raise InputProblem(f"{path} is not valid YAML: {exc}") from exc


def parse_value(token: str, lo: int, hi: int, names: dict, label: str) -> int:
    lowered = token.lower()
    if lowered in names:
        return names[lowered]
    if not token.isdigit():
        raise InputProblem(f"{label}: '{token}' is not a number or a known name")
    value = int(token)
    if not lo <= value <= hi:
        raise InputProblem(f"{label}: {value} is outside {lo}-{hi}")
    return value


def parse_field(text: str, lo: int, hi: int, names: dict, label: str) -> set[int]:
    values: set[int] = set()
    for part in text.split(","):
        if not part:
            raise InputProblem(f"{label}: empty list element in '{text}'")
        base, _, step_text = part.partition("/")
        step = 1
        if _:
            if not step_text.isdigit() or int(step_text) == 0:
                raise InputProblem(f"{label}: step '{step_text}' must be a positive integer")
            step = int(step_text)
        if base in ("*", "?"):
            start, end = lo, hi
        elif "-" in base:
            a, b = base.split("-", 1)
            start, end = parse_value(a, lo, hi, names, label), parse_value(b, lo, hi, names, label)
            if start > end:
                raise InputProblem(f"{label}: range {base} runs backwards")
        else:
            start = parse_value(base, lo, hi, names, label)
            end = hi if _ else start
        values.update(range(start, end + 1, step))
    return values


def parse_schedule(schedule: str, label: str) -> dict:
    expr = schedule.strip()
    if expr.startswith("@"):
        if expr.lower() not in MACROS:
            raise InputProblem(f"{label}: unsupported macro '{expr}' (supported: {', '.join(sorted(MACROS))})")
        expr = MACROS[expr.lower()]
    if re.search(r"\b(CRON_TZ|TZ)=", expr):
        raise InputProblem(f"{label}: put the zone in time_zone, not in the schedule (CRON_TZ/TZ)")
    parts = expr.split()
    if len(parts) != 5:
        raise InputProblem(f"{label}: expected 5 fields, got {len(parts)} in '{schedule}'")
    sets = [parse_field(p, lo, hi, names, f"{label} {name}") for p, (name, lo, hi, names) in zip(parts, FIELDS)]
    dow = {d % 7 for d in sets[4]}
    dom_star = parts[2][0] in "*?"
    dow_star = parts[4][0] in "*?"
    stepped_star = (parts[2].startswith(("*/", "?/")) and not dow_star) or (parts[4].startswith(("*/", "?/")) and not dom_star)
    return {"expr": expr, "minutes": sorted(sets[0]), "hours": sorted(sets[1]), "dom": sets[2],
            "months": sets[3], "dow": dow, "dom_star": dom_star, "dow_star": dow_star,
            "stepped_star": stepped_star}


def day_matches(cron: dict, day: date) -> bool:
    if day.month not in cron["months"]:
        return False
    dom_ok = day.day in cron["dom"]
    dow_ok = (day.isoweekday() % 7) in cron["dow"]
    if cron["dom_star"] or cron["dow_star"]:
        return dom_ok and dow_ok  # Vixie: with a "*"-led field both sets must match (a plain "*" matches all)
    return dom_ok or dow_ok


def parse_duration(value, label: str) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool):
        raise InputProblem(f"{label}: expected seconds or a duration like 20m")
    if isinstance(value, int):
        if value <= 0:
            raise InputProblem(f"{label}: must be positive")
        return value
    if isinstance(value, str):
        m = DURATION_RE.match(value.strip())
        if m and any(m.groups()):
            seconds = int(m.group(1) or 0) * 3600 + int(m.group(2) or 0) * 60 + int(m.group(3) or 0)
            if seconds > 0:
                return seconds
    raise InputProblem(f"{label}: '{value}' is not a duration (use seconds or 90s / 20m / 2h / 1h30m)")


def classify(naive: datetime, zone) -> str:
    """'ok', 'gap' (local time does not exist) or 'overlap' (local time happens twice)."""
    first = naive.replace(tzinfo=zone, fold=0)
    second = naive.replace(tzinfo=zone, fold=1)
    if first.astimezone(UTC).astimezone(zone).replace(tzinfo=None) != naive:
        return "gap"
    if first.utcoffset() != second.utcoffset():
        return "overlap"
    return "ok"


def transition_days(zone, start_utc: datetime, days: int) -> set[date]:
    """Local dates within one day of any UTC-offset change in the horizon (hourly scan)."""
    found: set[date] = set()
    previous = start_utc.astimezone(zone).utcoffset()
    for hour in range(1, days * 24 + 48):
        instant = start_utc + timedelta(hours=hour)
        offset = instant.astimezone(zone).utcoffset()
        if offset != previous:
            local_day = instant.astimezone(zone).date()
            found.update({local_day - timedelta(days=1), local_day, local_day + timedelta(days=1)})
            previous = offset
    return found


def fmt_offset(dt: datetime) -> str:
    text = dt.isoformat()
    return text[:-6] + "Z" if text.endswith("+00:00") and dt.tzinfo is UTC else text


def analyse_job(raw: dict, index: int, start: datetime, count: int, horizon: int) -> tuple[dict, list[dict]]:
    label = f"jobs[{index}]"
    if not isinstance(raw, dict):
        raise InputProblem(f"{label} must be a mapping")
    name = raw.get("name")
    if not isinstance(name, str) or not name.strip():
        raise InputProblem(f"{label}.name must be a non-empty string")
    label = f"job '{name}'"
    schedule = raw.get("schedule")
    if not isinstance(schedule, str):
        raise InputProblem(f"{label}: schedule must be a string")
    cron = parse_schedule(schedule, label)
    zone_name = raw.get("time_zone")
    if zone_name is None:
        zone = UTC
    else:
        if not isinstance(zone_name, str):
            raise InputProblem(f"{label}: time_zone must be an IANA name such as Europe/Berlin")
        try:
            zone = ZoneInfo(zone_name)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise InputProblem(f"{label}: unknown time zone '{zone_name}'") from exc
    policy = raw.get("concurrency_policy", "Allow")
    if policy not in POLICIES:
        raise InputProblem(f"{label}: concurrency_policy must be one of {', '.join(POLICIES)}")
    idempotent = raw.get("idempotent")
    if idempotent is not None and not isinstance(idempotent, bool):
        raise InputProblem(f"{label}: idempotent must be true or false")
    retries = raw.get("retries", 0)
    if isinstance(retries, bool) or not isinstance(retries, int) or retries < 0:
        raise InputProblem(f"{label}: retries must be an integer >= 0")
    max_runtime = parse_duration(raw.get("max_runtime"), f"{label}.max_runtime")

    findings: list[dict] = []

    def add(severity: str, rule: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "job": name, "message": message})

    local_start = start.astimezone(zone)
    risky_days = transition_days(zone, start, horizon) if zone is not UTC else set()
    runs: list[dict] = []
    instants: list[datetime] = []
    hazards: dict[str, dict[str, list[str]]] = {}
    day = local_start.date()
    for _ in range(horizon + 1):
        busy = len(instants) < MAX_GAP_RUNS or len(runs) < count
        if (busy or day in risky_days) and day_matches(cron, day):
            for hour in cron["hours"]:
                for minute in cron["minutes"]:
                    naive = datetime(day.year, day.month, day.day, hour, minute)
                    kind = classify(naive, zone) if day in risky_days else "ok"
                    aware = naive.replace(tzinfo=zone, fold=0)
                    instant = aware.astimezone(UTC)
                    if instant <= start:
                        continue
                    if kind != "ok":
                        hazards.setdefault(kind, {}).setdefault(day.isoformat(), []).append(f"{hour:02d}:{minute:02d}")
                    if len(instants) < MAX_GAP_RUNS:
                        instants.append(instant)
                    if len(runs) < count:
                        runs.append({"local": naive.isoformat(timespec="minutes"), "utc": fmt_offset(instant),
                                     "dst": kind})
        day += timedelta(days=1)

    instants.sort()
    gaps = [(b - a).total_seconds() for a, b in zip(instants, instants[1:])]
    min_interval = int(min(gaps)) if gaps else None

    if not instants:
        add("FAIL", "never-runs", f"'{schedule}' has no run in the {horizon} days after --from")
    for kind in ("gap", "overlap"):
        by_day = hazards.get(kind)
        if not by_day:
            continue
        parts = []
        for day_text in sorted(by_day)[:3]:
            clocks = by_day[day_text]
            span = clocks[0] if len(clocks) == 1 else f"{clocks[0]}-{clocks[-1]} ({len(clocks)} runs)"
            parts.append(f"{span} on {day_text}")
        shown = "; ".join(parts) + (f"; +{len(by_day) - 3} more days" if len(by_day) > 3 else "")
        if kind == "gap":
            add("FAIL", "dst-gap", f"local time does not exist in {zone_name}: {shown}; the run is skipped or "
                "shifted depending on the scheduler. Schedule in UTC or outside the DST change window")
        else:
            severity = "WARN" if idempotent is True else "FAIL"
            add(severity, "dst-overlap", f"local time happens twice in {zone_name}: {shown}; the job may run "
                "twice. Schedule in UTC, move it outside the window, or make it idempotent")
    if max_runtime is None:
        add("WARN", "no-max-runtime", "max_runtime not set; overlap cannot be checked")
    elif min_interval is not None and max_runtime > min_interval:
        detail = f"max_runtime {max_runtime}s > smallest interval {min_interval}s"
        if policy == "Allow":
            add("FAIL", "overlap", f"{detail} with concurrency_policy Allow: two runs can execute at once. "
                "Use Forbid (or a lock), shorten the job, or widen the schedule")
        elif policy == "Forbid":
            add("WARN", "overlap-skip", f"{detail} with Forbid: the next run is skipped while one is still running")
        else:
            add("WARN", "overlap-replace", f"{detail} with Replace: the running job is cancelled; it must be safe to stop")
    if retries > 0 and idempotent is False:
        add("FAIL", "retry-non-idempotent", f"{retries} retries on a job marked idempotent: false; a retry after a "
            "partial run repeats side effects. Add an idempotency key per run slot or set retries: 0")
    elif idempotent is None:
        add("WARN", "idempotency", "idempotent not declared; schedulers can start a run twice or retry it")
    elif idempotent is False:
        add("WARN", "idempotency", "idempotent: false; a duplicate start (failover, double scheduling) repeats side effects")
    if zone_name is None:
        add("WARN", "no-time-zone", "no time_zone: the scheduler's local zone applies; runs are computed here in UTC")
    if cron["stepped_star"]:
        add("WARN", "dom-dow-step", "a '*/S' step in day-of-month or day-of-week beside a restricted other field: "
            "cron implementations disagree on whether the OR rule applies")

    job = {"name": name, "schedule": schedule, "expression": cron["expr"], "time_zone": zone_name,
           "concurrency_policy": policy, "idempotent": idempotent, "retries": retries,
           "max_runtime_seconds": max_runtime, "min_interval_seconds": min_interval, "next_runs": runs}
    return job, findings


def parse_from(text: str) -> datetime:
    value = text.strip()
    if value.endswith(("Z", "z")):
        value = value[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError as exc:
        raise InputProblem(f"--from '{text}' is not an RFC 3339 timestamp") from exc
    if parsed.tzinfo is None:
        raise InputProblem("--from needs an offset, for example 2026-03-01T00:00:00Z")
    return parsed.astimezone(UTC)


def analyse(data, start: datetime, count: int, horizon: int) -> dict:
    if not isinstance(data, dict) or not isinstance(data.get("jobs"), list) or not data["jobs"]:
        raise InputProblem("the file must contain a non-empty 'jobs' list")
    jobs, findings = [], []
    names = set()
    for index, raw in enumerate(data["jobs"], 1):
        job, job_findings = analyse_job(raw, index, start, count, horizon)
        if job["name"] in names:
            raise InputProblem(f"duplicate job name '{job['name']}'")
        names.add(job["name"])
        jobs.append(job)
        findings.extend(job_findings)
    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (order[f["severity"]], f["job"], f["rule"], f["message"]))
    return {"schema_version": 1, "tool": TOOL, "ok": not any(f["severity"] == "FAIL" for f in findings),
            "from": fmt_offset(start), "count": count, "horizon_days": horizon, "jobs": jobs, "findings": findings}


def human(seconds: int | None) -> str:
    if seconds is None:
        return "n/a"
    parts = []
    for unit, size in (("d", 86400), ("h", 3600), ("m", 60), ("s", 1)):
        if seconds >= size:
            parts.append(f"{seconds // size}{unit}")
            seconds %= size
    return "".join(parts) or "0s"


def render(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    lines = [f"{'PASS' if report['ok'] else 'FAIL'}: {len(report['jobs'])} jobs: {fails} fail, {warns} warn",
             f"from {report['from']}, next {report['count']} runs, horizon {report['horizon_days']} days"]
    for job in report["jobs"]:
        lines.append(f"job {job['name']}: '{job['schedule']}' {job['time_zone'] or 'UTC (no time_zone)'}, "
                     f"policy {job['concurrency_policy']}, max_runtime {human(job['max_runtime_seconds'])}, "
                     f"smallest interval {human(job['min_interval_seconds'])}")
        for run in job["next_runs"]:
            note = {"ok": "", "gap": "  [local time does not exist]", "overlap": "  [local time happens twice]"}[run["dst"]]
            lines.append(f"  {run['local']} local = {run['utc']}{note}")
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['job']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("jobs", type=Path, help="YAML or JSON file with a 'jobs' list")
    parser.add_argument("--from", dest="start", required=True, help="RFC 3339 start time, e.g. 2026-03-01T00:00:00Z")
    parser.add_argument("--count", type=int, default=5, help="next runs to list per job (default 5)")
    parser.add_argument("--horizon-days", type=int, default=366, help="days scanned for DST and overlap (default 366)")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        if not 0 <= args.count <= 1000:
            raise InputProblem("--count must be between 0 and 1000")
        if not 1 <= args.horizon_days <= 3660:
            raise InputProblem("--horizon-days must be between 1 and 3660")
        report = analyse(load(args.jobs), parse_from(args.start), args.count, args.horizon_days)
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
