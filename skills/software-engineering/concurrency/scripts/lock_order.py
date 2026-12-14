#!/usr/bin/env python3
"""Find lock-order inversions (potential deadlocks) in declared lock acquisition paths.

Usage:
    python3 scripts/lock_order.py PATHS.yaml [--json]

Input (YAML or JSON): every code path that takes more than one lock, with its steps in order.
A bare name acquires a lock and holds it; "release NAME" lets it go. Locks still held at the end
of a path are released when the path ends.

    reentrant: [config]        # optional: locks the same thread may take again (Java synchronized,
                               # ReentrantLock, C# lock, Python RLock)
    ordered: [account]         # optional: lock classes whose instances are always taken in one
                               # global order (for example ascending account id), so nesting two
                               # instances of the class is safe
    paths:
      - name: transfer
        where: payments/transfer.go:41     # optional, shown in findings
        steps: [ledger, account, account]  # takes two account locks while holding ledger
      - name: audit-flush
        steps: [audit, release audit, ledger]

Name lock classes, not instances: "account" for every account's lock, as the Linux kernel's lockdep
validator does with lock classes.

Rules (FAIL makes the exit code 1; WARN does not):
  * Edge A -> B is recorded when a path acquires B while it holds A.
  FAIL lock-order-inversion  the graph of edges has a cycle (A -> B on one path, B -> A on another,
                             or a longer ring). Two threads running those paths at the same time can
                             each hold one lock and wait forever for the other. Reported with the
                             paths that create each edge.
  FAIL nested-same-lock      a path acquires a lock class it already holds, and the class is neither
                             reentrant (self-deadlock on a non-reentrant lock) nor ordered (two
                             instances of one class taken in caller-chosen order deadlock when two
                             paths pick opposite orders, e.g. transfer(a, b) and transfer(b, a)).
  WARN unreleased-release    "release X" for a lock the path does not hold (likely a typo).

When the graph has no cycle, the report prints one global lock order that every path follows
(a topological order; ties are broken alphabetically so the output is stable).

Limits: this checks the paths you declare. It does not read code, so it cannot find a path you
did not list, locks taken inside libraries, or waits that are not locks (channel sends, futures,
database row locks, connection-pool waits); model those as named locks when they can block.
Exit codes: 0 no FAIL, 1 at least one FAIL, 2 invalid input.
Deterministic: standard library plus PyYAML for YAML input; no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import deque
from pathlib import Path

TOOL = "lock-order"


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
        raise InputProblem("the file must contain a mapping with a 'paths' list")
    return data


def name_list(data: dict, key: str) -> set[str]:
    raw = data.get(key, [])
    if not isinstance(raw, list) or not all(isinstance(x, str) and x.strip() for x in raw):
        raise InputProblem(f"'{key}' must be a list of lock names")
    return {x.strip() for x in raw}


def parse(data: dict) -> tuple[list[dict], set[str], set[str]]:
    reentrant = name_list(data, "reentrant")
    ordered = name_list(data, "ordered")
    raw_paths = data.get("paths")
    if not isinstance(raw_paths, list) or not raw_paths:
        raise InputProblem("'paths' must be a non-empty list")
    paths, seen = [], set()
    for index, raw in enumerate(raw_paths, 1):
        label = f"paths[{index}]"
        if not isinstance(raw, dict):
            raise InputProblem(f"{label} must be a mapping")
        name = raw.get("name")
        if not isinstance(name, str) or not name.strip():
            raise InputProblem(f"{label}.name must be a non-empty string")
        if name in seen:
            raise InputProblem(f"duplicate path name '{name}'")
        seen.add(name)
        steps = raw.get("steps")
        if not isinstance(steps, list) or not steps:
            raise InputProblem(f"{label}.steps must be a non-empty list")
        parsed = []
        for step in steps:
            if not isinstance(step, str) or not step.strip():
                raise InputProblem(f"{label}.steps must contain lock names or 'release NAME', got {step!r}")
            words = step.split()
            if words[0] == "release":
                if len(words) != 2:
                    raise InputProblem(f"{label}: '{step}' must be 'release NAME'")
                parsed.append(("release", words[1]))
            elif len(words) == 1:
                parsed.append(("acquire", words[0]))
            else:
                raise InputProblem(f"{label}: '{step}' is not a lock name (no spaces) or 'release NAME'")
        where = raw.get("where")
        paths.append({"name": name, "where": str(where) if where is not None else None, "steps": parsed})
    return paths, reentrant, ordered


def strongly_connected(nodes: list[str], adj: dict[str, list[str]]) -> list[list[str]]:
    """Tarjan's algorithm, iterative, visiting nodes and neighbours in sorted order."""
    index_of, low, on_stack, stack, result = {}, {}, set(), [], []
    counter = 0
    for root in nodes:
        if root in index_of:
            continue
        work = [(root, iter(adj.get(root, [])))]
        index_of[root] = low[root] = counter
        counter += 1
        stack.append(root)
        on_stack.add(root)
        while work:
            node, it = work[-1]
            advanced = False
            for nxt in it:
                if nxt not in index_of:
                    index_of[nxt] = low[nxt] = counter
                    counter += 1
                    stack.append(nxt)
                    on_stack.add(nxt)
                    work.append((nxt, iter(adj.get(nxt, []))))
                    advanced = True
                    break
                if nxt in on_stack:
                    low[node] = min(low[node], index_of[nxt])
            if advanced:
                continue
            work.pop()
            if work:
                parent = work[-1][0]
                low[parent] = min(low[parent], low[node])
            if low[node] == index_of[node]:
                component = []
                while True:
                    member = stack.pop()
                    on_stack.discard(member)
                    component.append(member)
                    if member == node:
                        break
                result.append(sorted(component))
    return result


def shortest_cycle(start: str, members: set[str], adj: dict[str, list[str]]) -> list[str]:
    """Shortest cycle through start inside one strongly connected component (BFS, sorted order)."""
    parent = {start: None}
    queue = deque([start])
    while queue:
        node = queue.popleft()
        for nxt in adj.get(node, []):
            if nxt not in members:
                continue
            if nxt == start:
                cycle = [node]
                while parent[cycle[-1]] is not None:
                    cycle.append(parent[cycle[-1]])
                cycle.reverse()
                return cycle + [start]
            if nxt not in parent:
                parent[nxt] = node
                queue.append(nxt)
    return [start, start]  # unreachable for a component of two or more nodes


def topological_order(nodes: list[str], adj: dict[str, list[str]]) -> list[str]:
    indegree = {n: 0 for n in nodes}
    for n in nodes:
        for m in adj.get(n, []):
            indegree[m] += 1
    ready = sorted(n for n in nodes if indegree[n] == 0)
    order = []
    while ready:
        node = ready.pop(0)
        order.append(node)
        for m in adj.get(node, []):
            indegree[m] -= 1
            if indegree[m] == 0:
                ready.append(m)
                ready.sort()
    return order


def analyse(paths: list[dict], reentrant: set[str], ordered: set[str]) -> dict:
    findings = []

    def add(severity: str, rule: str, where: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "where": where, "message": message})

    edges: dict[tuple[str, str], set[str]] = {}
    locks: set[str] = set()
    for path in paths:
        held: list[str] = []
        label = path["name"] + (f" ({path['where']})" if path["where"] else "")
        for action, lock in path["steps"]:
            locks.add(lock)
            if action == "release":
                if lock in held:
                    held.reverse()
                    held.remove(lock)  # release the most recent hold of that lock
                    held.reverse()
                else:
                    add("WARN", "unreleased-release", label, f"releases '{lock}' which it does not hold")
                continue
            if lock in held and lock not in reentrant and lock not in ordered:
                add("FAIL", "nested-same-lock", label,
                    f"acquires '{lock}' while already holding '{lock}': a non-reentrant lock deadlocks on itself, and "
                    f"two instances taken in caller-chosen order deadlock against the reverse call; declare it "
                    f"'reentrant' or 'ordered' only if that is true, else take instances in a global order (e.g. by id)")
            for holder in dict.fromkeys(held):
                if holder != lock:
                    edges.setdefault((holder, lock), set()).add(path["name"])
            held.append(lock)

    nodes = sorted(locks)
    adj: dict[str, list[str]] = {n: [] for n in nodes}
    for (a, b) in sorted(edges):
        adj[a].append(b)

    cycles = []
    for component in strongly_connected(nodes, adj):
        if len(component) < 2:
            continue
        members = set(component)
        cycle = shortest_cycle(component[0], members, adj)
        witnesses = [{"from": cycle[i], "to": cycle[i + 1], "paths": sorted(edges[(cycle[i], cycle[i + 1])])}
                     for i in range(len(cycle) - 1)]
        cycles.append({"locks": component, "cycle": cycle, "edges": witnesses})
        detail = "; ".join(f"{w['from']} -> {w['to']} in {', '.join(w['paths'])}" for w in witnesses)
        add("FAIL", "lock-order-inversion", " -> ".join(cycle),
            f"locks {', '.join(component)} are taken in conflicting orders ({detail}); pick one global order and "
            "make every path follow it")

    order = topological_order(nodes, adj) if not cycles else None
    severity_rank = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (severity_rank[f["severity"]], f["rule"], f["where"], f["message"]))
    ok = not any(f["severity"] == "FAIL" for f in findings)
    return {
        "schema_version": 1,
        "tool": TOOL,
        "ok": ok,
        "paths": len(paths),
        "locks": nodes,
        "edges": [{"from": a, "to": b, "paths": sorted(p)} for (a, b), p in sorted(edges.items())],
        "cycles": cycles,
        "global_order": order,
        "findings": findings,
    }


def render(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    verdict = "PASS" if report["ok"] else "FAIL"
    lines = [f"{verdict}: {report['paths']} paths, {len(report['locks'])} locks, {len(report['edges'])} order edges: "
             f"{fails} fail, {warns} warn"]
    if report["global_order"] is not None:
        lines.append("global order: " + " < ".join(report["global_order"]))
    else:
        lines.append(f"{len(report['cycles'])} cycle(s) in the lock graph; no global order exists")
    for edge in report["edges"]:
        lines.append(f"  {edge['from']} -> {edge['to']}  ({', '.join(edge['paths'])})")
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['where']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("paths_file", type=Path, help="YAML or JSON file of lock acquisition paths")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        paths, reentrant, ordered = parse(load(args.paths_file))
    except InputProblem as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    report = analyse(paths, reentrant, ordered)
    print(json.dumps(report, indent=2, sort_keys=True) if args.json else render(report))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
