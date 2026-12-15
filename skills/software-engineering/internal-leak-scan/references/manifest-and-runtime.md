# Manifest, runtime capture and the optional hook

## Manifest reference

The manifest is the project contract for what counts as internal. It lives at
`.well-architected/internal-leaks.yaml` by default. Every key is optional except `version`, and at
least one rule list (`paths`, `keys`, `values` or `patterns`) must be non-empty.

| Key | Meaning |
|---|---|
| `version` | Must be `1` |
| `paths` | Globs for internal paths and folders, relative to the project or any suffix of a scanned path |
| `keys` | Exact object keys, JSON keys and log fields |
| `values` | Exact literal values; shorter than `min_value_length` is invalid |
| `patterns` | Named regex rules: `{rule, regex, description?}` |
| `allow` | Reviewed exceptions: `{path, reason}`; a missing reason is invalid |
| `min_value_length` | Minimum length for `values` entries; default `4` |

A `paths` glob matches the full displayed path or any suffix starting at a directory boundary, so
`src/internal/**` catches `dist/src/internal/pricing.ts`. The scanner also derives a literal path
prefix (for example `src/internal`) and reports any line that mentions it.

Pattern rule ids must be unique kebab-case and cannot replace the built-in rules
(`internal-file`, `internal-path`, `internal-key`, `internal-value`,
`suppression-without-reason`).

## Finding rules

| Rule | Meaning | Locator |
|---|---|---|
| `internal-file` | The scanned file path matches an internal `paths` glob | `path` |
| `internal-path` | A line mentions an internal path prefix | `file:line:column` |
| `internal-key` | A JSON key or text field matches `keys` | `file:$.path` or `file:line:column` |
| `internal-value` | A line contains a `values` entry | `file:line:column` |
| pattern rule id | A line matches the pattern regex | `file:line:column` |
| `suppression-without-reason` | An inline allow marker has no `reason=` | `file:line` |

Output masks values. Use `--json` when CI needs the full finding objects; the raw matched value is
never included.

## Runtime capture

Deterministic checks read files. To test a running app:

1. Start the built app or test harness.
2. Hit the endpoint or run the command and save each response, log or trace into a temporary
   directory.
3. Run the scanner on that directory (or pipe a single payload into `scan -`).

A smoke test owns step 1 and 2; the scanner owns step 3. Keep the capture out of the repository.

Example test shell:

```sh
tmp=$(mktemp -d)
curl -fsS http://127.0.0.1:3000/api/orders > "$tmp/orders.json"
python3 scripts/internal_leak_scan.py scan "$tmp" --manifest .well-architected/internal-leaks.yaml
```

For live prevention, add a response middleware or logger filter that loads the same manifest and
reports or blocks matching keys and values before the payload leaves the service. That is a runtime
guardrail, not a deterministic check.

## Optional edit hook

`hooks/scripts/internal_leak_guard.py` reads the same manifest and blocks a Claude Code
`Write`, `Edit` or `MultiEdit` call when new text contains an internal key or value. It is optional:
it does nothing when no manifest is found, and it can be enabled with the opt-in `internal-leaks` Claude Code
marketplace plugin, `wa create --hooks leak`, or a `.claude/settings.json` entry; it is inert
without a manifest.

Manifest lookup order:

1. `--manifest FILE` argument.
2. `WA_INTERNAL_LEAKS_MANIFEST` environment variable.
3. `.well-architected/internal-leaks.yaml` in the edited file's directory or an ancestor, then the
   working directory or an ancestor.

Example Claude Code settings entry:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write|Edit|MultiEdit",
        "hooks": [
          {
            "type": "command",
            "command": "python3 /absolute/path/to/well-architected/hooks/scripts/internal_leak_guard.py",
            "timeout": 15
          }
        ]
      }
    ]
  }
}
```

A hook exit code 2 blocks the edit and shows the rule and locator to Claude; exit 0 allows it. The
hook fails open on unreadable events or a missing manifest so it cannot break a session.

## CLI and gate

```bash
wa leaks init
wa leaks scan dist response.json --json
wa leaks scan --manifest ./internal-leaks.yaml build
```

In `.well-architected/gate.yaml`:

```yaml
checks:
  - skill: internal-leak-scan
    check: internal-leak-scan
    paths: ["dist/**", "build/**"]
    args: ["scan", "--manifest", ".well-architected/internal-leaks.yaml"]
    files: true
    modes: [branch, scope]
```

The gate passes the matched files after `args`, so the scanner gets
`scan --manifest <file> <matched files> --json`. Without `files: true` the `args` must contain
`scan`, the manifest and the target paths explicitly.

## Limits

- Text and JSON only in this version; binary, encoded, encrypted or oversized files are skipped.
- A clean scan is evidence about the scanned inputs, not proof that no runtime path leaks.
- Short values and common keys create noise; keep the manifest project-specific.
- The scanner does not replace authorization, secret scanning or PII scanning.
