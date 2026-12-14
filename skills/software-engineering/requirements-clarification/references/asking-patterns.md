# Asking patterns: defaults, examples and the "just do it" format

Use this file when the gate (`scripts/brief_check.py request`) fails and you need to turn its
templated questions into one short message with good defaults. Defaults below are starting
points; replace any that the repository already decides (stack, hosting, auth, data store).

## Defaults and questions by request type

| Request sounds like | WHAT default to offer | GOAL default to offer | Ask about first |
|---|---|---|---|
| "Build me an app" | A web app on the repo's existing stack with the 3 core tasks the user names; no auth beyond what exists | The 3 core tasks work end to end and are covered by tests; first user can use it by a named date | Who uses it, and the 3 tasks |
| "Make a dashboard" | One read-only page, 3-5 metrics, existing data source, refresh every 5-15 minutes | Replaces a named manual report; loads in under 2 s at p95 | Which decision the dashboard supports, which metrics |
| "Create an API for X" | The operations the named consumer needs now, on the existing API style and auth | Consumer's integration test passes; p95 latency target per operation | Who the consumer is, which operations |
| "Write a script / automate X" | A rerunnable CLI or scheduled job with dry-run, logging and a non-zero exit on failure | Manual step removed; runtime under N minutes for today's volume | Input, output, how often it runs |
| "Make it faster" | Fix the slowest measured path first | p95 (or p99) of a named operation under a number, measured the same way before and after | Which operation, measured where, current number |
| "Make it better / modern / cleaner" | One named change the user picks from 2-3 options you propose | The named defect is gone (e.g. task completes in 3 clicks instead of 7) | What is wrong today, in one example |
| "Add AI / a chatbot" | One task, one channel, answers grounded in a named source | A set of 20 sample questions answered correctly at an agreed rate | Which task, which source of truth |
| "Integrate with X" | One direction, one object type, using X's official API | A named record syncs within N minutes; failures are visible | Which data flows which way, how often |

## Good and bad requests

| Request | Gate | Why |
|---|---|---|
| "Build me an app" | FAIL (4 of 4) | A deliverable type with no behaviour, reason, pain or measure |
| "Make a dashboard for the support team so they can see how the queue is doing." | FAIL (WHAT, PROBLEM, GOAL) | Has a purpose ("so they can"), but no metrics, no current pain, no measure |
| "Can you make our checkout better and faster?" | FAIL, GOAL question quotes "better" and "faster" | Qualities without baselines |
| "Add a CSV export button to the invoices table in admin/InvoiceList.tsx so finance can reconcile payouts. Today they copy rows by hand, about 3 hours each month-end. Done when 5,000 invoices export in under 10 seconds." | PASS | Specific scope, beneficiary and reason, observable pain, acceptance test |

Run any of them: `python3 scripts/brief_check.py request "<text>"`.

## A good clarifying message

- Starts with what you already know from the repository ("I see a Next.js admin app with an
  `inventory` table, so I'll build it there").
- Numbers at most four questions, each with a default in the same line.
- Ends with "reply 'use defaults' and I'll start", so one word unblocks you.
- Asks for one concrete story for PROBLEM ("the last time this went wrong, what happened?").

A bad one asks open questions the repo answers ("Which language?"), asks more than four, asks
one per turn, or asks for preferences that do not change the build (colour schemes for an
internal CLI).

## Getting from a solution to the problem

When the request is a solution ("add a Redis cache", "build a dashboard"), ask "what happens
today that this fixes?" and, if the answer is still a symptom, ask why once more. Example:

1. "Add a Redis cache." Why? "The product page is slow."
2. Why is it slow? "It takes 4 seconds at p95 since the reviews widget was added."

The PROBLEM is now observable (4 s p95 since a known change), the GOAL can be measured (p95 under
a target), and the right fix may not be a cache at all (the widget's N+1 query). Stop asking as
soon as the answer is something you can observe and measure; the number of whys is not fixed.

## "Just do it": the assumptions format

When the user declines to answer or is unavailable, proceed and make every guess visible. Put
this list in the brief and repeat it in the pull request description:

```markdown
## Assumptions

- A1 Scope: v1 lists, adds and edits items; no delete (reversible: add later).
- A2 Users: internal staff only, existing SSO; no public sign-up.
- A3 Stack: the repo's existing Next.js app and Postgres; no new service or paid dependency.
- A4 Goal: done when the 3 tasks pass end-to-end tests; performance not targeted yet.
- A5 Data: no migration of the old spreadsheet; import can follow as a separate task.
```

Rules for choosing these defaults:

- Smallest version that delivers the core task; everything else becomes a non-goal.
- Existing stack, libraries and conventions (see `reuse-and-compatibility`); no new
  infrastructure, vendor or paid service without a yes.
- Reversible: behind a feature flag or on a new route; additive schema changes only; no
  deletion of data or public API changes.
- Each assumption is one line, numbered, so the user can answer "A2: no, customers too".

Irreversible or risky work (deleting data, changing a public API, billing, security settings)
is never covered by "just do it": confirm that step explicitly.
