---
name: your-skill-name
description: >-
  One or two sentences on what this skill helps Claude do, written in the third
  person. Then say when to use it, with the words a user would actually type.
  Use when the user asks to <task>, mentions <tool/term>, or is working on <situation>.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Your Name"
  tags: "keyword-one, keyword-two, keyword-three"
---

# Your Skill Title

One short paragraph: what problem this skill solves and what "good" looks like.

## When to use

- Situations where this skill applies.

## When not to use

- Neighbouring situations, and the skill to use instead (by name, e.g. `api-design`).

## Core principles

1. **Principle** — one or two sentences on why it matters.

## Workflow

1. Step one: what to inspect or ask first.
2. Step two: what to decide, with the decision rule.
3. Step three: what to produce.

## Decision guide

| If… | Prefer… | Because… |
|-----|---------|----------|
|     |         |          |

## Examples

Short, runnable examples of the right result, in the languages readers use most. Run every
example before you commit it. Put larger inputs in `assets/examples/`.

## Patterns and anti-patterns

```text
✅ Do: short, runnable example
❌ Don't: the tempting mistake, and why it fails
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `your-check` | `python3 scripts/your_check.py INPUT [--json]` | What the tool settles exactly | What still needs judgement or a test |

Ship a deterministic tool whenever part of the result can be computed or checked: start from
`templates/tool/`, put it in `scripts/`, and list it with example cases in `checks.json` next to
this file (see `tools/repo/run_checks.py`). When nothing can be checked mechanically, say so here
and name the review step that replaces the tool.

## Checklist

- [ ] Verifiable item one
- [ ] Verifiable item two

## Sharp edges

- **Pitfall** — symptom, cause, fix.

## Related skills

- `other-skill` — when to hand off to it.

## Reference files

| File | Read it when |
|------|--------------|
| [references/topic.md](references/topic.md) | You need the deep detail on topic |

## Sources

- [Title of the page you read](https://example.com) — what it backs up.
