---
name: compression-and-archive-security
description: >-
  Reviews and hardens archive handling before extraction: zip, tar, tar.gz and single
  gzip, bzip2 or xz streams; path traversal and absolute names, symlinks and hardlinks,
  expansion ratio, total uncompressed size, entry count, nested archives, duplicate names
  and encryption, with a deterministic guard that never writes extracted files. Use when
  the user accepts an archive upload, imports a zip or tar, restores a backup, reviews
  zip-slip or zip-bomb risk, writes an extraction policy, or needs an archive gate in CI.
license: MIT
metadata:
  category: cybersecurity
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "archive security, zip slip, zip bomb, decompression bomb, tar, gzip, path traversal, file upload, ASVS 5.0, CWE-409"
---

# Compression and Archive Security

An archive is a parser input, not a folder. Its names, sizes and link targets are attacker
controlled until checked. Inspect every header, apply byte and entry limits, reject anything that
can escape the extraction root, then hand the bytes to an isolated extractor.
`scripts/archive_guard.py` performs the inspection half without writing a file.

## When to use

- A feature accepts `.zip`, `.tar`, `.tar.gz`, `.tgz`, `.gz`, `.bz2` or `.xz` uploads.
- A job imports a vendor archive, a backup, a support bundle or a model or dataset bundle.
- A review asks whether zip-slip, a zip bomb or a decompression bomb is possible.
- You need an extraction policy with explicit limits before a release or a CI gate.
- You are replacing `extractall()` or `unzip -o` on untrusted input.

## When not to use

- Designing a compression algorithm or tuning codec level: this is not a codec guide.
- Measuring storage cost or choosing a columnar format: use `performance-optimization`.
- Recovering deleted production data from backups: use `live-db-deleted-rows-recovery`.
- General web security, authentication or secrets: use `security-practices`.
- Agent tool isolation and prompt injection: use `ai-application-security`.

## Core principles

1. **The header is the attack surface.** Names, sizes, modes and link targets come from the
   archive. Treat every field as untrusted until validated; do not trust the file extension.
2. **Decide before extraction.** Entry count, total uncompressed bytes and expansion ratio must
   be gated from headers before an extractor can create a single file.
3. **Paths are not names.** Reject absolute names and any `..` component; generate your own
   destination names instead of joining a member name to a directory.
4. **Links are escape hatches.** A symlink or hardlink can make a harmless-looking entry read or
   overwrite a file outside the extraction root. Reject both unless an allowlist is explicit.
5. **Nesting is a second archive.** A zip inside a tar inside a gzip repeats every risk. Reject
   nested archives; a reviewed recursive job runs separately with the same limits at every level.
6. **Ratios are heuristics, not proof.** A small absolute payload can still exhaust memory or
   disk. Cap absolute bytes and entry counts as well as the ratio.
7. **Extraction belongs in an isolated boundary.** Assume the extractor can be compromised:
   ephemeral scratch space, strict size limits, no host path mounts, and no reuse of the host
   identity. This is the isolation principle, not an archive-format claim.

## Workflow

1. **Sniff the format from magic bytes.** `PK\x03\x04` is zip, `\x1f\x8b` is gzip, `BZh` is
   bzip2, `\xfd7zXZ\x00` is xz, and `ustar` at offset 257 marks a tar header.
2. **Read headers only.** Use the zip central directory or tar member list; never extract to
   inspect. `archive_guard.py` reads at most 512 bytes of an entry to recognise a nested archive.
3. **Apply the policy.** Reject traversal, absolute names, links, special files, duplicates, encrypted zip entries and nested archives; cap entries, total bytes and ratio.
4. **Fail closed.** Return a non-zero exit and no partial output; do not continue with members that looked safe.
5. **Extract in a disposable directory.** Use a fresh directory on a size-limited filesystem, with no host mounts and no execute permission.
6. **Verify and delete.** Compare written names with the approved list, then remove scratch and keep the report with the request ID.

## Decision guide

| Situation | Prefer | Because |
|---|---|---|
| User uploads a zip | `archive_guard.py`, then extract in scratch | Names and sizes are checked before any write |
| Vendor sends a tar.gz backup | Reject links and gate entry count and bytes | Backups often contain symlinks and huge trees |
| Single `.gz` log or JSON | Inspect the stream with a byte cap | One member can still expand without limit |
| Nested zip in a zip | Reject; a recursive job runs in isolation with the same limits | Each layer repeats traversal and bomb risk |
| Encrypted zip | Decrypt outside the request path, then inspect | The guard reads names and sizes but not encrypted contents |
| Unknown or corrupt file | Exit 2 and quarantine | Guessing the format turns a parser bug into a breach |
| Very large but trusted archive | Raise limits explicitly and keep isolation | A raised limit is a reviewed decision, not a default |

## Examples

Python: run the guard and consume its JSON contract.

```python
import json, subprocess, sys

result = subprocess.run(
    [sys.executable, "scripts/archive_guard.py", "assets/examples/archive-safe.zip", "--json"],
    capture_output=True, text=True, check=True)
report = json.loads(result.stdout)
assert (report["schema_version"], report["tool"], report["ok"]) == (1, "archive-guard", True)
assert report["status"] == "PASS"
print("python", report["status"], report["entries"], report["ratio"])
```

TypeScript: classify a member name and gate the ratio before extraction.

```ts
type Finding = "ok" | "absolute" | "traversal" | "ratio";
function classify(name: string, total: number, compressed: number, maxRatio = 100): Finding {
  const n = name.replace(/\\/g, "/");
  if (n.startsWith("/") || /^[A-Za-z]:/.test(n)) return "absolute";
  if (n.split("/").some((part) => part === "..")) return "traversal";
  return compressed > 0 && total / compressed > maxRatio ? "ratio" : "ok";
}
const cases: Array<[string, number, number, Finding]> = [
  ["docs/readme.txt", 120, 100, "ok"],
  ["../../etc/passwd", 120, 100, "traversal"],
  ["/etc/shadow", 120, 100, "absolute"],
  ["zeros.bin", 2_097_152, 2_049, "ratio"],
];
for (const [name, total, compressed, expected] of cases) {
  if (classify(name, total, compressed) !== expected) throw new Error(name);
}
console.log("typescript", cases.length);
```

Go: the same policy at the extraction boundary.

```go
package main

import (
	"fmt"
	"strings"
)

func classify(name string, total, compressed int, maxRatio float64) string {
	n := strings.ReplaceAll(name, "\\", "/")
	if strings.HasPrefix(n, "/") || (len(n) > 1 && n[1] == ':') {
		return "absolute"
	}
	for _, part := range strings.Split(n, "/") {
		if part == ".." {
			return "traversal"
		}
	}
	if compressed > 0 && float64(total)/float64(compressed) > maxRatio {
		return "ratio"
	}
	return "ok"
}

func main() {
	cases := []struct{ name string; total, compressed int; want string }{
		{"docs/readme.txt", 120, 100, "ok"},
		{"../../etc/passwd", 120, 100, "traversal"},
		{"/etc/shadow", 120, 100, "absolute"},
		{"zeros.bin", 2097152, 2049, "ratio"},
	}
	for _, c := range cases {
		if got := classify(c.name, c.total, c.compressed, 100); got != c.want {
			panic(fmt.Sprintf("%s: %s != %s", c.name, got, c.want))
		}
	}
	fmt.Println("go", len(cases))
}
```

Rust: reject before the path is ever joined.

```rust
fn classify(name: &str, total: u64, compressed: u64, max_ratio: f64) -> &'static str {
    let n = name.replace('\\', "/");
    if n.starts_with('/') || n.as_bytes().get(1) == Some(&b':') { return "absolute"; }
    if n.split('/').any(|part| part == "..") { return "traversal"; }
    if compressed > 0 && total as f64 / compressed as f64 > max_ratio { return "ratio"; }
    "ok"
}
fn main() {
    let cases = [
        ("docs/readme.txt", 120_u64, 100_u64, "ok"),
        ("../../etc/passwd", 120, 100, "traversal"),
        ("/etc/shadow", 120, 100, "absolute"),
        ("zeros.bin", 2_097_152, 2_049, "ratio"),
    ];
    for (name, total, compressed, want) in cases {
        assert_eq!(classify(name, total, compressed, 100.0), want, "{name}");
    }
    println!("rust {}", cases.len());
}
```

## Patterns and anti-patterns

```text
✅ Do: normalize the member name and reject before joining a destination.
  from pathlib import PurePosixPath
  name = PurePosixPath(raw.replace("\\", "/"))
  if name.is_absolute() or ".." in name.parts:
      raise ValueError(f"unsafe archive member: {raw}")
  target = destination / name
❌ Don't: join the raw member name to a directory and open it.
  target = os.path.join(destination, raw)
  with open(target, "wb") as out:
      out.write(archive.read(raw))

✅ Do: gate the expansion ratio and absolute size before decompressing.
  python3 scripts/archive_guard.py upload.zip --max-ratio 100 --max-total-mb 20
❌ Don't: extract first and measure the damage afterwards.
  unzip -q upload.zip -d /srv/incoming
  du -sh /srv/incoming

✅ Do: reject archives inside archives unless a reviewed depth is explicit.
  python3 scripts/archive_guard.py upload.tar.gz
  # [nested-archive] payload.zip is an archive inside the archive
❌ Don't: unpack nested archives in a loop with no depth limit.
  while find /srv/incoming -name '*.zip' | grep -q .; do
    find /srv/incoming -name '*.zip' -exec unzip -o {} -d /srv/incoming \;
  done

✅ Do: inspect link members and reject symlinks and hardlinks.
  python3 - <<'PY'
  import tarfile
  with tarfile.open("backup.tar.gz") as tf:
      links = [m.name for m in tf.getmembers() if m.issym() or m.islnk()]
  assert not links, links
  PY
❌ Don't: call extractall() or tar -x on an untrusted archive.
  tar -xzf backup.tar.gz -C /srv/restore

✅ Do: cap entries and total output in both the guard and the extractor.
  python3 scripts/archive_guard.py upload.tar --max-entries 500 --max-total-mb 50
  ulimit -f 102400
❌ Don't: run an extractor with unlimited output on the host filesystem.
  tar -xzf upload.tar -C /srv/restore
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `archive-guard` | `python3 scripts/archive_guard.py ARCHIVE --json` | Names, links, ratios, count, nesting and encryption are gated before extraction | That a different extractor is safe |
| Safe archive | `python3 scripts/archive_guard.py assets/examples/archive-safe.zip` | A normal zip passes with the default policy | That its content is trustworthy |
| Zip-slip | `python3 scripts/archive_guard.py assets/examples/archive-zip-slip.zip` | Traversal names fail closed | That every Unicode encoding is covered |
| Bomb ratio | `python3 scripts/archive_guard.py assets/examples/archive-bomb.zip` | A high ratio fails before decompression | The true output size if headers lie |
| Nested archive | `python3 scripts/archive_guard.py assets/examples/archive-nested-bomb.zip` | An archive inside an archive is refused | The safety of a reviewed recursive policy |

## Checklist

- [ ] Format is sniffed from magic bytes, not from the filename or `Content-Type`.
- [ ] Absolute names, `..` components, NUL bytes and duplicate names are rejected.
- [ ] Symlinks and hardlinks are rejected unless an explicit allowlist exists.
- [ ] Entry count, total uncompressed bytes and expansion ratio are capped.
- [ ] Nested archives are rejected; a recursive job uses the same policy in isolation.
- [ ] Encrypted entries are decrypted and inspected outside the request path.
- [ ] Extraction runs in ephemeral scratch with a size limit and no host mounts.
- [ ] No partial output is kept after a failure, and the report is logged with the request ID.

## Sharp edges

- **Headers can lie.** A zip central directory can declare a small size and still expand; keep an
  absolute byte cap in the extractor too.
- **`tarfile.extractall` changed.** Python 3.12 added extraction filters; older code and other
  runtimes may still follow links. Do not rely on a library default for trust.
- **gzip is not tar.** Try tar first, then treat the file as one stream; do not assume a member list.
- **ZIP64 and 4 GiB limits.** Classic fields overflow at 4 GiB and 65,535 entries; parse ZIP64 or
  reject archives that need it.
- **Windows paths and Unicode.** Backslashes, drive letters and lookalike names bypass naive prefix
  checks; normalize first.
- **Encrypted archives hide everything.** Decrypt in an isolated job, then run the same policy.
- **Small bombs exist.** Tune limits to the smallest worker, not to the largest file you have seen.

## Related skills

- `security-practices` — the OWASP Top 10 baseline.
- `ai-application-security` — untrusted tool output boundaries.
- `live-db-deleted-rows-recovery` — restoring production data.
- `performance-optimization` — compression cost, not archive trust.

## Reference files

| File | Read it when |
|---|---|
| [references/archive-format-limits.md](references/archive-format-limits.md) | You need the zip, tar, gzip, bzip2 and xz structures, the fields the guard reads, and the limit behind each rule |

## Sources

- [CWE-409: Improper Handling of Highly Compressed Data](https://cwe.mitre.org/data/definitions/409.html):
  defines data amplification from improper handling of highly compressed data.
- [CWE-22: Improper Limitation of a Pathname to a Restricted Directory](https://cwe.mitre.org/data/definitions/22.html):
  defines improper limitation of a pathname to a restricted directory.
- [CWE-400: Uncontrolled Resource Consumption](https://cwe.mitre.org/data/definitions/400.html):
  defines uncontrolled resource consumption.
- [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html):
  says to store files outside the webroot and has explicit Filename Safety and Content-Type Validation sections.
- [OWASP ASVS 5.0 V5 File Handling](https://github.com/OWASP/ASVS/blob/master/5.0/en/0x14-V5-File-Handling.md):
  requires maximum uncompressed size and file-count checks before uncompressing, rejects
  symlinks unless required, and requires ignoring user paths to prevent zip slip.
- [RFC 1952: GZIP file format specification version 4.3](https://www.rfc-editor.org/rfc/rfc1952):
  defines the gzip header, optional original file name and trailer used for a single stream.
- [PKWARE APPNOTE: .ZIP File Format Specification](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT):
  defines the ZIP local header, central directory, compression methods and ZIP64 structures.
- [Isolation, sandboxing, and untrusted execution](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/cybersecurity/04-isolation-sandboxing-and-untrusted-execution.md):
  says untrusted execution must assume compromise and limit consequence, with ephemeral scratch,
  strict size limits and no host path mounts. It does not describe archive compression.
