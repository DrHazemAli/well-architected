---
name: requirements-clarification
description: >-
  Stops a coding agent from building on a guess when a request is underspecified ("build me an
  app", "make a dashboard", "make it better"). It looks in the repository first, then asks at most
  four short questions in one message (WHAT the deliverable and scope are, WHY it is needed and
  for whom, which PROBLEM is observable today, which measurable GOAL proves success), offers
  defaults, writes a short brief, confirms it and only then builds. Ships a deterministic gate
  that detects which of the four answers a request or brief lacks and prints the questions. Use
  when the user asks to build, make or create an app, system, tool, feature or dashboard with
  little detail, says "something like", "make it better/faster/modern", or when you are unsure
  what done looks like, need acceptance criteria, a requirements brief, or must handle "just do it".
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "requirements, clarification, clarifying questions, scope, acceptance criteria, brief, problem statement, goals, non-goals, ambiguity"
---

# Requirements Clarification

An agent that builds from "make me an app" will build *an* app: plausible, polished and wrong.
The expensive mistakes in software are rarely bugs in code; they are correct code for the wrong
problem. Good clarification is short and cheap: look in the repository first, ask at most four
questions in one message with sensible defaults, turn the answers into a brief of a few lines
(WHAT, WHY, PROBLEM, GOAL), confirm it, then build exactly that. When the request is already
specific, good clarification is asking nothing.

## When to use

- A request names a deliverable type but not its behaviour: "build me an app", "make a
  dashboard", "create an API for orders", "write a bot".
- A request asks for a quality without a measure: "make it faster", "make checkout better",
  "modernise the UI", "make it scalable".
- Several reasonable interpretations would lead to different architectures, data models or costs.
- The work is large, hard to undo or touches other teams (new service, schema, public API,
  billing, data deletion).
- You cannot write a test that would tell you the work is done.

## When not to use

- The request is specific and small: "rename `getUser` to `fetchUser`", "fix the off-by-one in
  `paginate()`", a failing test with a stack trace. Do it.
- The answer is in the repository: README, issue or ticket text, `CLAUDE.md`/`AGENTS.md`,
  existing code, tests, ADRs. Read them instead of asking.
- Searching for existing code to reuse before you build: use `reuse-and-compatibility`.
- Writing a full design document or architecture decision record: use `architecture-governance`
  or `documentation`; this skill produces the short brief that feeds them.
- Planning a backlog, estimating or running a team process: use `project-management`.
- Designing the test suite that proves the goal: use `testing-strategies`.

## Core principles

1. **Look before you ask.** Never ask what the repository, the issue or the user's earlier
   messages already answer. Every unnecessary question costs the user more than a minute of your
   reading.
2. **Four answers, not forty questions.** You need WHAT (deliverable and scope), WHY (motivation
   and who benefits), PROBLEM (the pain observable today) and GOAL (a measurable success
   criterion). Anything else is a detail you can default and state.
3. **Problem before solution.** "Build a dashboard" is a solution. Ask what happens today that
   hurts; a concrete story of the status quo is the baseline that tells you whether any solution
   is better. Asking "why?" again on the first answer often moves you from a symptom to the cause.
4. **Measurable or it is not a goal.** "Faster", "better", "user-friendly" become a number with a
   unit, a deadline or an acceptance test ("done when …"). If the user cannot give one, propose one.
5. **Ask once, with defaults.** One message, at most four numbered questions, each with a
   proposed default or two or three options, and an explicit "or say 'use defaults'". Never drip
   questions one per turn.
6. **Write it down, confirm, then build.** Turn the answers into a brief of 10-30 lines with
   non-goals, run the check, show it, and start once the user agrees (or does not object when you
   said you would proceed).
7. **"Just do it" means state assumptions, not skip thinking.** Proceed with the smallest,
   reversible version on the existing stack, list every assumption up front, and make each one
   easy to change.

## Workflow

1. **Triage the request.** Is it specific and reversible? Do it. Is it a bug with a reproduction?
   Do it. Otherwise continue.
2. **Look first.** Read the README, the linked issue or ticket, `CLAUDE.md`/`AGENTS.md`, recent
   commits and the code around the change. Note what they already answer (stack, users,
   conventions, existing features). Run `reuse-and-compatibility` if the request may already exist.
3. **Run the gate on the request.**
   `python3 scripts/brief_check.py request "<the user's words plus what the repo told you>"`
   (or `--file request.txt`). PASS: skip to step 6. FAIL: it lists which of WHAT, WHY, PROBLEM,
   GOAL are missing or vague and prints templated questions.
4. **Ask once.** Edit the printed questions into one message: drop any the repository answered,
   add a default or options to each, keep at most four, and offer "reply 'use defaults' and I will
   start". See [references/asking-patterns.md](references/asking-patterns.md) for defaults by
   request type.
5. **If the user says "just do it"**, do not ask again: pick defaults (step 4's), write them as an
   Assumptions list in the brief, and continue.
6. **Write the brief** from [assets/templates/brief-template.md](assets/templates/brief-template.md):
   What, Why, Problem, Goal, Non-goals, optional Acceptance criteria and Assumptions. Keep it
   short; quote the user's own words where you can.
7. **Check the brief.** `python3 scripts/brief_check.py brief brief.md`. Fix every FAIL (vague
   word, missing number, placeholder). Use `--allow-term WORD` only when the brief defines the word.
8. **Confirm in one line.** Show the brief and say what you will build first; proceed on a yes,
   or on silence if you said you would.
9. **Build to the goal.** Turn the GOAL into an acceptance test first (see Examples), keep the
   non-goals out, and report against the brief when done.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| The request is specific, small and reversible | Do it, no questions | Asking costs more than a cheap redo |
| The repo, issue or earlier messages answer it | Read, then state what you found | Questions the codebase answers waste the user's time |
| Only the GOAL is missing | Propose a measurable goal and proceed unless they object | One proposal is faster than an open question |
| Two or more of the four are missing on large work | Ask once, up to 4 questions with defaults | Wrong scope is the most expensive defect |
| The user asks for a solution ("add a dashboard") | Ask for the problem it solves today | The problem is the test that tells which solution fits |
| The user says "just do it" or is unavailable | Assumptions list + smallest reversible version | Progress without hidden guesses |
| The work is irreversible (data deletion, public API, billing) | Always confirm the brief first, even if asked to hurry | The cost of a wrong guess cannot be undone |
| The answers conflict (goal vs. non-goal) | Name the conflict and ask which wins | Building both satisfies neither |

## Examples

### The gate on a vague request

```text
$ python3 scripts/brief_check.py request --file assets/examples/request-vague.txt
FAIL: needs clarification: 4 of 4 missing or vague (WHAT vague, WHY missing, PROBLEM missing, GOAL missing)
WHAT     vague    1 specific word(s) (manage) around the generic deliverable "app"; need >= 3
WHY      missing  no purpose clause (because, so that, in order to, so <who> can ...)
PROBLEM  missing  no current-state pain (currently, today, manual, slow, fails, can't ...)
GOAL     missing  no number with a unit, deadline or acceptance phrase
vague terms: stuff, better
Ask in one message (4 question(s)), offering defaults:
1. WHAT: What exactly should the first version do, and what is out of scope? For example: a web app, a mobile app, a desktop app, a CLI or an API; and the 3-5 tasks a user must be able to do.
2. WHY: Why is this needed now, and who will use it or benefit from it?
3. PROBLEM: What happens today without it? Describe one recent case where the current way fails, is slow or costs money.
4. GOAL: How will we know it worked? Give one measurable result or acceptance test (a number with a unit, a deadline, or "done when ..."). You said "better": compared with what, and what number is good enough?
```

### The message you actually send

The repository showed a Next.js admin app with a Postgres `inventory` table, so the agent
dropped the platform question and offered defaults:

```text
Before I build this, four quick questions (or reply "use defaults" and I'll start):
1. What should v1 do? Default: list, add and edit inventory items in the existing admin app,
   with a low-stock filter. Out of scope: suppliers and purchase orders.
2. Who uses it, and why now? Default: the two warehouse leads, to stop stock-outs.
3. What happens today? E.g. "we track stock in a shared spreadsheet and found out we ran out
   of X when a customer complained".
4. How will we know it worked? Default: zero spreadsheet updates after week 2, and every
   item below its reorder level shows in the low-stock filter within 5 minutes.
```

### A specific request passes, so you ask nothing

```text
$ python3 scripts/brief_check.py request --file assets/examples/request-complete.txt
PASS: request states WHAT, WHY, PROBLEM and GOAL
WHAT     ok       8 specific words, code reference ["admin/InvoiceList.tsx"]
WHY      ok       purpose clause ["so finance can"]
PROBLEM  ok       current-state marker ["Today"]
GOAL     ok       acceptance criterion ["Done when"]
```

### Checking a written brief

```text
$ python3 scripts/brief_check.py brief assets/examples/brief-gaps.md
FAIL: brief-gaps.md: 8 gap(s), 1 warn
...
[FAIL] generic-what: WHAT: names only a generic deliverable (1 specific words); say what it does and for whom
[FAIL] not-observable: PROBLEM: describe what happens today: who is affected, how often, how long it takes, what breaks
[FAIL] not-measurable: GOAL: add a number with a unit, a deadline, or an acceptance test ("done when ...")
[FAIL] vague: GOAL: vague terms: fast, easy; replace each with what it means here (a number, a named behaviour), or quote the user
[WARN] no-non-goals: NONGOALS: no Non-goals section; list what is deliberately out of scope for the first version
```

[assets/examples/brief-complete.md](assets/examples/brief-complete.md) is the fixed version
(PASS), and [assets/examples/brief-complete.yaml](assets/examples/brief-complete.yaml) shows the
YAML form.

### Turn the GOAL into an acceptance test before building (Python)

The goal "done when an export of 5,000 invoices downloads in under 10 seconds and opens in Excel
without reformatting" becomes a test that fails until the feature exists:

```python
import csv
import io
import time
import unittest

def export_invoices_csv(invoices):  # the feature under test; replace with the real import
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["number", "customer", "amount", "issued_on"])
    for inv in invoices:
        writer.writerow([inv["number"], inv["customer"], f"{inv['amount']:.2f}", inv["issued_on"]])
    return out.getvalue()

class ExportGoal(unittest.TestCase):
    def test_5000_invoices_under_10_seconds_with_iso_dates(self):
        invoices = [{"number": f"INV-{i:05d}", "customer": "Contoso", "amount": 12.5,
                     "issued_on": "2026-01-31"} for i in range(5000)]
        start = time.perf_counter()
        body = export_invoices_csv(invoices)
        self.assertLess(time.perf_counter() - start, 10.0)
        rows = list(csv.reader(io.StringIO(body)))
        self.assertEqual(len(rows), 5001)            # header + every invoice
        self.assertEqual(rows[1][3], "2026-01-31")   # ISO dates: no locale reformatting

if __name__ == "__main__":
    unittest.main()
```

## Patterns and anti-patterns

```text
✅ Do: read the README, issue and code, then ask only what they do not answer.
❌ Don't: ask "which framework?" in a repo whose package.json already answers it.

✅ Do: one message, at most 4 numbered questions, each with a default or options.
❌ Don't: ask one question per turn, or a 12-item questionnaire.

✅ Do: ask "what happens today without it?" when handed a solution ("add a dashboard").
❌ Don't: accept the solution as the requirement; you lose the test of whether it helps.

✅ Do: turn "faster" into "p95 under 300 ms on /search" and confirm it.
❌ Don't: ship "faster" and let the user decide afterwards whether it was fast enough.

✅ Do: on "just do it", list assumptions, build the smallest reversible version, flag each default.
❌ Don't: silently guess, or refuse to start until every question is answered.

✅ Do: write non-goals ("no editing from the dashboard") so scope cannot creep quietly.
❌ Don't: treat everything not forbidden as in scope.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `brief-check` (request) | `python3 scripts/brief_check.py request "TEXT"` or `--file F` `[--json]` | Which of WHAT, WHY, PROBLEM, GOAL the text states, by documented keyword and pattern rules; prints fixed questions for the gaps | That the stated answers are true, sensible or agreed; English keyword matching can be fooled both ways ("missing" in "show missing invoices" reads as a pain marker; a good sentence with no listed marker reads as missing) |
| `brief-check` (brief) | `python3 scripts/brief_check.py brief BRIEF.md\|.yaml [--allow-term W] [--json]` | Each section present, not a placeholder, long enough, free of listed vague terms; WHAT has specific words; PROBLEM is observable; GOAL has a number, deadline or acceptance test; non-goals exist (warning) | That the goal is the right goal, that the numbers are achievable, or that stakeholders agree; confirm with the user |

Exit codes: 0 pass, 1 clarification needed or gaps found, 2 invalid input (empty request, file
unreadable, or a file with none of the four sections). The gate decides *whether* to ask; your
judgement decides *what* to drop because the repository already answered it.

## Checklist

- [ ] I read the README, issue/ticket, agent instruction files and nearby code before asking.
- [ ] `brief_check.py request` passed, or I asked once (at most 4 questions, each with a default).
- [ ] The brief has What, Why, Problem, Goal and Non-goals; `brief_check.py brief` passes.
- [ ] The GOAL has a number with a unit, a deadline or a "done when" acceptance test.
- [ ] Every default I chose without an answer is listed under Assumptions.
- [ ] The user confirmed the brief (or I said I would proceed and they did not object).
- [ ] The GOAL exists as an executable test before or with the implementation.

## Sharp edges

- **Over-asking** — symptom: the user answers "just build it" or stops replying. Cause: questions
  the repo answers, or more than four. Fix: look first, cut to the gaps, offer defaults.
- **Asking in drips** — symptom: five turns of single questions. Cause: asking as you discover.
  Fix: collect every gap first, then one message.
- **Solution accepted as the problem** — symptom: a polished dashboard nobody opens. Cause: no
  baseline story of today's pain. Fix: ask "what happens today?" and keep the story in the brief.
- **Unmeasurable goal** — symptom: endless "can you make it a bit better?" rounds. Cause: "better"
  never became a number. Fix: propose one ("p95 under 300 ms") and get a yes.
- **Gate treated as an oracle** — symptom: asking why someone wants a typo fixed. Cause: running
  the request gate on small specific work. Fix: triage first (step 1); the gate is for vague work.
- **Assumptions hidden in code** — symptom: the user discovers a default after release. Cause:
  "just do it" handled by silent guessing. Fix: Assumptions list in the brief and in the PR.

## Related skills

- `reuse-and-compatibility` — before building, search for what already exists.
- `documentation` — turning the brief into lasting docs.
- `architecture-governance` — when the brief grows into a design decision that needs review.
- `testing-strategies` — making the GOAL an executable acceptance test.
- `project-management` — backlog, estimation and team process around the brief.
- `software-lifecycle` — where discovery and definition sit, and what exits each stage.
- `api-design` — when the WHAT is a new API contract.

## Reference files

| File | Read it when |
|---|---|
| [references/asking-patterns.md](references/asking-patterns.md) | You need defaults and questions by request type, good and bad requests, or the "just do it" assumptions format |
| [assets/templates/brief-template.md](assets/templates/brief-template.md) | You write the brief |
| [assets/examples/brief-complete.md](assets/examples/brief-complete.md) | You want a filled, passing example |

## Sources

- [Shape Up, Chapter 6: Write the Pitch (Basecamp)](https://basecamp.com/shapeup/1.5-chapter-06) — always present a problem and a solution together; without a specific problem there is no test of fitness; the best problem definition is a single specific story of why the status quo doesn't work; appetite as part of the problem definition.
- [Design Docs at Google (Malte Ubl)](https://www.industrialempathy.com/posts/design-docs-at-google/) — context and scope as objective background; goals and non-goals, where non-goals are things that could reasonably be goals but are explicitly chosen not to be; little value in a doc when the problem is not ambiguous.
- [Lean Enterprise Institute, Five Whys](https://www.lean.org/lexicon/five-whys) — asking why repeatedly to get past symptoms to the root cause; the number five is not essential.
