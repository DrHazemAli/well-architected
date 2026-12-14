#!/usr/bin/env python3
"""Gate underspecified work: find which of WHAT, WHY, PROBLEM and GOAL a request or brief lacks.

Usage:
    python3 scripts/brief_check.py request "Build me an app for our team" [--json]
    python3 scripts/brief_check.py request --file request.txt [--json]     # --file - reads stdin
    python3 scripts/brief_check.py brief BRIEF.md|BRIEF.yaml [--allow-term WORD ...] [--json]

This is a deterministic gate for a coding agent, not a language model. It looks for words and
patterns, so it can be fooled in both directions (see "Limits"). Use it to decide whether to ask
before building and to check that a written brief has the four answers; use judgement for the rest.

The four dimensions
  WHAT     the deliverable and its scope (what the first version does, what it does not)
  WHY      the motivation and who benefits
  PROBLEM  the current pain, observable today (who suffers, how often, what it costs)
  GOAL     a measurable success criterion (a number with a unit, a deadline, an acceptance test)

Mode `request` (a user's raw request, plain text)
  WHAT     The tool takes the WHAT clause: the text after a "What:" label if there is one, else the
           first sentence cut at the first WHY/PROBLEM/GOAL marker. It counts its specific words:
           words that are not stopwords, generic build verbs (build, make, create, ...), generic
           deliverable nouns (app, system, dashboard, ...) or vague terms (better, nice, ...).
             ok       >= 3 specific words (MIN_WHAT_WORDS), or a code reference (a file path, a
                      file name with an extension, `backticks`, a call like name() or a
                      camelCase/snake_case identifier)
             vague    1-2 specific words, or a generic deliverable noun alone
             missing  no specific words and no deliverable noun
  WHY      ok when a purpose clause appears: because, so that, in order to, "so <who> can/will",
           "to help/allow/let/enable/save/reduce/cut/avoid/prevent/stop/replace/comply/meet",
           "the reason/goal/purpose is", "which will let/allow/help/enable/save/reduce", or a
           "Why:" label followed by >= 3 words. Naming an audience alone ("for the sales team")
           does not count: it says who, not why.
  PROBLEM  ok when a current-state pain marker appears: currently, today, right now, manual(ly),
           by hand, spreadsheet, slow, takes N hours/days, broken, fails, error, crash, bug,
           complaint, can't, unable to, no way to, lacks, missing, waste, lose/lost, outdated,
           error-prone, delay, struggle, frustrated, or a "Problem:" label followed by >= 3 words.
  GOAL     ok when the text contains a measurable criterion:
             - a number with a unit or percent (300 ms, 2 hours, 95%, 10x, 500 users, 3 clicks)
             - a comparator before a number (under 2, at least 99, fewer than 5, from 8 to 2)
             - an amount of money ($40, EUR 40 is not detected; use the symbol)
             - a date or deadline (2026-03-31, by Friday, before Q3, by end of month, within 2 weeks)
             - an acceptance phrase (acceptance criteria, done when, success means/is/looks like,
               measured by, we will know, definition of done, Given ... When ... Then)
           A "Goal:" label alone is not enough; the goal must still be measurable (vague otherwise).
  Vague terms (better, nice, fast, modern, scalable, user-friendly, something, stuff, ...) are
  listed, and the GOAL question quotes up to two of them back to the user.
  Exit 0 when all four are ok; exit 1 ("FAIL: needs clarification") otherwise, with the
  questions to ask, in a fixed order (WHAT, WHY, PROBLEM, GOAL), from fixed templates.

Mode `brief` (a written brief)
  Markdown: sections are headings (any level) whose first word is What, Why, Problem or Goal
  (Goals); optional Non-goals (or "Out of scope") and Acceptance criteria. A heading's text runs
  to the next heading. HTML comments are ignored. YAML/JSON (.yaml, .yml, .json): a mapping with
  keys what, why, problem, goal (or goals), optional non_goals and acceptance; values are strings
  or lists of strings.
  FAIL  missing         a section is absent or empty
  FAIL  placeholder     TBD, TBC, TODO, FIXME, N/A, XXX, ??, "...", or a <placeholder> left in
  FAIL  too-short       WHAT, WHY or PROBLEM under 6 words; GOAL under 3 words (MIN_WORDS)
  FAIL  vague           a vague term outside `backticks` or "quotes" (quote the user's word to
                        keep it; or pass --allow-term WORD when the word is defined in the brief)
  FAIL  generic-what    WHAT has fewer than 3 specific words (same rule as request mode)
  FAIL  not-observable  PROBLEM has no current-state marker and no number
  FAIL  not-measurable  GOAL (plus Acceptance criteria) has no measurable criterion (as above)
  WARN  no-beneficiary  WHY names nobody who benefits (users, customers, team, we, ...)
  WARN  no-non-goals    no Non-goals / Out of scope section
  Exit 0 when there is no FAIL; 1 otherwise; 2 when the file is unreadable, is not a mapping
  (YAML/JSON), or has none of the four sections (it is not a brief).

Limits (say these out loud; they are in the skill's Verification table too)
  * English only; keyword matching, no grammar. "missing" in "show missing invoices" counts as a
    pain marker; "today" in "ship it today" counts too. A well-written sentence without any
    listed marker is reported as missing.
  * It cannot tell whether an answer is true, sensible or agreed; only whether it is there.
  * Thresholds (3 specific words, 6 words per section) are conventions of this skill chosen so a
    one-line request fails and a short paragraph passes; they are not from a standard.

Exit codes: 0 pass, 1 clarification needed / gaps found, 2 invalid input.
Deterministic: standard library (plus PyYAML for YAML briefs); no clock, randomness or network.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

TOOL = "brief-check"
DIMENSIONS = ("WHAT", "WHY", "PROBLEM", "GOAL")
MIN_WHAT_WORDS = 3
MIN_WORDS = {"WHAT": 6, "WHY": 6, "PROBLEM": 6, "GOAL": 3}

STOPWORDS = set("""
a an the and or but nor of to for in on at by with from into onto about as is are was were be been
being am it its this that these those there here i me my mine we us our ours you your yours they them
their he she him his her hers can could would should will shall may might must do does did done have
has had having so if then than when what which who whom whose how why where while not no yes up out
over under again just also too very really some any all each every more most other such only own same
like via per etc please pls kindly let lets ok okay one two three our new want wants wanted need needs
needed something anything everything nothing
""".split())

GENERIC_VERBS = set("""
build builds building make makes making create creates creating write writes writing develop develops
developing implement implements implementing code coding generate generates produce set setup design
designing do give put help add get start spin whip knock throw
""".split())

DELIVERABLE_NOUNS = {
    "app": "app", "apps": "app", "application": "app", "applications": "app", "webapp": "app",
    "website": "site", "site": "site", "web": "site", "page": "site", "pages": "site", "portal": "site",
    "landing": "site",
    "dashboard": "dashboard", "dashboards": "dashboard",
    "api": "api", "apis": "api", "service": "api", "services": "api", "backend": "api", "microservice": "api",
    "bot": "bot", "chatbot": "bot", "agent": "bot",
    "script": "script", "tool": "script", "tools": "script", "program": "script", "cli": "script",
    "system": "system", "systems": "system", "platform": "system", "software": "system", "solution": "system",
    "product": "system", "feature": "system", "features": "system", "project": "system", "module": "system",
    "component": "system", "frontend": "system", "ui": "system", "crm": "system", "erp": "system",
    "mvp": "system", "prototype": "system", "thing": "system", "things": "system", "stuff": "system",
}

WHAT_HINTS = {
    "app": "a web app, a mobile app, a desktop app, a CLI or an API; and the 3-5 tasks a user must be able to do",
    "site": "a marketing site, a docs site, or new pages inside the existing app; and which pages",
    "dashboard": "which 3-5 metrics, for which audience, from which data source, refreshed how often",
    "api": "which operations or endpoints, for which consumers, backed by which data store",
    "bot": "which channel (Slack, Teams, web chat) and the 3 requests it must handle",
    "script": "a one-off script, a reusable CLI or a scheduled job; and its input and output",
    "system": "the 3-5 core user tasks for the first version, and what is out of scope",
}
DEFAULT_HINT = "the 3-5 core tasks for the first version, and what is out of scope"

VAGUE_TERMS = [
    "something", "anything", "stuff", "thing", "things", "whatever", "somehow", "etc",
    "better", "nice", "nicer", "good", "great", "cool", "awesome", "amazing", "modern", "clean",
    "simple", "simpler", "easy", "easier", "fast", "faster", "quick", "quicker", "robust", "scalable",
    "powerful", "user-friendly", "intuitive", "seamless", "beautiful", "efficient", "smart",
    "flexible", "optimal", "best", "proper", "properly", "high-quality", "world-class",
    "enterprise-grade", "production-ready", "state-of-the-art", "next-gen", "cutting-edge",
]
VAGUE_SET = set(VAGUE_TERMS)

WHY_PATTERNS = [
    r"\bbecause\b",
    r"\bso that\b",
    r"\bin order to\b",
    r"\bso\s+(?:\w+\s+){0,2}?(?:can|could|will|would|no longer|don't|doesn't|won't|stop|avoid|get)\b",
    r"\bto (?:help|allow|let|enable|save|reduce|cut|avoid|prevent|stop|replace|comply|meet)\b",
    r"\bthe (?:reason|goal|purpose|point|motivation|aim) (?:is|being|here is)\b",
    r"\bwhich (?:will|would) (?:let|allow|help|enable|save|reduce)\b",
]
PROBLEM_PATTERNS = [
    r"\bcurrently\b", r"\btoday\b", r"\bright now\b", r"\bat the moment\b", r"\bat present\b",
    r"\bas of now\b", r"\bmanual(?:ly)?\b", r"\bby hand\b", r"\bspreadsheets?\b",
    r"\bcopy[- ](?:and[- ])?paste\b", r"\bslow(?:er|ly)?\b", r"\btoo long\b",
    r"\btakes? (?:\w+ ){0,2}?(?:seconds|minutes|hours|days|weeks)\b", r"\bbroken\b", r"\bbreaks\b",
    r"\bfail(?:s|ing|ed|ure|ures)\b", r"\berrors?\b", r"\berror-prone\b", r"\bcrash(?:es|ing|ed)?\b",
    r"\bbugs?\b", r"\boutages?\b", r"\bcomplain(?:s|ts|ing|ed)?\b", r"\bcomplaints?\b",
    r"\bcan't\b", r"\bcannot\b", r"\bcan not\b", r"\bunable to\b", r"\bno way to\b",
    r"\bdo(?:es)?n't have\b", r"\bdo(?:es)? not have\b", r"\black(?:s|ing)?\b", r"\bmissing\b",
    r"\bwast(?:e|es|ed|ing)\b", r"\blos(?:e|es|ing|t)\b", r"\boutdated\b", r"\bpainful\b",
    r"\bpain point\b", r"\bthe (?:problem|issue) is\b", r"\bstruggl(?:e|es|ing)\b", r"\bfrustrat\w*",
    r"\bdelay(?:s|ed)?\b", r"\binconsistent\b", r"\bduplicated?\b",
]
UNITS = (r"%|percent|ms|milliseconds?|s|secs?|seconds?|mins?|minutes?|h|hrs?|hours?|days?|weeks?|"
         r"months?|years?|x|times|users?|customers?|requests?|rps|qps|tps|errors?|tickets?|clicks?|"
         r"steps?|kb|mb|gb|tb|calls?|sessions?|transactions?|downloads?|signups?|sign-ups?")
MONTHS = (r"jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|"
          r"sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?")
DAYS = r"mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?"
GOAL_PATTERNS = [
    ("metric", r"\d+(?:[.,]\d+)?\s*(?:%|(?:" + UNITS + r")\b)"),
    ("comparator", r"\b(?:under|below|less than|fewer than|at most|at least|more than|no more than|"
                   r"within|up to|over|above|from \S+ to|to|by|reduce\w* to|increase\w* to)\s+[$€£]?\d"),
    ("money", r"[$€£]\s?\d"),
    ("date", r"\b\d{4}-\d{2}-\d{2}\b"),
    ("deadline", r"\b(?:by|before|until|due|no later than)\s+(?:the\s+)?(?:end of|eod|eow|eom|eoq|q[1-4]\b|"
                 r"next \w+|" + MONTHS + r"|" + DAYS + r")"),
    ("deadline", r"\bwithin\s+(?:\d+|one|two|three|four|five|six|a)\s+(?:days?|weeks?|months?|sprints?)\b"),
    ("acceptance", r"\b(?:acceptance (?:criteria|criterion|tests?)|done when|definition of done|"
                   r"success (?:means|is|looks like|criteria|criterion|metric)|measured by|we will know|"
                   r"we'll know)\b"),
    ("acceptance", r"\bgiven\b.+\bwhen\b.+\bthen\b"),
]
CODE_REF = re.compile(
    r"`[^`]+`|\b[\w./-]+/[\w.-]+\.\w{1,5}\b|\b\w+\.(?:py|ts|tsx|js|jsx|go|java|cs|php|rb|rs|kt|sql|ya?ml|json|md)\b"
    r"|\b[A-Za-z_]\w*\(\)|\b[a-z]+[A-Z]\w*\b|\b[a-z]+_[a-z_]+\b")
LABEL = re.compile(r"(?im)^\s*(what|why|problem|goals?)\s*[:\-–]\s*(.+)$")
AUDIENCE = re.compile(
    r"\b(?:users?|customers?|clients?|team|teams|staff|admins?|administrators?|operators?|agents?|"
    r"managers?|developers?|engineers?|finance|support|sales|ops|partners?|members?|students?|"
    r"patients?|employees?|buyers?|sellers?|we|our|us|i|my|they|their|people|everyone)\b")
PLACEHOLDER = re.compile(r"(?i)\b(?:tbd|tbc|todo|fixme|n/a|xxx)\b|\?\?|\.\.\.|…|<(?!https?:)[^<>]{1,400}>")

WORD = re.compile(r"[a-z0-9]+(?:[-'][a-z0-9]+)*")


class InputProblem(Exception):
    pass


def words(text: str) -> list[str]:
    return WORD.findall(text.lower())


def specific_words(text: str) -> list[str]:
    seen = []
    for w in words(text):
        if (w in STOPWORDS or w in GENERIC_VERBS or w in DELIVERABLE_NOUNS or w in VAGUE_SET
                or w.isdigit() or len(w) < 2 or w in seen):
            continue
        seen.append(w)
    return seen


def first_match(patterns, text: str):
    best = None
    for pattern in patterns:
        m = re.search(pattern, text, re.I)
        if m and (best is None or m.start() < best.start()):
            best = m
    return best


GOAL_PRIORITY = ("acceptance", "comparator", "deadline", "date", "money", "metric")


def goal_match(text: str):
    """The strongest goal evidence: kinds in GOAL_PRIORITY order, earliest match within a kind."""
    found: dict[str, re.Match] = {}
    for kind, pattern in GOAL_PATTERNS:
        m = re.search(pattern, text, re.I | re.S)
        if m and (kind not in found or m.start() < found[kind].start()):
            found[kind] = m
    for kind in GOAL_PRIORITY:
        if kind in found:
            return kind, found[kind]
    return None


def strip_quoted(text: str) -> str:
    return re.sub(r"`[^`]*`|\"[^\"\n]*\"|“[^”\n]*”", " ", text)


def vague_hits(text: str, allowed: set[str]) -> list[str]:
    hits = []
    for w in words(strip_quoted(text)):
        if w in VAGUE_SET and w not in allowed and w not in hits:
            hits.append(w)
    return hits


def deliverable(text: str) -> str | None:
    for w in words(text):
        if w in DELIVERABLE_NOUNS:
            return w
    return None


def what_clause(text: str, labels: dict[str, str]) -> str:
    if "WHAT" in labels:
        return labels["WHAT"]
    first = re.split(r"[.!?](?:\s|$)|\n", text.strip(), maxsplit=1)[0]
    cut = len(first)
    for m in (first_match(WHY_PATTERNS, first), first_match(PROBLEM_PATTERNS, first)):
        if m:
            cut = min(cut, m.start())
    for _, pattern in GOAL_PATTERNS:
        m = re.search(pattern, first, re.I | re.S)
        if m:
            cut = min(cut, m.start())
    return first[:cut]


def judge_what(clause: str) -> dict:
    spec = specific_words(clause)
    code = CODE_REF.search(clause)
    noun = deliverable(clause)
    if code or len(spec) >= MIN_WHAT_WORDS:
        evidence = code.group(0) if code else ", ".join(spec[:6])
        return {"status": "ok", "evidence": evidence,
                "detail": f"{len(spec)} specific words" + (", code reference" if code else "")}
    if spec or noun:
        detail = f"{len(spec)} specific word(s)" + (f" ({', '.join(spec)})" if spec else "")
        if noun:
            detail += f" around the generic deliverable \"{noun}\""
        return {"status": "vague", "evidence": None, "detail": detail + f"; need >= {MIN_WHAT_WORDS}"}
    return {"status": "missing", "evidence": None, "detail": "no deliverable or scope named"}


def labelled(labels: dict[str, str], key: str) -> str | None:
    value = labels.get(key)
    return value if value and len(words(value)) >= 3 else None


def analyse_request(text: str) -> dict:
    labels: dict[str, str] = {}
    for m in LABEL.finditer(text):
        key = m.group(1).upper().rstrip("S") if m.group(1).lower().startswith("goal") else m.group(1).upper()
        labels.setdefault(key, m.group(2).strip())

    dims: dict[str, dict] = {"WHAT": judge_what(what_clause(text, labels))}

    m = first_match(WHY_PATTERNS, text)
    if m:
        dims["WHY"] = {"status": "ok", "evidence": m.group(0), "detail": "purpose clause"}
    elif labelled(labels, "WHY"):
        dims["WHY"] = {"status": "ok", "evidence": labels["WHY"][:60], "detail": "Why: label"}
    else:
        dims["WHY"] = {"status": "missing", "evidence": None,
                       "detail": "no purpose clause (because, so that, in order to, so <who> can ...)"}

    m = first_match(PROBLEM_PATTERNS, text)
    if m:
        dims["PROBLEM"] = {"status": "ok", "evidence": m.group(0), "detail": "current-state marker"}
    elif labelled(labels, "PROBLEM"):
        dims["PROBLEM"] = {"status": "ok", "evidence": labels["PROBLEM"][:60], "detail": "Problem: label"}
    else:
        dims["PROBLEM"] = {"status": "missing", "evidence": None,
                           "detail": "no current-state pain (currently, today, manual, slow, fails, can't ...)"}

    g = goal_match(text)
    if g:
        dims["GOAL"] = {"status": "ok", "evidence": g[1].group(0)[:60], "detail": f"{g[0]} criterion"}
    elif "GOAL" in labels:
        dims["GOAL"] = {"status": "vague", "evidence": None,
                        "detail": "a goal is stated but has no number, deadline or acceptance test"}
    else:
        dims["GOAL"] = {"status": "missing", "evidence": None,
                        "detail": "no number with a unit, deadline or acceptance phrase"}

    vague = vague_hits(text, set())
    noun = deliverable(text)
    questions = []
    for dim in DIMENSIONS:
        if dims[dim]["status"] == "ok":
            continue
        if dim == "WHAT":
            hint = WHAT_HINTS.get(DELIVERABLE_NOUNS.get(noun or "", ""), DEFAULT_HINT)
            questions.append(f"WHAT: What exactly should the first version do, and what is out of scope? "
                             f"For example: {hint}.")
        elif dim == "WHY":
            questions.append("WHY: Why is this needed now, and who will use it or benefit from it?")
        elif dim == "PROBLEM":
            questions.append("PROBLEM: What happens today without it? Describe one recent case where the "
                             "current way fails, is slow or costs money.")
        else:
            q = ("GOAL: How will we know it worked? Give one measurable result or acceptance test "
                 "(a number with a unit, a deadline, or \"done when ...\").")
            quoted = [t for t in vague if t not in {"something", "anything", "stuff", "thing", "things",
                                                       "whatever", "somehow", "etc"}][:2]
            if quoted:
                q += " You said " + " and ".join(f"\"{t}\"" for t in quoted) + \
                     ": compared with what, and what number is good enough?"
            questions.append(q)
    ok = not questions
    return {"schema_version": 1, "tool": TOOL, "ok": ok, "mode": "request",
            "dimensions": dims, "vague_terms": vague, "questions": questions}


def render_request(report: dict) -> str:
    dims = report["dimensions"]
    gaps = [d for d in DIMENSIONS if dims[d]["status"] != "ok"]
    if report["ok"]:
        lines = ["PASS: request states WHAT, WHY, PROBLEM and GOAL"]
    else:
        summary = ", ".join(f"{d} {dims[d]['status']}" for d in gaps)
        lines = [f"FAIL: needs clarification: {len(gaps)} of 4 missing or vague ({summary})"]
    for d in DIMENSIONS:
        info = dims[d]
        ev = f" [\"{info['evidence']}\"]" if info["evidence"] else ""
        lines.append(f"{d:<8} {info['status']:<8} {info['detail']}{ev}")
    if report["vague_terms"]:
        lines.append("vague terms: " + ", ".join(report["vague_terms"]))
    if report["questions"]:
        lines.append(f"Ask in one message ({len(report['questions'])} question(s)), offering defaults:")
        for i, q in enumerate(report["questions"], 1):
            lines.append(f"{i}. {q}")
    return "\n".join(lines)


# ---------------------------------------------------------------- brief mode

SECTION_KEYS = {
    "what": "WHAT", "why": "WHY", "problem": "PROBLEM", "problems": "PROBLEM", "goal": "GOAL",
    "goals": "GOAL", "non-goals": "NONGOALS", "nongoals": "NONGOALS", "non_goals": "NONGOALS",
    "out": "NONGOALS", "acceptance": "ACCEPTANCE", "acceptance_criteria": "ACCEPTANCE",
}


def parse_markdown(text: str) -> dict[str, str]:
    text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
    sections: dict[str, list[str]] = {}
    current = None
    in_fence = False
    for line in text.splitlines():
        if re.match(r"^\s*(```|~~~)", line):
            in_fence = not in_fence
        heading = None if in_fence else re.match(r"^#{1,6}\s+(.+?)\s*#*\s*$", line)
        if heading:
            first = re.match(r"[a-z]+(?:[-_][a-z]+)*", heading.group(1).strip().lower().lstrip("*_ "))
            key = SECTION_KEYS.get(first.group(0)) if first else None
            if key == "NONGOALS" and first.group(0) == "out" and "scope" not in heading.group(1).lower():
                key = None
            current = key
            if key and key not in sections:
                sections[key] = []
            continue
        if current:
            sections[current].append(line)
    return {k: "\n".join(v).strip() for k, v in sections.items()}


def parse_structured(path: Path, text: str) -> dict[str, str]:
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
        raise InputProblem(f"{path} must be a mapping with keys what, why, problem, goal")
    sections = {}
    for raw_key, value in data.items():
        key = SECTION_KEYS.get(str(raw_key).strip().lower().replace(" ", "_"))
        if key is None:
            continue
        if isinstance(value, list):
            value = "\n".join(str(v) for v in value if v is not None)
        elif value is None:
            value = ""
        sections[key] = str(value).strip()
    return sections


def analyse_brief(path: Path, allowed: set[str]) -> dict:
    try:
        text = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as exc:
        raise InputProblem(f"cannot read {path}: {exc}") from exc
    if path.suffix.lower() in (".yaml", ".yml", ".json"):
        sections = parse_structured(path, text)
    else:
        sections = parse_markdown(text)
    if not any(k in sections for k in DIMENSIONS):
        raise InputProblem(f"{path} has none of the sections What, Why, Problem, Goal; it is not a brief "
                           f"(see assets/templates/brief-template.md)")
    findings: list[dict] = []
    fields: dict[str, dict] = {}

    def add(sev, rule, dim, message):
        findings.append({"severity": sev, "rule": rule, "section": dim, "message": message})

    for dim in DIMENSIONS:
        body = sections.get(dim, "")
        count = len(words(body))
        fields[dim] = {"present": bool(body), "words": count}
        if not body:
            add("FAIL", "missing", dim, f"no {dim.title()} section, or it is empty")
            continue
        ph = PLACEHOLDER.search(body)
        if ph:
            add("FAIL", "placeholder", dim, f"placeholder left in: {' '.join(ph.group(0).split())[:60]!r}")
        if count < MIN_WORDS[dim]:
            add("FAIL", "too-short", dim, f"{count} words; write at least {MIN_WORDS[dim]}")
        hits = vague_hits(body, allowed)
        if hits:
            add("FAIL", "vague", dim, "vague terms: " + ", ".join(hits) +
                "; replace each with what it means here (a number, a named behaviour), or quote the user")
        if dim == "WHAT":
            spec = specific_words(body)
            if len(spec) < MIN_WHAT_WORDS and not CODE_REF.search(body):
                add("FAIL", "generic-what", dim,
                    f"names only a generic deliverable ({len(spec)} specific words); say what it does and for whom")
        elif dim == "PROBLEM":
            if not first_match(PROBLEM_PATTERNS, body) and not re.search(r"\d", body):
                add("FAIL", "not-observable", dim,
                    "describe what happens today: who is affected, how often, how long it takes, what breaks")
        elif dim == "GOAL":
            g = goal_match(body + "\n" + sections.get("ACCEPTANCE", ""))
            if g:
                fields[dim]["measurable"] = g[1].group(0)[:60]
            else:
                add("FAIL", "not-measurable", dim,
                    "add a number with a unit, a deadline, or an acceptance test (\"done when ...\")")
        elif dim == "WHY":
            if not AUDIENCE.search(body.lower()):
                add("WARN", "no-beneficiary", dim, "say who benefits (users, a team, customers)")
    if not sections.get("NONGOALS"):
        add("WARN", "no-non-goals", "NONGOALS",
            "no Non-goals section; list what is deliberately out of scope for the first version")
    order = {"FAIL": 0, "WARN": 1}
    rank = {d: i for i, d in enumerate((*DIMENSIONS, "NONGOALS"))}
    findings.sort(key=lambda f: (order[f["severity"]], rank[f["section"]], f["rule"]))
    ok = not any(f["severity"] == "FAIL" for f in findings)
    return {"schema_version": 1, "tool": TOOL, "ok": ok, "mode": "brief", "file": path.name,
            "sections": fields, "allowed_terms": sorted(allowed), "findings": findings}


def render_brief(report: dict) -> str:
    fails = [f for f in report["findings"] if f["severity"] == "FAIL"]
    warns = len(report["findings"]) - len(fails)
    if report["ok"]:
        lines = [f"PASS: {report['file']}: WHAT, WHY, PROBLEM and GOAL are complete ({warns} warn)"]
    else:
        lines = [f"FAIL: {report['file']}: {len(fails)} gap(s), {warns} warn"]
    for dim in DIMENSIONS:
        info = report["sections"][dim]
        status = "ok" if not any(f["section"] == dim and f["severity"] == "FAIL" for f in fails) else "gap"
        extra = f", measurable: \"{info['measurable']}\"" if info.get("measurable") else ""
        lines.append(f"{dim:<8} {status:<4} {info['words']} words{extra}")
    for f in report["findings"]:
        lines.append(f"[{f['severity']}] {f['rule']}: {f['section']}: {f['message']}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="mode", required=True)
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--json", action="store_true", help="print a JSON report")
    req = sub.add_parser("request", parents=[common], help="check a raw request for the four answers")
    req.add_argument("text", nargs="?", help="the request text (or use --file)")
    req.add_argument("--file", help="read the request from a file; - reads stdin")
    brf = sub.add_parser("brief", parents=[common], help="validate a written brief (Markdown, YAML or JSON)")
    brf.add_argument("file", type=Path)
    brf.add_argument("--allow-term", action="append", default=[],
                     help="accept a vague term the brief defines (repeatable)")
    args = parser.parse_args(argv)
    try:
        if args.mode == "request":
            if (args.text is None) == (args.file is None):
                raise InputProblem("give the request text or --file, not both and not neither")
            if args.file == "-":
                text = sys.stdin.read()
            elif args.file:
                try:
                    text = Path(args.file).read_text(encoding="utf-8")
                except (OSError, UnicodeDecodeError) as exc:
                    raise InputProblem(f"cannot read {args.file}: {exc}") from exc
            else:
                text = args.text
            if not text.strip():
                raise InputProblem("the request is empty")
            report = analyse_request(text)
            out = render_request(report)
        else:
            allowed = {t.strip().lower() for t in args.allow_term if t.strip()}
            report = analyse_brief(args.file, allowed)
            out = render_brief(report)
    except InputProblem as exc:
        if args.json:
            print(json.dumps({"schema_version": 1, "tool": TOOL, "ok": False, "error": str(exc)}, indent=2))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2, sort_keys=True) if args.json else out)
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
