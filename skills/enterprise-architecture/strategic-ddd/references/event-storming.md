# EventStorming

EventStorming is a flexible workshop format for collaborative exploration of complex business
domains, bringing together people from different backgrounds across silo boundaries. Alberto
Brandolini wrote the book on it. It is the fastest way to build shared understanding of a domain
and to find candidate bounded contexts.

## Levels

| Level | Purpose | Participants | Output |
|-------|---------|--------------|--------|
| Big Picture | Understand a whole line of business or a new business model; build shared vision | 10–30+ people across business and IT on one long paper roll | Timeline, hotspots, pivotal events, emerging boundaries |
| Process Modelling | Model one process in detail; find bottlenecks and parts to decouple | Process owners, domain experts, developers | Command/event/policy flow with read models and actors |
| Software Design | Design the event-driven software inside one bounded context | The owning team plus domain experts | Commands, events, policies, constraints (aggregates), read models |

## Notation (DDD Crew cheat sheet)

| Element | Meaning | Sticky |
|---------|---------|--------|
| Domain event | Something relevant to domain experts happened; past tense ("Parcel Dispatched") | Orange |
| Command / action | A decision or intent, by an actor or an automated process | Blue |
| Policy | Reaction: "whenever X happens, we do Y" (manual or automated) | Lilac, large |
| Actor | Person, team or department | Yellow, small |
| System | Any IT system involved, from spreadsheet to SaaS | Pink, wide |
| Read model | Information an actor needs to decide | Green |
| Hotspot | Conflict, question or problem to explore later | Neon pink |
| Constraint | Business rule applied when a command is handled (formerly "aggregate") | Pale yellow, large |
| Pivotal event | One of the few most significant events in the flow | An orange event, visibly highlighted |
| Opportunity | Positive counterpart to a hotspot | Green |

Colours vary between facilitators; publish your legend on the wall.

## Running a Big Picture session

Preparation:

- A long, clear wall with a paper roll, or an online whiteboard with an endless canvas.
- Plenty of stickies in the legend colours and thick markers. No chairs near the wall helps.
- The right people: domain experts who do the work, plus developers, product and operations.
- A clear scope statement ("from customer enquiry to final invoice").

Flow (typically half a day to a day):

1. **Chaotic exploration** (30–45 min): everyone writes domain events in past tense and places
   them roughly on the timeline. No discussion yet.
2. **Enforce the timeline**: order events, remove duplicates, discuss differences in wording;
   capture conflicting terms in a glossary.
3. **Pivotal events and swimlanes**: mark the few most important events; group by phase or by
   who is involved.
4. **People and systems**: add actors and external systems where they matter.
5. **Hotspots**: mark every question, disagreement and pain point. Do not resolve them now.
6. **Problems and opportunities**: let participants vote on the most important hotspots.
7. **Boundaries**: draw candidate boundaries along pivotal events, language changes and actor
   changes. These are candidates for bounded contexts.

Capture photos or export the board; write a one-page summary of hotspots, pivotal events and
candidate contexts within a day.

## Process and design level grammar

Read left to right:

```text
Actor --(uses)--> Read model --(to decide)--> Command --> [System / Constraint] --> Domain event
                                                                                      |
                                                     Policy: "whenever event, then command"
```

Each command is handled under a set of constraints (the consistency boundary); in tactical
design those become aggregates (`architecture-patterns`).

## Facilitation tips

- Start with events, not commands or systems; past tense keeps people describing the business.
- Keep developers from turning the wall into a database schema; no "RowUpdated" events.
- Make hotspots cheap and visible; they are the most valuable output.
- Timebox each phase and keep moving; incompleteness is fine.
- Online: pre-build the legend and timeline lanes; use breakout rooms for parallel areas, then
  merge.
- Close with agreed next steps: which hotspots to investigate, which boundaries to test.

## From the wall to the context map

1. List candidate contexts from the boundaries drawn.
2. For each, note the events it publishes and the commands it handles.
3. Events that cross boundaries become integration contracts (published language).
4. Policies that react to another context's events reveal upstream/downstream relationships.
5. Fill a [bounded context card](../assets/bounded-context-card.md) for each candidate.
