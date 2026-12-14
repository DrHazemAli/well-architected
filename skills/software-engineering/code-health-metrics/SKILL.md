---
name: code-health-metrics
description: >-
  Measures and tracks code health with metrics that point to where work pays off: change hotspots
  (change frequency from git history multiplied by an indentation-based complexity proxy), nesting
  depth, churn, and ratcheted thresholds in CI, with a deterministic checker that reads a saved
  git log and the working tree and fails files whose hotspot score exceeds a limit. Use when the
  user asks where to refactor first, which files are riskiest to change, how to measure technical
  debt or code complexity over time, wants a complexity or hotspot gate in CI, or asks how to read
  churn and complexity from git history.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "code health, hotspots, churn, complexity, technical debt, refactoring, git log, metrics, ci gate"
---

# Code health metrics

Most of a codebase is fine most of the time. Refactoring effort pays off where code is both hard
to work with and worked on often, and that overlap is usually a few files. Version control already
records where the team spends its time; a cheap complexity proxy says where that time is
expensive. This skill turns the two into a ranked list, a gate that stops the worst files from
getting worse, and a habit of re-measuring after each refactor instead of arguing from taste.

## When to use

- Deciding which files or modules to refactor first, or justifying a refactor with data.
- Adding a complexity or hotspot gate to CI that a team can live with.
- Explaining why changes in one area are slow or bug-prone.
- Tracking whether technical debt in a service is growing or shrinking between quarters.
- Turning `git log` history into per-file change frequency and churn.

## When not to use

- Style rules, naming, SOLID and review practice for individual changes: use `code-quality`.
- Test design, coverage targets and flaky tests: use `testing-strategies` or `test-architecture`.
- Runtime speed and memory: use `performance-engineering` or `memory-profiling`.
- Module boundaries and dependency direction: use `modular-architecture`.

## Core principles

1. **Hotspots, not totals.** A repository-wide average hides the few files that matter; rank
   files by change frequency x complexity and look at the top.
2. **History is the usage data.** Commits that touched a file in a fixed window measure where the
   team works; a complex file nobody changes costs little.
3. **A proxy picks where to look; reading the code decides.** Indentation depth tracks nesting of
   branches and loops in any language, but it does not parse code. Confirm with a person and a
   per-function tool before planning work.
4. **Fix the window and the method.** Scores scale with the window and the team; compare runs only
   with the same `git log` command and the same exclusions.
5. **Ratchet, do not cliff.** Set the gate just above today's worst file and lower it after each
   refactor; a threshold that fails on day one gets disabled.
6. **Measure the code, not the people.** Hotspot scores describe files. Using them to rank
   developers makes people game them and stops them being useful.

## Workflow

1. **Save the history** at the repository root on a full clone (CI: fetch full depth):
   ```bash
   git log --since=12.months --no-merges -M --numstat \
       --format='commit %H %ad' --date=short > git-log.txt
   ```
   `--no-merges` avoids counting a branch twice, `-M` keeps history across renames, and the format
   gives one `commit <hash> <date>` header per commit. `scripts/hotspots.py` never runs git itself.
2. **Rank:** `python3 scripts/hotspots.py --log git-log.txt --root . --top 15`, adding
   `--exclude` for generated or vendored code.
3. **Read the top three files.** Note the deepest functions and the kind of changes in the window
   (`git log --oneline -- <path>`). Decide whether the file is a real problem or a stable registry.
4. **Plan one refactor** on the top real hotspot: characterisation tests first, then extract the
   nested branches into named functions.
5. **Gate it:** add `--max-score N` with N just above today's worst score; the run exits 1 when a
   file goes above it. Lower N after each refactor and commit the new value.
6. **Re-run after the refactor** with the same log command to confirm the complexity term fell.
7. **Repeat each quarter** with the same window and record the top scores beside the release.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| You need a first map of a codebase | `hotspots.py` without a gate, 12-month window | Ranks where to read first at no setup cost |
| The team wants a CI gate | `--max-score` set just above the current worst file, ratcheted down | Passes on day one and only blocks things getting worse |
| A monorepo with many services | A pathspec per service (`-- services/billing/`) and one run each | Scores across unrelated services do not compare |
| Generated, vendored or fixture files rank high | `--exclude 'gen/*'` and similar | They are not maintained by hand |
| You need per-function detail | A language-specific complexity tool on the top files only | The indentation proxy is per file and does not parse code |
| Files were moved or renamed recently | Keep `-M` in the log command | Without it, moved files restart at one commit |
| The top file changes often but is flat (config, constants) | Leave it; check what else changes with it | Low complexity makes frequent changes cheap |

## Examples

**Rank the example repository.** `assets/examples/git-log.txt` is the real output of the command
in step 1 on a 17-commit sample project, copied to `assets/examples/billing-service`:

```bash
python3 scripts/hotspots.py --log assets/examples/git-log.txt --root assets/examples/billing-service
```

```text
RESULT: 5 files scored from 17 commits; top hotspot billing/invoice.py score 880 (11 commits x complexity 80)

rank    score  commits   churn   cmplx  depth  lines  path
   1      880       11      36      80      6     24  billing/invoice.py
   2       64        2      17      32      5     15  web/checkout.ts
   3        4        4      13       1      1      4  billing/tax.py
   4        2        2       8       1      1      5  util/slug.go
   5        0        2       2       0      0      1  docs/readme.md

note: 1 binary numstat rows ignored
```

`web/checkout.ts` is nested about as deeply (depth 5) but changed twice; `billing/tax.py` changed
four times but is flat. Only `billing/invoice.py` is both. `util/slug.go` was renamed from
`util/strings.go`; with `-M` its earlier commit is credited to the new name.

**Gate it in CI.** With the limit below the top score, the run fails and names the file:

```bash
python3 scripts/hotspots.py --log assets/examples/git-log.txt --root assets/examples/billing-service --max-score 500
```

```text
FAIL: 1 of 5 files over --max-score 500; top hotspot billing/invoice.py score 880 (11 commits x complexity 80)
...
[FAIL] hotspot: billing/invoice.py: score 880 > 500 (11 commits x complexity 80, max depth 6)
```

Exit code 1. With `--max-score 1000` the same run prints `PASS:` and exits 0.

**Feed a dashboard from JSON.**

```bash
python3 scripts/hotspots.py --log assets/examples/git-log.txt --root assets/examples/billing-service \
    --top 3 --json | jq -r '.top[] | [.rank, .score, .commits, .max_depth, .path] | @tsv'
```

```text
1	880	11	6	billing/invoice.py
2	64	2	5	web/checkout.ts
3	4	4	1	billing/tax.py
```

**Refactor and re-measure.** The nested discount and shipping rules in `billing/invoice.py` move
into two small functions; the loop now only dispatches:

```python
def discounted(line):
    if not line.discount:
        return line.price
    if line.discount.kind == "percent":
        return line.price * (1 - line.discount.value / 100)
    return max(line.price - line.discount.value, 0)


# shipping(line, invoice, rules, region) is extracted the same way.


def total(invoice, rules, region):
    amount = 0
    for line in invoice.lines:
        if line.kind == "product":
            amount += discounted(line)
        elif line.kind == "shipping":
            amount += shipping(line, invoice, rules, region)
    return amount
```

Re-running the same command on the refactored tree printed
`PASS: no file over --max-score 500; ... top hotspot billing/invoice.py score 275 (11 commits x complexity 25)`:
the commit count stays, the complexity term drops from 80 to 25 and the maximum depth from 6 to 3.

## Patterns and anti-patterns

```text
✅ Do: rank files by change frequency x complexity over a fixed window and read the top first.
❌ Don't: refactor the most complex file in the repository when nobody has touched it in two years.

✅ Do: set the CI limit just above today's worst score and lower it after each refactor.
❌ Don't: introduce a limit that fails 40 files on day one; it will be disabled within a week.

✅ Do: keep -M and --no-merges in the log command and keep the window fixed between runs.
❌ Don't: compare a 6-month score with a 12-month score; the second is roughly double by design.

✅ Do: exclude generated, vendored and fixture files explicitly.
❌ Don't: let a regenerated client or lock file sit at the top of the list.

✅ Do: report hotspots per file and discuss them as code.
❌ Don't: rank developers by churn or by the scores of files they touched.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `hotspots` | `python3 scripts/hotspots.py --log git-log.txt [--root .] [--top N] [--max-score N] [--exclude GLOB] [--json]` | Which files in the window combine frequent change with deep indentation; with `--max-score`, that no file exceeds the agreed score | That a high-ranked file is badly designed; per-function complexity; defects; anything about files outside the log or the window |
| Log format | `head -3 git-log.txt` shows `commit <hash> <date>`, a blank line, then `added<TAB>deleted<TAB>path` | The log was saved with the documented format (the tool rejects anything else with exit 2) | That the clone was not shallow: check `git rev-parse --is-shallow-repository` prints `false` |
| Refactor effect | Re-run with the same log and `--root` after the change | The complexity term of the file fell | That behaviour is unchanged: run the tests |

Exit codes: 0 pass, or `RESULT:` when no `--max-score` is given; 1 a file is over `--max-score`;
2 invalid input (missing log or root, a log not in the documented format, bad flags). With
`--json`, invalid input prints `{"schema_version": 1, "tool": "hotspots", "ok": false, "error": ...}`.

## Checklist

- [ ] The log comes from a full clone with `--no-merges -M --numstat --format='commit %H %ad'`.
- [ ] The window is fixed and written down next to the threshold.
- [ ] Generated, vendored and fixture paths are excluded; the decision on tests is explicit.
- [ ] The top files were read by a person before work was planned.
- [ ] The CI limit passes today and has an owner who lowers it after refactors.
- [ ] Each refactor of a hotspot started with characterisation tests and was re-measured.
- [ ] Scores are reported per file, never per developer.

## Sharp edges

- **Shallow clones.** CI checkouts often fetch one commit; the log then holds one commit and every
  file scores `1 x complexity`. Fetch the full history before saving the log.
- **Renames without `-M`.** A moved file restarts at one commit and the old path is reported as
  "not in the tree". The rename chain is followed only in git's default newest-first order; do
  not save the log with `--reverse`.
- **Formatter changes.** The indent unit is detected per file (smallest indent, 2 to 8 columns),
  so 2-to-4-space reformatting does not move the score, but mixing tabs and spaces in one file
  does. A big reformat commit also adds one change to every file it touched.
- **Flat but long files** (tables, generated code, a large switch) score on total, not depth;
  check the `depth` column before calling them complex.
- **Comment detection is by line prefix** (`#`, `//`, `/*`, `*`, `<!--`, `--`, `;`). A code line
  that starts with one of these (a C preprocessor `#if`, a Markdown list) is skipped as a comment.
- **Bulk commits.** A mass import rename or licence-header change adds one commit to every file
  it touched. One such commit matters little in a 12-month window; several can flatten the
  ranking, so look at the top files' `git log --oneline` before trusting a close call.
- **Monorepos.** Run per service with a pathspec; mixing services lets the busiest team's code
  crowd out everyone else's top files.

## Related skills

- `code-quality` — review practice, naming and design principles for the code you refactor.
- `testing-strategies` — characterisation and regression tests before refactoring a hotspot.
- `modular-architecture` — when the hotspot is a boundary problem, not a function problem.
- `devops-cicd` — wiring the gate into the pipeline with full-history checkouts.
- `performance-engineering` — when the slow part is runtime, not change.

## Reference files

| File | Read it when |
|---|---|
| [references/hotspot-analysis.md](references/hotspot-analysis.md) | You tune the log command, pick a threshold, or need to read a pattern in the ranking |
| [assets/examples/git-log.txt](assets/examples/git-log.txt) | You want to see the exact log format the tool expects |
| [assets/examples/git-log-no-renames.txt](assets/examples/git-log-no-renames.txt) | You want to see what a log without rename detection loses |

## Sources

- [CodeScene, Complexity trends](https://codescene.io/docs/guides/technical/complexity-trends.html) — indentation-based complexity: tabs translated to spaces, comments and blank lines stripped, language-neutral, correlates with branches and loops.
- [CodeScene, Hotspots](https://codescene.io/docs/guides/technical/hotspots.html) — hotspots are where development time concentrates; poor code health in frequently changed code is prioritised over stable code.
- [git-diff-tree documentation](https://git-scm.com/docs/git-diff-tree) — `--numstat` prints added and deleted counts with the full path, and `-` `-` for binary files; unusual paths are quoted per `core.quotePath`.
- [git-log(1) manual page](https://linux.die.net/man/1/git-log) — `--since`, `--no-merges` (skip commits with more than one parent), `-M` (detect renames), `--reverse` and `--date=short`.
