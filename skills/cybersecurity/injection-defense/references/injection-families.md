# Injection families

This reference maps the rules in `scripts/injection_scan.py` to the weakness each one represents.
The scanner is deliberately line-oriented and source-only: it finds dangerous sinks, not complete
data flow. Use it as a fast review gate, then confirm the finding with the language's safe API.

## Rule map

| Rule | Severity | CWE | What the scanner looks for |
|---|---|---:|---|
| `sql-injection` | FAIL | 89 | SQL text built with `+`, interpolation, `format`, or a database call that concatenates input |
| `shell-injection` | FAIL | 78 | `os.system`, `exec`, `system`, `Runtime.exec`, `Process.Start`, or `exec.Command` with a shell or concatenated input |
| `deserialization` | FAIL | 502 | `pickle`, `yaml.load`, `unserialize`, `ObjectInputStream`, `BinaryFormatter`, `gob`, `Marshal.load` |
| `xss` | FAIL | 79 | `dangerouslySetInnerHTML`, `document.write`, `insertAdjacentHTML`, `Markup`, `Html.Raw`, `echo $_` |
| `html-sink` | WARN | 79 | direct `innerHTML` assignment; it may be safe only if the value is sanitized |
| `memory-safety` | FAIL | 120/125/787 | `gets`, `strcpy`, `strcat`, `sprintf`, `vsprintf`, `scanf("%s")` |
| `unchecked-copy` | WARN | 787 | `memcpy` or `memmove` whose length is not shown to fit the destination |
| `code-injection` | FAIL | 94 | `eval`, bare `exec`, `new Function`, `ScriptEngine`, `CSharpScript`, Ruby `instance_eval` |
| `template-injection` | FAIL | 1336 | `render_template_string`, `ejs.render`, `Handlebars.compile`, `TemplateEngine.process`, `ERB.new` |
| `ldap-injection` | FAIL | 90 | LDAP search or filter built with `+`, `format`, interpolation, or `String.format` |
| `suppression-without-reason` | FAIL | policy | `injection-scan: allow <rule>` without `reason=<why>` |
| `unknown-suppression` | FAIL | policy | a suppression naming a rule that does not exist |

`WARN` findings do not fail the run by default. `--strict` promotes every `WARN` to `FAIL`.

## Language coverage

The scanner reads these extensions and applies rules for that language:

| Extension | Language | Families exercised |
|---|---|---|
| `.py`, `.pyw` | Python | SQL, shell, deserialization, code, template, LDAP, XSS |
| `.js`, `.jsx`, `.ts`, `.tsx`, `.mjs`, `.cjs` | JavaScript / TypeScript | SQL, shell, deserialization, XSS, HTML sink, code, template |
| `.java` | Java | SQL, shell, deserialization, XSS, code, template, LDAP |
| `.cs` | C# | SQL, shell, deserialization, XSS, code, LDAP |
| `.php` | PHP | SQL, shell, deserialization, XSS, code, LDAP |
| `.go` | Go | SQL, shell, deserialization, LDAP |
| `.c`, `.h` | C | SQL via `sprintf`, shell, memory safety, unchecked copy |
| `.rb` | Ruby | SQL, shell, deserialization, XSS, code, template, LDAP |

A file with any other extension is invalid input when named explicitly. A directory scan skips
unsupported files and fails only when it finds no supported source.

## Suppression syntax

A suppression is a comment on the finding line or on the next code line above it:

```text
# injection-scan: allow sql-injection reason=name comes from a fixed enum
// injection-scan: allow html-sink reason=trustedHtml is a static build constant
```

- The rule name must be one of the IDs in the table.
- `reason=` is mandatory. The text after it is the justification.
- A reason-free allow is a `suppression-without-reason` FAIL and does not suppress the original rule.
- An unknown rule name is an `unknown-suppression` FAIL and does not suppress anything.
- The suppression applies only to the named rule, only on that line or the next code line.

## What the scanner does not do

- It does not follow data across files, functions, aliases or framework configuration.
- It does not parse strings, templates or comments with a full grammar. A `#` in a Python string or
  a `//` in a URL can hide or expose a line; confirm findings by reading the surrounding code.
- It does not prove that a parameterized query is used correctly, that an encoder matches the
  output context, or that a sanitizer is sound.
- It does not detect semantic prompt injection. OWASP LLM01:2025 describes prompt injection as
  manipulating model responses through inputs and recommends separating and identifying external
  content. That is a design boundary, not a regex.
- It does not execute code, call a network service, read the clock or use randomness.

## Review sequence

1. Run the scanner on the changed files and read every FAIL and WARN.
2. Replace the sink: parameterized query, argument list, context-aware encoder, data-only parser,
   bounded copy.
3. Add a regression test that sends a hostile string through the same path.
4. If a finding is a false positive, add a suppression with a specific reason and a test that shows
   why the value is trusted.
5. Run with `--strict` in CI once the WARN baseline is empty.
