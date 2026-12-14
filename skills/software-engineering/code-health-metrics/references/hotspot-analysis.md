# Hotspot analysis in practice

How to produce the input for `scripts/hotspots.py`, pick a window and a threshold, and read the
result without fooling yourself.

## Producing the log

The tool reads text; it never runs git. Run this at the repository root, on a full clone:

```bash
git log --since=12.months --no-merges -M --numstat \
    --format='commit %H %ad' --date=short > git-log.txt
```

| Part | Why |
|---|---|
| `--since=12.months` | Change frequency is about recent work. A year smooths out a single busy sprint; use 3-6 months for a fast-moving codebase, and keep the window fixed when you compare runs. |
| `--no-merges` | A merge commit repeats the changes of its branch; counting it inflates the change count of everything merged. |
| `-M` | Detect renames. A renamed file is credited with its history under the old name, so a move does not reset it to one commit. |
| `--numstat` | One machine-readable row per file: `added<TAB>deleted<TAB>path`; binary files show `-` for both counts. |
| `--format='commit %H %ad' --date=short` | One header line per commit that the tool can recognise; `%H` is the full hash and `%ad` the author date. Any other format (the default has `Author:` and message lines) is rejected as invalid input. |

Variants:

- One service in a monorepo: add a pathspec at the end, `-- services/billing/`, and point
  `--root` at the repository root (paths in the log are relative to it).
- Without rename detection (`--no-renames`), a rename is a delete plus an add: the old path is
  reported as "not in the tree" and the new path starts from zero. `assets/examples/git-log-no-renames.txt`
  shows that effect next to `assets/examples/git-log.txt`.
- Do not add `--reverse`: the tool follows rename chains by reading newest to oldest, which is
  git's default order.
- Paths with non-ASCII characters are printed C-quoted (`"caf\303\251.py"`) because of
  `core.quotePath`; the tool unquotes them. It does not read `-z` output.
- In CI, a shallow clone has no history: fetch the full history first (for example
  `fetch-depth: 0` in GitHub Actions' checkout step), or the log holds one commit.

Rename rows look like this in the log (observed with git 2.43):

```text
0	0	util/{strings.go => slug.go}
0	0	src/b.py => lib/c.py
```

## What the score means

`score = commits x complexity`, where `commits` counts distinct commits in the window that touched
the file and `complexity` is the indentation sum of the file as it is now (blank lines and comment
lines dropped, tabs expanded, divided by the file's own indent unit). A file needs both to rank
high: complex code nobody touches costs little, and simple code that changes often is cheap to
change.

Indentation is a proxy. It needs no parser, so it works across languages, and deep nesting tracks
branches and loops. It also has blind spots:

- a long flat file (generated tables, a large switch on one level) scores low on depth but high on
  total;
- a reformat (2 to 4 spaces) changes the unit, not the levels, because the unit is detected per
  file; mixing tabs and spaces in one file distorts it;
- continuation lines (a wrapped condition) add levels;
- it does not see cyclomatic complexity inside one line (`a if b else c`, `&&` chains).

Use it to choose where to look, then read the code. For a per-function view of the top files, run
your language's complexity tool on those files only.

## Choosing a threshold

There is no universal number: the score grows with team size and window length. A workable
approach:

1. Run without `--max-score` and look at the distribution. Hotspots are usually a handful of files
   far above the rest (in the example, 880 against 64 for the next file).
2. Set `--max-score` just above today's worst file so the gate passes, and commit that number.
3. Lower it after each refactor of a top file (a ratchet). A new file can then only enter the top
   by staying simple or changing rarely.
4. Exclude generated and vendored code with `--exclude 'gen/*' --exclude 'vendor/*'`, and decide
   explicitly whether tests count (they change with the code they test, so they often rank).

Keep the window fixed between runs; doubling the window roughly doubles every score.

## Reading the top of the list

| Pattern | Usually means | Next step |
|---|---|---|
| One file far above the rest, deep nesting | Accumulated special cases in one function | Extract the nested branches into named functions; add characterisation tests first |
| High commits, low complexity | Configuration, constants, a registry | Usually fine; check whether each change also edits other files (change coupling) |
| High complexity, few commits | Stable legacy code | Leave it unless a planned change goes through it |
| Score rose between two runs with the same window | Complexity grew while the file kept changing | Look at the commits in the window for the file (`git log -- path`) |
| Test files at the top | Tests mirror a hotspot, or are brittle | Look at the production file they test first |

## Example: a refactor lowers the score

Running the tool on `assets/examples/billing-service` with `assets/examples/git-log.txt` gives
`billing/invoice.py` a score of 880 (11 commits x complexity 80, max depth 6). Extracting the
discount and shipping rules into two functions (same behaviour, same history) and running the same
command again gave:

```text
PASS: no file over --max-score 500; 5 files scored from 17 commits; top hotspot billing/invoice.py score 275 (11 commits x complexity 25)
```

The commit count does not change, because history is history; only the complexity term moves.
