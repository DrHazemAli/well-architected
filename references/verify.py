#!/usr/bin/env python3
"""Check these notes: structure, front matter, internal links and source URLs.

Usage:
    python3 verify.py            # structure, front matter, internal links
    python3 verify.py --online   # also re-check every external URL

Prints the result and exits non-zero if a structural check fails. It does not
write a report file.
"""
import argparse
import concurrent.futures
import pathlib
import re
import sys
import time
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent
FOLDER_RE = re.compile(r'^\d{2}-[a-z0-9-]+$')
LINK_RE = re.compile(r'\[[^\]]*\]\(([^)\s]+)\)')
URL_RE = re.compile(r'https?://[^\s)\]<>"]+')
UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36'


def md_files():
    return sorted(ROOT.rglob('*.md'))


def folders():
    return sorted(p for p in ROOT.iterdir() if p.is_dir() and FOLDER_RE.match(p.name))


def check_structure():
    problems = []
    for f in folders():
        files = sorted(f.glob('*.md'))
        has_index = (f / '00-index.md').exists()
        assets = sorted((f / 'assets').glob('*.svg')) if (f / 'assets').is_dir() else []
        if len(files) < 4 or not has_index or not assets:
            problems.append(f'{f.name}: files={len(files)} index={has_index} assets={len(assets)}')
    return problems


def check_front_matter():
    problems = []
    for p in md_files():
        text = p.read_text(encoding='utf-8')
        if not text.startswith('---\n'):
            problems.append(f'{p.relative_to(ROOT)}: missing front matter')
            continue
        block = text.split('---', 2)[1]
        if 'title:' not in block:
            problems.append(f'{p.relative_to(ROOT)}: front matter without title')
    return problems


def check_links():
    broken, total = [], 0
    for p in md_files():
        for target in LINK_RE.findall(p.read_text(encoding='utf-8')):
            if target.startswith(('http://', 'https://', 'mailto:', '#')):
                continue
            total += 1
            path = target.split('#')[0]
            if not (p.parent / path).resolve().exists():
                broken.append(f'{p.relative_to(ROOT)} -> {target}')
    return total, broken


def collect_urls():
    urls = {}
    for p in md_files():
        for u in URL_RE.findall(p.read_text(encoding='utf-8')):
            urls.setdefault(u.rstrip('.,;'), set()).add(str(p.relative_to(ROOT)))
    return urls


def probe(url):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': '*/*'})
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code
    except Exception:
        return 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--online', action='store_true', help='re-check every external URL')
    args = ap.parse_args()

    structure = check_structure()
    front_matter = check_front_matter()
    link_total, broken = check_links()
    urls = collect_urls()

    if args.online:
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(probe, sorted(urls)))
        online = dict(zip(sorted(urls), results))
        retry = [u for u, s in online.items() if s in (0, 429, 500, 502, 503, 504)]
        for u in retry:
            time.sleep(1)
            online[u] = probe(u)
        reachable = sum(1 for s in online.values() if 200 <= s < 400)
        blocked = sum(1 for s in online.values() if s in (401, 403, 429))
        bad = {u: s for u, s in online.items() if not (200 <= s < 400) and s not in (401, 403, 429)}
        print(f'Online: {reachable} reachable, {blocked} blocked, {len(bad)} unresolved of {len(urls)} URLs')
        for u, s in sorted(bad.items()):
            print(f'  {s} {u}')

    files = len(md_files())
    words = sum(len(p.read_text(encoding='utf-8').split()) for p in md_files())
    svgs = len(list(ROOT.rglob('*.svg')))
    failed = structure or broken or front_matter
    print(f'{"FAIL" if failed else "PASS"}: {files} files, {words:,} words, {svgs} SVGs, '
          f'{link_total} internal links, {len(broken)} broken, {len(urls)} external URLs')
    for problem in structure:
        print(f'  structure: {problem}')
    for problem in front_matter:
        print(f'  front matter: {problem}')
    for problem in broken:
        print(f'  link: {problem}')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
