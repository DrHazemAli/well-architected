#!/usr/bin/env python3
"""Check that every `## Sources` link in the skill library still resolves.

The skills promise that their claims come from pages the reader can open. This
script extracts those links, fetches them, and sorts the result into usable
answers: ok, moved, dead, blocked and unreachable. It is a report first: it
exits 0 unless --fail is given, so a flaky host never blocks a pull request.

  python3 tools/repo/verify_sources.py
  python3 tools/repo/verify_sources.py --limit 20
  python3 tools/repo/verify_sources.py --json --refresh
  python3 tools/repo/verify_sources.py --fail        # exit 1 when a link is dead

Results are cached for seven days in .wa-cache/verify_sources.json. Network
access is required; nothing here reads the clock beyond the cache timestamp.

Exit codes: 0 report written, 1 a dead link with --fail, 2 invalid arguments.
"""

from __future__ import annotations

import argparse
import json
import re
import ssl
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Iterable

SCHEMA_VERSION = 1
USER_AGENT = (
    "well-architected-link-check/1.0 "
    "(+https://github.com/DrHazemAli/well-architected; checks cited sources)"
)
SOURCE_HEADINGS = ("sources", "references", "reference")
REDIRECT_STATUSES = {301, 302, 303, 307, 308}


def repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def sources_section(text: str) -> str:
    """Return the text of the first sources/references section, or an empty string."""
    for heading in SOURCE_HEADINGS:
        match = re.search(
            rf"^##\s+{heading}\s*$(.*?)(?=^##\s+|\Z)",
            text,
            flags=re.M | re.S | re.I,
        )
        if match:
            return match.group(1)
    return ""


URL_PATTERN = re.compile(r"https?://[^\s<>)\]\"']+")


def collect(root: Path) -> dict[str, list[dict]]:
    """Map each URL to the skill files that cite it."""
    found: dict[str, list[dict]] = {}
    for path in sorted(root.glob("skills/**/SKILL.md")):
        try:
            text = path.read_text(encoding="utf-8")
        except OSError:
            continue
        section = sources_section(text)
        if not section:
            continue
        relative = path.relative_to(root).as_posix()
        for match in URL_PATTERN.finditer(section):
            url = match.group(0).rstrip(".,;:")
            line = text[: text.find(section) + match.start()].count("\n") + 1
            found.setdefault(url, []).append({"file": relative, "line": line})
    return found


def load_cache(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if data.get("schema_version") != SCHEMA_VERSION:
        return {}
    return data.get("urls") or {}


def save_cache(path: Path, urls: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {"schema_version": SCHEMA_VERSION, "urls": urls}
    path.write_text(json.dumps(payload, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def fetch(url: str, timeout: float) -> dict:
    """Fetch one URL. A HEAD request keeps the cost low; GET is the fallback."""
    headers = {"User-Agent": USER_AGENT, "Accept": "*/*"}
    opener = urllib.request.build_opener(_Redirect308(), urllib.request.HTTPSHandler(context=ssl.create_default_context()))

    def attempt(method: str) -> dict:
        request = urllib.request.Request(url, method=method, headers=headers)
        with opener.open(request, timeout=timeout) as response:
            return {"status": response.status, "final_url": response.geturl()}

    try:
        result = attempt("HEAD")
        if result["status"] in (403, 405, 501):
            result = attempt("GET")
        return result
    except urllib.error.HTTPError as error:
        if error.code in (403, 405, 501):
            try:
                return attempt("GET")
            except urllib.error.HTTPError as second:
                return {"status": second.code, "final_url": url}
            except (urllib.error.URLError, TimeoutError, ssl.SSLError, OSError) as failure:
                return {"status": None, "error": describe(failure)}
        return {"status": error.code, "final_url": url}
    except (urllib.error.URLError, TimeoutError, ssl.SSLError, OSError) as error:
        return {"status": None, "error": describe(error)}


class _Redirect308(urllib.request.HTTPRedirectHandler):
    """Python before 3.11 does not follow 308; preserve the method when it does."""

    http_error_308 = urllib.request.HTTPRedirectHandler.http_error_302

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if code == 308:
            return urllib.request.Request(
                newurl,
                method=req.get_method(),
                headers=dict(req.header_items()),
                origin_req_host=req.origin_req_host,
                unverifiable=True,
            )
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def transient(result: dict) -> bool:
    status = result.get("status")
    return status is None or status == 429 or (status is not None and status >= 500)


def fetch_with_retry(url: str, timeout: float, retries: int) -> dict:
    result = fetch(url, timeout)
    attempt = 0
    while transient(result) and attempt < retries:
        attempt += 1
        time.sleep(min(2.0 ** attempt, 8.0) * 0.5)
        result = fetch(url, timeout)
    return result


def describe(error: BaseException) -> str:
    reason = getattr(error, "reason", None)
    if isinstance(reason, BaseException):
        return f"{type(reason).__name__}: {reason}"
    if reason:
        return str(reason)
    return f"{type(error).__name__}: {error}"


def classify(url: str, result: dict) -> str:
    status = result.get("status")
    if status is None:
        return "unreachable"
    if status in (401, 403, 407, 429):
        return "blocked"
    if 200 <= status < 300:
        final_url = result.get("final_url") or url
        return "moved" if normalise_url(final_url) != normalise_url(url) else "ok"
    if status in REDIRECT_STATUSES:
        return "moved"
    if status in (404, 410, 451) or status >= 500:
        return "dead"
    return "review"


LOCALE_SEGMENT = re.compile(r"^[a-z]{2}(?:-[a-z]{2})?$")


def normalise_url(url: str) -> tuple[str, str, str]:
    """Host, path and query with differences that do not change the page removed."""
    parsed = urllib.parse.urlsplit(url)
    host = parsed.hostname.lower() if parsed.hostname else ""
    if host.startswith("www."):
        host = host[4:]
    segments = [segment for segment in parsed.path.split("/") if segment]
    # Documentation sites redirect to a locale prefix (/en-us/); that is not a
    # moved page, and reporting it would drown the real moves.
    if segments and LOCALE_SEGMENT.match(segments[0]):
        segments = segments[1:]
    return host, "/".join(segments), parsed.query


def check_urls(urls: Iterable[str], timeout: float, workers: int, retries: int, per_host: int) -> dict[str, dict]:
    results: dict[str, dict] = {}
    host_gates: dict[str, threading.BoundedSemaphore] = {}
    gate_lock = threading.Lock()

    def gate_for(url: str) -> threading.BoundedSemaphore:
        host = urllib.parse.urlsplit(url).hostname or ""
        with gate_lock:
            gate = host_gates.get(host)
            if gate is None:
                gate = threading.BoundedSemaphore(max(1, per_host))
                host_gates[host] = gate
            return gate

    def check(url: str) -> dict:
        with gate_for(url):
            return fetch_with_retry(url, timeout, retries)

    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        futures = {pool.submit(check, url): url for url in urls}
        for future in futures:
            url = futures[future]
            try:
                results[url] = future.result()
            except Exception as error:  # noqa: BLE001 - a checker must never crash the report
                results[url] = {"status": None, "error": describe(error)}
    return results


def render(report: dict) -> str:
    lines = ["Source link report"]
    summary = report["summary"]
    lines.append(
        f"  {summary['skills']} skills · {summary['urls']} unique links · "
        f"{summary['ok']} ok · {summary['moved']} moved · {summary['blocked']} blocked · "
        f"{summary['dead']} dead · {summary['unreachable']} unreachable"
    )
    if report["cached"]:
        lines.append(f"  {report['cached']} answers reused from cache ({report['cache']})")
    lines.append("")

    def section(verdict: str, title: str, note: str = "") -> None:
        entries = [entry for entry in report["results"] if entry["verdict"] == verdict]
        lines.append(f"{title} ({len(entries)})")
        if note:
            lines.append(f"  {note}")
        if not entries:
            lines.append("  none")
        for entry in entries:
            where = ", ".join(f"{item['file']}" for item in entry["sources"][:3])
            if len(entry["sources"]) > 3:
                where += f" and {len(entry['sources']) - 3} more"
            detail = entry.get("status") or entry.get("error") or ""
            lines.append(f"  {entry['url']}")
            lines.append(f"    {detail} · {where}")
            if entry.get("final_url") and verdict == "moved":
                lines.append(f"    now: {entry['final_url']}")
        lines.append("")

    section("dead", "Dead links", "the page is gone; update or remove the citation")
    section("moved", "Moved links", "update the URL to its current home")
    section("blocked", "Blocked links", "the host refuses scripted requests; check by hand")
    section("unreachable", "Unreachable hosts", "network, DNS or TLS failure; retry before editing")
    if report["skipped"]:
        lines.append(f"{report['skipped']} link(s) not checked (--limit).")
    return "\n".join(lines).rstrip() + "\n"


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--root", type=Path, default=repo_root(), help="repository root (default: this checkout)")
    parser.add_argument("--json", action="store_true", help="print the report as JSON")
    parser.add_argument("--fail", action="store_true", help="exit 1 when a link is dead")
    parser.add_argument("--limit", type=int, default=0, help="check at most N links (default: all)")
    parser.add_argument("--timeout", type=float, default=10.0, help="per-request timeout in seconds (default: 10)")
    parser.add_argument("--workers", type=int, default=12, help="parallel requests (default: 12)")
    parser.add_argument("--per-host", type=int, default=3, help="parallel requests per host (default: 3)")
    parser.add_argument("--retries", type=int, default=1, help="retries for a timeout or 5xx (default: 1)")
    parser.add_argument("--cache", type=Path, default=None, help="cache file (default: .wa-cache/verify_sources.json)")
    parser.add_argument("--refresh", action="store_true", help="ignore cached answers")
    parser.add_argument("--ttl-days", type=float, default=7.0, help="cache lifetime in days (default: 7)")
    args = parser.parse_args(argv)

    root = args.root.resolve()
    cache_path = args.cache or (root / ".wa-cache" / "verify_sources.json")
    collected = collect(root)
    urls = sorted(collected)
    if args.limit:
        urls = urls[: args.limit]

    cache = {} if args.refresh else load_cache(cache_path)
    now = time.time()
    ttl = args.ttl_days * 86400
    fresh = {
        url: entry
        for url, entry in cache.items()
        if now - float(entry.get("checked_at", 0)) < ttl
    }

    pending = [url for url in urls if url not in fresh]
    checked = check_urls(pending, args.timeout, args.workers, args.retries, args.per_host)
    for url, result in checked.items():
        fresh[url] = {**result, "checked_at": now}
    if checked:
        save_cache(cache_path, fresh)

    results = []
    counts = {"ok": 0, "moved": 0, "blocked": 0, "dead": 0, "unreachable": 0, "review": 0}
    for url in urls:
        answer = fresh.get(url) or checked.get(url) or {"status": None, "error": "not checked"}
        verdict = classify(url, answer)
        counts[verdict] = counts.get(verdict, 0) + 1
        results.append(
            {
                "url": url,
                "verdict": verdict,
                "status": answer.get("status"),
                "final_url": answer.get("final_url"),
                "error": answer.get("error"),
                "sources": collected[url],
            }
        )

    report = {
        "schema_version": SCHEMA_VERSION,
        "ok": counts["dead"] == 0,
        "cached": len(urls) - len(pending),
        "cache": str(cache_path.relative_to(root)) if cache_path.is_relative_to(root) else str(cache_path),
        "skipped": len(collected) - len(urls),
        "summary": {
            "skills": len({item["file"] for sources in collected.values() for item in sources}),
            "urls": len(urls),
            "ok": counts["ok"],
            "moved": counts["moved"],
            "blocked": counts["blocked"],
            "dead": counts["dead"],
            "unreachable": counts["unreachable"],
            "review": counts["review"],
        },
        "results": results,
    }

    if args.json:
        json.dump(report, sys.stdout, indent=2)
        sys.stdout.write("\n")
    else:
        sys.stdout.write(render(report))

    if args.fail and not report["ok"]:
        return 1
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except KeyboardInterrupt:
        sys.exit(130)
