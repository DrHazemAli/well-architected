#!/usr/bin/env python3
"""Validate a catalogue of aggregates, commands and domain events for one bounded context.

Usage:
    python3 scripts/event_catalog.py CATALOG.yaml [--accept-word WORD ...] [--json]

Input: a YAML (or JSON) file:

    context: ordering
    value_objects: [Money, Address]          # optional: shared value objects of the context
    aggregates:
      - name: Order                          # the aggregate root
        id: OrderId                          # identity type other aggregates use to refer to it
        entities: [OrderLine]                # internal entities, reachable only through the root
        value_objects: [ShippingAddress]     # optional: value objects owned by this aggregate
        fields:                              # optional: state of the root, name -> type
          buyer: BuyerId                     # another aggregate, by identity: fine
          lines: List<OrderLine>             # own entity: fine
        invariants:
          - The order total equals the sum of its line totals.
    commands:
      - name: PlaceOrder                     # imperative
        aggregate: Order                     # exactly one target aggregate
        emits: [OrderPlaced]                 # optional: events this command may raise
    events:
      - name: OrderPlaced                    # past tense
        aggregate: Order                     # exactly one owning aggregate
        payload: {orderId: OrderId, total: Money}   # optional: name -> type

Rules (FAIL makes the exit code 1; WARN does not):
  FAIL event-tense        an event name contains no past-tense word. The name is split into words
                          (PascalCase, camelCase, snake_case, kebab-case), a trailing "Event" /
                          "DomainEvent" / "IntegrationEvent" and version suffix "V2" are dropped,
                          and a word counts as past tense when it ends in "ed" (minus a short list of
                          non-verbs such as "Need", "Seed", "Speed") or is in the built-in list of
                          irregular past participles (Sent, Paid, Built, Held, Taken, ...).
                          --accept-word adds words. Microsoft's .NET microservices guide: "the class
                          name of the event should be represented as a past-tense verb".
  FAIL event-owner        an event names no aggregate, several, or one that is not declared; or the
                          same event name is declared twice.
  FAIL command-target     a command names no aggregate, several, or one that is not declared.
  FAIL command-emits      a command emits an event that is not declared, or that another aggregate
                          owns (the command would change two aggregates).
  FAIL invariants         an aggregate lists no invariants. Microsoft's tactical DDD guidance: "Use
                          aggregates to model transactional invariants."
  FAIL cross-aggregate    a field or event payload type names another aggregate's root (hold its id
                          instead) or one of its internal entities. Fowler: references from outside
                          the aggregate should only go to the root; Microsoft: reference other
                          aggregates by identity only.
  FAIL shared-entity      an entity is listed by more than one aggregate.
  WARN command-tense      a command name looks like an event: it starts with a declared aggregate or
                          entity name and its last word is past tense (OrderShipped; MarkOrderPaid is fine).
  WARN unused-aggregate   an aggregate that no command targets.
  WARN unemitted-event    an event that commands declare no emits for, when at least one command
                          declares emits.
  Type matching: collection and generic wrappers are unwrapped (List<X>, X[], list[X], Set<X>,
  Optional<X>, X?), and every identifier in the type is compared with declared names.

Exit codes: 0 no FAIL findings, 1 at least one FAIL, 2 invalid input (structure, not content).
Deterministic: standard library plus PyYAML for YAML input; findings sorted; no clock,
randomness or network.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

TOOL = "event-catalog"
EVENT_SUFFIXES = ("IntegrationEvent", "DomainEvent", "Event")
VERSION_SUFFIX = re.compile(r"V\d+$")
NOT_PAST_ED = {"bed", "bleed", "breed", "creed", "deed", "embed", "exceed", "feed", "greed", "heed", "need",
               "proceed", "red", "reed", "seed", "shred", "sled", "speed", "steed", "succeed", "weed", "wed"}
IRREGULAR_PAST = {
    "arisen", "awoken", "been", "beaten", "become", "begun", "bent", "bid", "bitten", "bled", "blown", "borne",
    "born", "bought", "bound", "broken", "brought", "built", "burnt", "cast", "caught", "chosen", "come",
    "cut", "dealt", "done", "drawn", "driven", "dug", "eaten", "fallen", "fed", "felt", "fled", "flown",
    "forbidden", "forecast", "forgiven", "forgotten", "found", "frozen", "given", "gone", "got", "gotten",
    "grown", "held", "hidden", "hit", "hung", "hurt", "kept", "knelt", "known", "laid", "led", "left", "lent",
    "let", "lit", "lost", "made", "meant", "met", "mislaid", "misread", "overcome", "overdrawn", "overpaid",
    "overridden", "overrun", "overseen", "overtaken", "overthrown", "overwritten", "paid", "prepaid", "proven",
    "put", "quit", "read", "rebuilt", "redone", "redrawn", "rehung", "remade", "repaid", "reread", "rerun",
    "reset", "resent", "resold", "retaken", "retold", "rewound", "rewritten", "rid", "ridden", "risen", "run",
    "said", "seen", "sent", "set", "sewn", "shaken", "shed", "shone", "shot", "shown", "shrunk", "shut",
    "slept", "slid", "sold", "sought", "sown", "spent", "spilt", "split", "spoken", "spread", "sprung",
    "stolen", "struck", "stuck", "stung", "sung", "sunk", "sworn", "swept", "swum", "swung", "taken", "taught",
    "thought", "thrown", "told", "torn", "undergone", "underpaid", "understood", "undertaken", "undone",
    "unbound", "unfrozen", "upheld", "upset", "withdrawn", "withheld", "won", "worn", "wound", "woven",
    "written", "wrung", "agreed", "decreed", "disagreed", "freed", "guaranteed", "refereed",
}
WORD_SPLIT = re.compile(r"[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+")
IDENT = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")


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
        raise InputProblem("the catalogue must be a mapping with 'aggregates', 'commands' and 'events'")
    return data


def words(name: str) -> list[str]:
    for suffix in EVENT_SUFFIXES:
        if name.endswith(suffix) and len(name) > len(suffix):
            name = name[: -len(suffix)]
            break
    name = VERSION_SUFFIX.sub("", name)
    return [w.lower() for w in WORD_SPLIT.findall(name) if not w.isdigit()]


def is_past(word: str, extra: set[str]) -> bool:
    if word in IRREGULAR_PAST or word in extra:
        return True
    return len(word) > 3 and word.endswith("ed") and word not in NOT_PAST_ED


def type_names(type_text) -> list[str]:
    if not isinstance(type_text, str):
        return []
    return IDENT.findall(type_text)


def str_list(value, label: str) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, list) or not all(isinstance(v, str) and v.strip() for v in value):
        raise InputProblem(f"{label} must be a list of names")
    return list(value)


def str_map(value, label: str) -> dict[str, str]:
    if value is None:
        return {}
    if not isinstance(value, dict) or not all(isinstance(v, str) for v in value.values()):
        raise InputProblem(f"{label} must be a mapping of name -> type")
    return {str(k): v for k, v in value.items()}


def items(data: dict, key: str) -> list[dict]:
    raw = data.get(key)
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise InputProblem(f"'{key}' must be a list")
    for index, item in enumerate(raw, 1):
        if not isinstance(item, dict) or not isinstance(item.get("name"), str) or not item["name"].strip():
            raise InputProblem(f"{key}[{index}] must be a mapping with a non-empty 'name'")
    return raw


def analyse(data: dict, extra_words: set[str]) -> dict:
    context = str(data.get("context") or "context")
    raw_aggs = items(data, "aggregates")
    if not raw_aggs:
        raise InputProblem("'aggregates' must list at least one aggregate")
    commands = items(data, "commands")
    events = items(data, "events")
    str_list(data.get("value_objects"), "value_objects")

    findings = []

    def add(severity: str, rule: str, subject: str, message: str) -> None:
        findings.append({"severity": severity, "rule": rule, "subject": subject, "message": message})

    aggregates: dict[str, dict] = {}
    for index, raw in enumerate(raw_aggs, 1):
        label = f"aggregates[{index}]"
        name = raw["name"]
        if name in aggregates:
            raise InputProblem(f"aggregate '{name}' is declared twice")
        invariants = raw.get("invariants")
        if invariants is not None and (not isinstance(invariants, list) or not all(isinstance(i, str) for i in invariants)):
            raise InputProblem(f"{label}.invariants must be a list of sentences")
        identity = raw.get("id")
        if identity is not None and (not isinstance(identity, str) or not identity.strip()):
            raise InputProblem(f"{label}.id must be a type name")
        aggregates[name] = {
            "name": name,
            "id": identity,
            "entities": str_list(raw.get("entities"), f"{label}.entities"),
            "value_objects": str_list(raw.get("value_objects"), f"{label}.value_objects"),
            "fields": str_map(raw.get("fields"), f"{label}.fields"),
            "invariants": [i for i in (invariants or []) if i.strip()],
        }

    entity_owner: dict[str, list[str]] = {}
    for agg in aggregates.values():
        for entity in agg["entities"]:
            entity_owner.setdefault(entity, []).append(agg["name"])
    for entity, owners in sorted(entity_owner.items()):
        if len(owners) > 1:
            add("FAIL", "shared-entity", entity, f"entity listed by {', '.join(sorted(owners))}; an entity belongs to one aggregate")

    def cross_refs(owner: str | None, type_text: str) -> list[str]:
        problems = []
        for ident in type_names(type_text):
            if ident in aggregates and ident != owner:
                problems.append(f"holds aggregate root {ident} by reference; hold {aggregates[ident]['id'] or ident + 'Id'} instead")
            for other in entity_owner.get(ident, []):
                if other != owner:
                    problems.append(f"reaches into {other}'s internal entity {ident}; go through {other} or copy the values needed")
        return problems

    for agg in aggregates.values():
        if not agg["invariants"]:
            add("FAIL", "invariants", agg["name"], "no invariants listed; write the rules this aggregate keeps true in one transaction")
        for field, type_text in sorted(agg["fields"].items()):
            for problem in cross_refs(agg["name"], type_text):
                add("FAIL", "cross-aggregate", f"{agg['name']}.{field}", problem)

    # events
    event_owner: dict[str, str] = {}
    seen_events: set[str] = set()
    for index, ev in enumerate(events, 1):
        name = ev["name"]
        payload = str_map(ev.get("payload"), f"events[{index}].payload")
        if name in seen_events:
            add("FAIL", "event-owner", name, "event declared more than once; each event has exactly one owner")
            continue
        seen_events.add(name)
        owner = ev.get("aggregate")
        if not isinstance(owner, str):
            add("FAIL", "event-owner", name, f"aggregate must name exactly one aggregate, got {json.dumps(owner)}")
        elif owner not in aggregates:
            add("FAIL", "event-owner", name, f"owner '{owner}' is not a declared aggregate")
        else:
            event_owner[name] = owner
        parts = words(name)
        if not any(is_past(w, extra_words) for w in parts):
            add("FAIL", "event-tense", name,
                f"no past-tense word in {parts}; name what happened (e.g. OrderPlaced), or --accept-word if it is past tense")
        for field, type_text in sorted(payload.items()):
            for problem in cross_refs(owner if isinstance(owner, str) else None, type_text):
                add("FAIL", "cross-aggregate", f"{name}.{field}", problem)

    # commands
    targeted: set[str] = set()
    emitted: set[str] = set()
    any_emits = False
    for index, cmd in enumerate(commands, 1):
        name = cmd["name"]
        target = cmd.get("aggregate")
        emits = str_list(cmd.get("emits"), f"commands[{index}].emits")
        any_emits = any_emits or bool(emits)
        if not isinstance(target, str):
            add("FAIL", "command-target", name, f"aggregate must name exactly one aggregate, got {json.dumps(target)}")
            target = None
        elif target not in aggregates:
            add("FAIL", "command-target", name, f"target '{target}' is not a declared aggregate")
            target = None
        else:
            targeted.add(target)
        parts = words(name)
        nouns = sorted(set(aggregates) | set(entity_owner), key=len, reverse=True)
        starts_with_noun = any(name.startswith(n) and name[len(n):][:1].isupper() for n in nouns)
        if parts and starts_with_noun and is_past(parts[-1], extra_words):
            add("WARN", "command-tense", name, "reads like an event; name commands as requests (PlaceOrder, not OrderPlaced)")
        for ev_name in emits:
            emitted.add(ev_name)
            if ev_name not in seen_events:
                add("FAIL", "command-emits", name, f"emits undeclared event '{ev_name}'")
            elif target and event_owner.get(ev_name) and event_owner[ev_name] != target:
                add("FAIL", "command-emits", name,
                    f"targets {target} but emits {ev_name}, owned by {event_owner[ev_name]}; one command changes one "
                    f"aggregate, and {event_owner[ev_name]} should react to an event instead")

    for agg in sorted(aggregates):
        if agg not in targeted:
            add("WARN", "unused-aggregate", agg, "no command targets this aggregate")
    if any_emits:
        for ev_name in sorted(seen_events - emitted):
            add("WARN", "unemitted-event", ev_name, "no command declares that it emits this event")

    order = {"FAIL": 0, "WARN": 1}
    findings.sort(key=lambda f: (order[f["severity"]], f["rule"], f["subject"], f["message"]))
    return {
        "schema_version": 1,
        "tool": TOOL,
        "ok": not any(f["severity"] == "FAIL" for f in findings),
        "context": context,
        "aggregates": len(aggregates),
        "commands": len(commands),
        "events": len(events),
        "findings": findings,
    }


def render(report: dict) -> str:
    fails = sum(1 for f in report["findings"] if f["severity"] == "FAIL")
    warns = len(report["findings"]) - fails
    lines = [f"{'PASS' if report['ok'] else 'FAIL'}: {report['context']}: {fails} fail, {warns} warn",
             f"{report['aggregates']} aggregates, {report['commands']} commands, {report['events']} events"]
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['subject']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("catalog", type=Path, help="YAML or JSON catalogue")
    parser.add_argument("--accept-word", action="append", default=[], metavar="WORD",
                        help="extra word to accept as past tense (repeatable), e.g. Rebid")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)
    try:
        report = analyse(load(args.catalog), {w.lower() for w in args.accept_word})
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
