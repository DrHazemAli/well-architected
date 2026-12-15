# Internal leak scanning

`internal-leak-scan` finds project-scoped internal material in build outputs, source maps, API
responses, logs and error payloads. It is deterministic: the same files and manifest produce the
same findings, and matched values are masked.

It is not a credential scanner and not a PII scanner. Use the `secret-scan` hook for live secrets
and `privacy-engineering` for personal data. This tool owns the names that only your project knows:
internal paths, folders, object keys, literal values and patterns.

## Manifest

Create `.well-architected/internal-leaks.yaml` with `wa leaks init`:

```yaml
version: 1

# Internal paths and folders.
paths:
  - "src/internal/**"
  - "docs/private/**"

# Internal object keys and log fields.
keys:
  - internal_cost
  - _debug

# Internal literal values; minimum four characters by default.
values:
  - "payments.internal"
  - "proj-orion"

# Named regex patterns for families of internal values.
patterns:
  - rule: internal-hostname
    regex: '\b[a-z0-9.-]+\.(?:internal|corp|intranet)\b'
    description: "internal hostname"
  - rule: private-ip
    regex: '\b(?:10\.|192\.168\.)\d{1,3}\.\d{1,3}\.\d{1,3}\b'
    description: "private IPv4 address"

# Reviewed exceptions. Every entry needs a reason.
allow:
  - path: "tests/**"
    reason: "fixtures use reserved example values"
```

| Field | Meaning |
|---|---|
| `version` | Must be `1` |
| `paths` | Globs for internal paths and folders; matched against the full path or a suffix |
| `keys` | Exact object keys and log fields |
| `values` | Exact literal values; shorter than `min_value_length` (default 4) is invalid |
| `patterns` | Named regex rules: `{rule, regex, description?}`; rule ids are unique kebab-case |
| `allow` | `{path, reason}` entries; a missing reason is invalid input |
| `min_value_length` | Minimum length for `values`; default `4` |

At least one of `paths`, `keys`, `values` or `patterns` must be present.

## Rules

| Rule | Meaning | Locator |
|---|---|---|
| `internal-file` | A scanned file path matches a `paths` glob | `path` |
| `internal-path` | A line mentions an internal path prefix | `file:line:column` |
| `internal-key` | A JSON key or text field matches `keys` | `file:$.path` or `file:line:column` |
| `internal-value` | A line contains a `values` entry | `file:line:column` |
| pattern rule id | A line matches the pattern regex | `file:line:column` |
| `suppression-without-reason` | An inline allow marker has no `reason=` | `file:line` |

Every finding is contract v2: a `rule`, a `locator`, a `severity` and a masked message. Raw matched
values are never printed.

## CLI

```bash
wa leaks init
wa leaks scan dist response.json --json
wa leaks scan build --manifest ./internal-leaks.yaml --exclude '**/*.map'
```

`wa leaks init` writes the manifest at the Git root (or `--output FILE`), refusing to replace an
existing file without `--force`.

`wa leaks scan <path...>` reads `.well-architected/internal-leaks.yaml` at the Git root by default,
or `--manifest FILE`. Paths may be files or directories; use `-` to scan stdin as `<stdin>`.

| Flag | Meaning |
|---|---|
| `--manifest FILE` | Use another manifest |
| `--max-findings N` | Fail when findings exceed `N` (default `0`) |
| `--exclude GLOB` | Skip matching paths; repeatable |
| `--python PATH` | Python interpreter for the scanner |
| `--json` | Print the versioned JSON report |

Exit `0` passes, `1` means findings exceeded the threshold, and `2` is invalid input or a missing or
invalid manifest. The check is also available directly:

```bash
wa check run internal-leak-scan internal-leak-scan -- \
  scan dist response.json --manifest .well-architected/internal-leaks.yaml --json
```

The complete manifest and runtime guide is in
[`skills/software-engineering/internal-leak-scan/references/manifest-and-runtime.md`](../../skills/software-engineering/internal-leak-scan/references/manifest-and-runtime.md).

## Suppression

Reviewed false positives have two forms, both with a mandatory reason:

- Inline on a line: `internal-leak-scan: allow reason=<why this is safe>`.
- Manifest allow entry: `allow: [{path: "tests/**", reason: "fixtures use reserved example values"}]`.

A reasonless inline marker is itself a `suppression-without-reason` failure. An allow entry without
a reason is invalid input.

## Runtime leakage

The scanner reads files and captured payloads; it does not make network calls. To check the running
system, capture responses, logs or traces in a smoke test and scan the capture:

```bash
tmp=$(mktemp -d)
curl -fsS http://127.0.0.1:3000/api/orders > "$tmp/orders.json"
wa leaks scan "$tmp"
```

The capture belongs to the runtime smoke layer in
[`docs/tools/checks.md`](../tools/checks.md); the scan stays deterministic. For live prevention,
use the same manifest in a response middleware or logger filter that reports or blocks matching keys
and values before they leave the service.

## Optional edit hook

`hooks/scripts/internal_leak_guard.py` blocks a Claude Code `Write`, `Edit` or `MultiEdit` call when
the new text contains internal material. It is optional and inert without a manifest.

Enable it with the opt-in `internal-leaks` Claude Code marketplace plugin
(`/plugin install internal-leaks@well-architected`), with `wa create --hooks leak`, or by adding
the entry from [`hooks/internal-leaks.json`](../../hooks/internal-leaks.json) to your Claude Code
settings (replace `${CLAUDE_PLUGIN_ROOT}` with the repository path if you are not installing it as
a plugin):

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write|Edit|MultiEdit",
        "hooks": [
          {
            "type": "command",
            "command": "python3 \"/absolute/path/to/well-architected/hooks/scripts/internal_leak_guard.py\"",
            "timeout": 15
          }
        ]
      }
    ]
  }
}
```

Manifest lookup order is `--manifest FILE`, `WA_INTERNAL_LEAKS_MANIFEST`, then
`.well-architected/internal-leaks.yaml` walking up from the edited file's directory, then the working
directory. An edit to a file that matches an internal `paths` glob is allowed, so internal source
remains editable. The hook fails open on invalid JSON or an unreadable manifest.

## Gate

Add the check to `.well-architected/gate.yaml` for build outputs or release trees:

```yaml
checks:
  - skill: internal-leak-scan
    check: internal-leak-scan
    paths: ["dist/**", "build/**"]
    args: ["scan", "--manifest", ".well-architected/internal-leaks.yaml"]
    files: true
    modes: [branch, scope]
```

The gate runs the check only when files in scope match `paths`. Commit mode is usually too early for
a full build output; use `branch` or `scope` unless the project builds inside the commit hook.

## Limits

- Text and JSON only. Binary, encrypted, compressed or oversized files are skipped.
- A clean scan is evidence about the scanned inputs, not proof that every runtime path is clean.
- Short values and common keys create noise. Keep the manifest specific and project-scoped.
- A leak scanner is a gate and evidence, not an authorization boundary. Fix the serializer, logger
  or build step that exposed the data.
