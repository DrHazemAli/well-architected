---
name: injection-defense
description: >-
  Reviews application code for injection sinks across SQL, operating-system shells, HTML,
  native deserializers, template engines, LDAP, code evaluators and C memory copies, with a
  deterministic scanner for Python, JavaScript/TypeScript, Java, C#, PHP, Go, C and Ruby.
  Use when the user adds a query, command, renderer, deserializer or unsafe C copy, asks for
  an injection review, wants a SAST-style gate in CI, or needs to triage a suppression with
  a written reason.
license: MIT
metadata:
  category: cybersecurity
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "injection, SQL injection, command injection, XSS, deserialization, prompt injection, CWE-89, OWASP A05, source scan"
---

# Injection Defense

Injection is a data-versus-code failure. Untrusted input reaches an interpreter that treats part of
it as structure, and the interpreter executes the attacker's version of the program. The durable
fix is a safe API that keeps data in a parameter or an argument, not a longer blocklist. The
scanner in this skill finds the dangerous sinks quickly; you still confirm the fix in the language.

## When to use

- A change adds or edits a database query, shell command, template render or HTML sink.
- A handler deserializes a cookie, message, cache value or uploaded file.
- A C function copies, formats or scans into a fixed buffer.
- A review asks for an injection check across Python, TypeScript, Java, C#, PHP, Go, C or Ruby.
- You need a repeatable gate for pull requests, or a written suppression policy.
- You are moving an AI feature from a prototype prompt to a system with untrusted content.

## When not to use

- You need runtime exploitation, fuzzing or a full data-flow engine: use a dedicated SAST or DAST tool.
- The risk is authorization, tenant isolation or secrets: use `authorization-design` and `security-practices`.
- The input is an archive and the risk is extraction: use `compression-and-archive-security`.
- The risk is an agent tool boundary or model output: use `ai-application-security`.
- The risk is a prompt-injection payload that only a human can judge: this scanner is not a semantic
  prompt classifier; treat LLM01 as a design control.
- You need to design the API contract itself: use `api-design`.

## Core principles

1. **Keep data out of the grammar.** Parameterized queries, argument lists and structured encoders
   make the interpreter parse structure and data separately. String concatenation merges them.
2. **Validate at the boundary, then use a safe sink.** An allowlist reduces the attack surface but
   does not replace parameterization or context-aware output encoding.
3. **Encode for the destination.** HTML text, attributes, JavaScript, CSS, URLs, SQL identifiers and
   shell arguments need different encoders. One generic `escape()` is not enough.
4. **Prefer data-only formats for untrusted bytes.** JSON, protobuf or a narrow schema beats a
   native object deserializer that can instantiate arbitrary types.
5. **Bound every C copy.** A length argument is only useful if it is checked against the destination,
   not copied from the source or a request.
6. **A suppression is a claim.** `injection-scan: allow` needs a rule name and a reason; a reason-free
   allow is a finding, not an exception.
7. **Separate instructions from content at the prompt boundary.** LLM01 is a design problem: mark
   external text as data and never let retrieved content silently become a system instruction.

## Workflow

1. **Identify the sink and the language.** The scanner maps extensions to languages and applies only
   that language's rules, so a `.tsx` file does not use Python rules.
2. **Run the scan on the changed files.** Start with the default gate; use `--strict` when the
   warning baseline is clean.
3. **Read each finding as a hypothesis.** The scanner is line-oriented; open the file and confirm the
   value actually reaches the sink.
4. **Replace the sink.** Use a parameter, an argument list, a context encoder, a data-only parser or
   a bounded copy; do not add a longer deny-list.
5. **Add a regression test.** Send a string with quotes, separators, markup or an oversized copy and
   assert that it stays data.
6. **Record any suppression.** Put the comment on the line or the line above, name the rule, and
   write a reason that a reviewer can verify.

## Decision guide

| Situation | Prefer | Because |
|---|---|---|
| SQL with user input | `?`, `$1` or named parameters | The database parses structure once, then binds data |
| Shell with user input | `subprocess.run([...])`, `exec.Command(name, args...)` | No shell parses separators or substitutions |
| HTML with user input | `textContent`, a context-aware encoder | The browser does not parse the value as markup |
| JSON or message input | `json.loads`, a schema parser | No arbitrary object graph or class construction |
| Native serialization is required | Signed, allowlisted types and integrity checks | Native deserializers are dangerous on untrusted bytes |
| C string copy | `snprintf`, `strlcpy` or a checked length | The destination bound is explicit |
| A finding is a false positive | `injection-scan: allow <rule> reason=<why>` | The exception is visible, narrow and reviewable |

## Examples

Python: bind the value instead of building SQL text.

```python
import sqlite3

connection = sqlite3.connect(":memory:")
connection.execute("CREATE TABLE users (id INTEGER, name TEXT)")
connection.execute("INSERT INTO users VALUES (?, ?)", (1, "Ada"))
row = connection.execute("SELECT id FROM users WHERE name = ?", ("Ada",)).fetchone()
assert row == (1,)
print("python", row[0])
```

TypeScript: encode for HTML text and keep the data out of the markup.

```ts
function escapeHtml(value: string): string {
  const map: Record<string, string> = {
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  };
  return value.replace(/[&<>"']/g, (ch) => map[ch]);
}
const rendered = `<p>${escapeHtml("<script>alert(1)</script>")}</p>`;
if (rendered.includes("<script>")) throw new Error("escape failed");
console.log("typescript", rendered.length);
```

Go: pass arguments to a program without a shell.

```go
package main

import (
	"fmt"
	"os/exec"
)

func main() {
	out, err := exec.Command("printf", "%s", "Ada; rm -rf /").Output()
	if err != nil {
		panic(err)
	}
	fmt.Printf("go %s", out)
}
```

Rust: the same argument boundary with `std::process::Command`.

```rust
use std::process::Command;

fn main() {
    let output = Command::new("printf")
        .arg("%s")
        .arg("Ada; rm -rf /")
        .output()
        .expect("run printf");
    print!("rust {}", String::from_utf8_lossy(&output.stdout));
}
```

## Patterns and anti-patterns

```text
✅ Do: bind SQL data with a parameter.
  cursor.execute("SELECT id FROM users WHERE name = ?", (name,))
❌ Don't: concatenate the value into the SQL string.
  cursor.execute("SELECT id FROM users WHERE name = '" + name + "'")

✅ Do: pass a command and its arguments as a list.
  subprocess.run(["convert", path], check=True)
❌ Don't: build one shell string.
  os.system("convert " + path)

✅ Do: write text, not markup.
  element.textContent = value
❌ Don't: assign untrusted data as HTML.
  element.innerHTML = value

✅ Do: parse untrusted bytes with a data-only format.
  data = json.loads(blob)
❌ Don't: unpickle bytes from the network or a cookie.
  data = pickle.loads(blob)

✅ Do: bound the destination and check the length.
  snprintf(dst, sizeof dst, "%s", src);
❌ Don't: copy without a destination bound.
  strcpy(dst, src);
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `injection-scan` | `python3 scripts/injection_scan.py PATH` | Known sinks in supported languages are reported | That the value reaches the sink |
| Safe fixtures | `python3 scripts/injection_scan.py assets/examples/safe.py assets/examples/safe.ts` | Parameterized and text-only code passes | That a different framework is safe |
| Vulnerable fixtures | `python3 scripts/injection_scan.py assets/examples/vulnerable.py` | SQL, shell and deserialization sinks fail | Exploitability or data flow |
| Reasoned allow | `python3 scripts/injection_scan.py assets/examples/allow_with_reason.ts` | A reasoned suppression passes | That the reason is true |
| Warning by default | `python3 scripts/injection_scan.py assets/examples/warning.ts` | A WARN alone does not fail the gate | That the WARN is a real bug |
| Strict gate | `python3 scripts/injection_scan.py assets/examples/warning.ts --strict` | The same WARN becomes a failure | That every WARN is a real bug |
| JSON contract | `python3 scripts/injection_scan.py PATH --json` | CI can consume `schema_version`, `tool` and `ok` | The quality of the finding |

## Checklist

- [ ] Every query uses parameters, an ORM binding or a reviewed identifier allowlist.
- [ ] Every shell call uses an argument list and never `shell=True` with untrusted text.
- [ ] Every HTML sink uses `textContent` or an encoder for the exact context.
- [ ] Every deserializer is data-only, signed, or restricted to allowlisted types.
- [ ] Every C copy has a destination bound checked against the actual buffer.
- [ ] The scan runs on changed files in CI, with `--strict` once warnings are triaged.
- [ ] Every suppression names a rule and a reason a reviewer can verify.
- [ ] Prompt instructions and external content are separated and labelled.

## Sharp edges

- **Line-oriented, not data-flow.** A value assigned on one line and used on another can be missed;
  confirm findings by reading the call path.
- **Strings and comments are parsed simply.** A `#` or `//` inside a string can hide a line, and a
  multi-line concatenation can split a sink across lines.
- **Framework helpers vary.** `innerHTML` is a warning because sanitized input can be safe, while
  `dangerouslySetInnerHTML` is a failure; a custom component may need a manual review.
- **Native deserialization is not JSON.** `pickle`, Java serialization and `BinaryFormatter` can
  construct objects and run code; a schema parser is a different trust boundary.
- **A reason is not a proof.** A suppression records a decision; it does not make the input trusted.
- **The scanner is not a prompt-injection classifier.** LLM01 needs instruction/data separation,
  provenance labels, output handling and human approval for privileged actions.
- **C memory rules are conservative.** `strcpy` and `sprintf` can be safe only when the bound is
  proven elsewhere; the scanner cannot see that proof.

## Related skills

- `security-practices` — the wider OWASP Top 10 baseline.
- `compression-and-archive-security` — archive uploads and extraction limits.
- `ai-application-security` — agent tools, model output and prompt boundaries.
- `authorization-design` — access control for the data an injection could reach.
- `api-design` — request contracts and validation at the edge.
- `test-architecture` — regression tests for hostile input.

## Reference files

| File | Read it when |
|---|---|
| [references/injection-families.md](references/injection-families.md) | You need the rule map, language coverage, suppression syntax or scanner limits |

## Sources

- [OWASP Top 10:2025 A05 Injection](https://owasp.org/Top10/2025/A05_2025-Injection/): “An injection
  vulnerability is an application flaw that allows untrusted user input to be sent to an interpreter
  (e.g. a browser, database, the command line) and causes the interpreter to execute parts of that
  input as commands.”
- [OWASP ASVS 5.0 V1 Encoding and Sanitization](https://github.com/OWASP/ASVS/blob/master/5.0/en/0x10-V1-Encoding-and-Sanitization.md):
  1.2.4 requires parameterized queries, ORMs, entity frameworks or equivalent protection; 1.2.5
  protects against OS command injection, and 1.2.6 protects against LDAP injection.
- [OWASP ASVS 5.0 V2 Validation and Business Logic](https://github.com/OWASP/ASVS/blob/master/5.0/en/0x11-V2-Validation-and-Business-Logic.md):
  2.2.1 requires positive validation against an allow list, patterns and ranges, and 2.2.2 requires
  validation at a trusted service layer.
- [OWASP SQL Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html):
  lists “Parameterized Queries” as a primary defence and “Allow-List Input Validation” as another.
- [OWASP Cross Site Scripting Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html):
  “XSS happens when an application puts untrusted data into a page in a way that lets the browser
  treat it as code.”
- [OWASP OS Command Injection Defense Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/OS_Command_Injection_Defense_Cheat_Sheet.html):
  offers “Defense Option 1: Avoid calling OS commands directly” and “Defense option 3:
  Parameterization in conjunction with Input Validation”.
- [OWASP Deserialization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Deserialization_Cheat_Sheet.html):
  “native deserialization mechanisms can sometimes be repurposed for malicious effect when operating
  on untrusted data.”
- [CWE-89](https://cwe.mitre.org/data/definitions/89.html): Improper Neutralization of Special
  Elements used in an SQL Command.
- [CWE-79](https://cwe.mitre.org/data/definitions/79.html): Improper Neutralization of Input During
  Web Page Generation.
- [CWE-78](https://cwe.mitre.org/data/definitions/78.html): Improper Neutralization of Special
  Elements used in an OS Command.
- [CWE-94](https://cwe.mitre.org/data/definitions/94.html): Improper Control of Generation of Code.
- [CWE-502](https://cwe.mitre.org/data/definitions/502.html): Deserialization of Untrusted Data.
- [CWE-1336](https://cwe.mitre.org/data/definitions/1336.html): Improper Neutralization of Special
  Elements Used in a Template Engine.
- [CWE-90](https://cwe.mitre.org/data/definitions/90.html): Improper Neutralization of Special
  Elements used in an LDAP Query.
- [CWE-120](https://cwe.mitre.org/data/definitions/120.html): Buffer Copy without Checking Size of
  Input.
- [CWE-125](https://cwe.mitre.org/data/definitions/125.html): Out-of-bounds Read.
- [CWE-787](https://cwe.mitre.org/data/definitions/787.html): Out-of-bounds Write.
- [OWASP LLM01:2025 Prompt Injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/):
  “Prompt injection involves manipulating model responses through specific inputs to alter its
  behavior” and recommends “Segregate and identify external content”.
