---
title: Conventions
kind: contributing-guide
compiled: 2026-12-14
---

# Conventions

The rules that keep these notes navigable and checkable. `verify.py` enforces the ones a machine can check.

## Folder and file naming

- Folders: `NN-kebab-case`, two-digit order prefix, no spaces, no capitals. The prefix is the reading order and does not change when a folder is edited.
- Files: `NN-kebab-case.md`, numbered inside the folder. `00-index.md` is the entry point.
- Assets: one `assets/` folder per topic folder. Diagrams are SVG so they stay diffable and readable in a pull request.
- No file is named `README.md` inside a topic folder. `00-index.md` is the single convention, so the tree sorts predictably.

## Front matter

Every Markdown file starts with a YAML block:

```yaml
---
title: The dependency rule and the layers
folder: 03-clean-architecture
order: 1
sources_verified: 2026-12-14
---
```

| Key | Required | Meaning |
|---|---|---|
| `title` | yes | Matches the H1 |
| `folder` | yes on topic files | The folder slug |
| `order` | yes on topic files | Position inside the folder |
| `audience` | index files | Who the folder is written for |
| `sources_verified` | yes | Date the URLs in that file were last checked |

When you change a file's sources, update `sources_verified` in that file. A stale date is worse than no date.

## Section order

1. **H1** matching the title.
2. A short opening paragraph that states the claim of the file in one or two sentences. No label, no bold lead-in.
3. A principle blockquote, when the chapter applies one of Hazem's principles:
   `> **The principle I use here.** <the rule>. See [<principle>](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/...).`
4. Body, with H2 sections that answer a question rather than name a topic ("Where teams get it wrong", not "Discussion").
5. **Sources**: one bullet per source, each with a link where one exists and a "Supports:" clause naming the claim it backs.
6. **Related**: relative links to three to five other files in the notes.
7. **Related skills**: three or four skills from `skills/`, linked as `../../skills/<path>/SKILL.md`, using the skill path from `skills/index.json` (the Azure and Foundry paths include the `cloud/microsoft` segment).

## Citation rules

- A source bullet names the source, the publisher and what it supports. Example:
  `- [CQRS](https://martinfowler.com/bliki/CQRS.html), Martin Fowler. Supports: definition and separation of models.`
- Books are cited by title, author, publisher and edition, in italics, with no link if the publisher blocks automated verification.
- Standards are cited by number and edition (for example `ISO/IEC/IEEE 42010:2022`). Do not invent a URL for a paywalled standard.
- Short quotations are allowed where exact wording matters and are attributed. Longer passages are paraphrased.
- No claim rests on "common knowledge". If it is not in a named source, it is either marked as an example or removed.
- Numbers in examples are illustrative. Label them so nobody mistakes them for measurements.

## Link rules

- All internal links are relative and point to a file, never to a directory (`00-index.md` is the directory entry point). This makes them work on GitHub, in an editor preview and in a static generator.
- Every internal link is checked by `verify.py`. A broken link fails the check.
- External links are re-checked with `python3 verify.py --online`. A 403 is recorded as "blocked by the site", not as a broken source, and the citation stays because the page exists.

## Writing rules

- Plain words. No vendor marketing language, no superlatives, no claim that a technology revolutionises anything.
- One claim per paragraph where possible. If a paragraph needs two sources, it probably needs two paragraphs.
- State the cost of every recommendation. A recommendation without a cost is a slogan.
- Prefer a table for anything with three or more comparable options.
- Microsoft first. Use Azure, Microsoft Learn and the Azure Architecture Center for the working example; name AWS or Google Cloud only when the comparison changes the answer.
- Write in the first person for judgement and the second person for instructions. Do not write about the notes themselves.
- Where a chapter applies a principle, name it in the opening blockquote and link it. Where the argument comes from published research, link the article in the same place.
- Avoid the usual generated-text habits: em dashes, "delve", "leverage", "robust", "seamless", "holistic", rule-of-three padding, a bold label in front of every section, and a closing paragraph that only repeats the introduction.

## Adding a folder

1. Pick the next order number and a slug that names the decision, not the technology.
2. Create `NN-slug/` with `00-index.md`, at least four topic files, and `assets/`.
3. Add the folder to the table in `README.md`, and to the dependency map and topic index in `MAP.md`.
4. Add the diagram reference to the index file.
5. Run `python3 verify.py --online`, fix anything it reports, and update `sources_verified` in the files you changed.
