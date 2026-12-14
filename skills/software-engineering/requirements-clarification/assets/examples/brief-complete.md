# Brief: support queue dashboard

<!-- Filled example for scripts/brief_check.py brief. Every section answers one question. -->

## What (deliverable and scope)

A read-only page at /support/queue in the existing admin app that shows, per support queue:
open tickets, tickets older than 24 hours, median first-response time for the last 7 days, and
the five oldest open tickets with links. Data comes from the existing tickets table through the
current reporting API; refresh every 5 minutes.

## Why (motivation and who benefits)

Support leads need to rebalance agents between queues during the day. They are paged when a
customer escalates, which is too late; a shared view lets them move people before tickets breach
the 24-hour response promise in our support policy.

## Problem (observable today)

Today the two support leads export the tickets table to a spreadsheet three times a day and build
pivot tables by hand, about 40 minutes each time. Last month 61 tickets breached the 24-hour
promise; in the review, 44 of them sat in a queue whose agents had been moved elsewhere.

## Goal (measurable)

- Leads stop the manual export: zero spreadsheet exports in the two weeks after launch.
- Breaches of the 24-hour promise fall below 20 per month by the end of the next quarter.
- Done when the page loads in under 2 seconds at p95 with the current 12 queues.

## Non-goals

- No editing or reassigning tickets from this page (that stays in the ticketing tool).
- No per-agent performance metrics.

## Acceptance criteria

- Given a ticket opened 25 hours ago and still open, when a lead opens /support/queue, then it is
  counted under "older than 24 hours" for its queue.
