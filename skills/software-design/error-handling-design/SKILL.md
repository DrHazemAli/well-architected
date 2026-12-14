---
name: error-handling-design
description: >-
  Designs how a system fails: which errors are expected and which are bugs, where exceptions are
  caught, how errors keep their cause while crossing layers, and what clients receive, using RFC
  9457 Problem Details (application/problem+json) as the HTTP error contract. Ships a deterministic
  checker that validates captured error responses against RFC 9457 and scans Python, JavaScript,
  TypeScript, Java, Kotlin, C#, Go and PHP source for swallowed exceptions (empty catch blocks,
  except: pass, .catch(() => {}), empty err checks). Use when the user designs API error
  responses, asks about Problem Details or RFC 7807/9457, sees stack traces in API responses,
  inconsistent error formats, errors that vanish silently, empty catch blocks, or asks how to
  structure exceptions and error codes.
license: MIT
metadata:
  category: software-design
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "error handling, exceptions, problem details, rfc 9457, rfc 7807, application/problem+json, api errors, swallowed exceptions, empty catch, error wrapping"
---

# Error Handling Design

Good error handling sorts failures into two kinds and treats them differently. **Expected
failures** (not found, out of stock, validation, conflict) are part of the contract: they have a
documented type, a status code and a message that helps the caller fix the request. **Unexpected
failures** (bugs, broken dependencies) are logged with their full cause and surfaced to callers as
a generic error with an id they can quote. Nothing is swallowed, every error keeps its cause as it
crosses layers, and exceptions become responses in exactly one place.

## When to use

- Designing the error format of an HTTP API, or moving to Problem Details.
- Reviewing code with many `try`/`catch` blocks, empty handlers or inconsistent error responses.
- Deciding between exceptions, error values and result types in a codebase.
- Investigating errors that disappear, or stack traces that reach clients.

## When not to use

- Retries, timeouts and circuit breakers for failing dependencies: use `resilience-patterns`.
- Where the exception-handling middleware sits in the pipeline: use `request-pipeline-middleware`.
- Versioning and evolving the error contract with the rest of the API: use `api-evolution`.
- Logging, metrics and tracing of errors: use `observability-engineering`.

## Core principles

1. **Classify before you code.** For each operation, list its expected failures. Each one gets a
   type (a URI in Problem Details), a status code and a title. Everything else is unexpected.
2. **Catch only what you can handle.** A handler must recover, translate (wrap with context and
   rethrow) or report at a boundary. A catch that does none of these hides a bug; CWE-1069 lists
   the empty exception block as a weakness.
3. **Keep the cause.** When translating, chain the original error (`raise ... from exc`, `new
   X(msg, cause)`, `fmt.Errorf("...: %w", err)`), so the log shows the whole story.
4. **One boundary turns errors into responses.** Exception-handling middleware or a single mapper
   produces every error response, so the format cannot drift between endpoints.
5. **Problem Details is the wire format.** RFC 9457 defines `type`, `title`, `status`, `detail`
   and `instance`, the media type `application/problem+json`, and extension members for extra
   data. It obsoletes RFC 7807.
6. **Errors help the client, not the attacker.** `detail` should help the client correct the
   request; RFC 9457 says problem details are not a debugging tool for the implementation. Stack
   traces, SQL and file paths stay in logs; the response carries an `instance` id that links to them.
7. **Stable types, varying details.** The `title` of a problem type does not change from
   occurrence to occurrence (except localization); clients branch on `type`, never on text.

## Workflow

1. **Inventory failures.** For each endpoint or use case, list expected failures with status
   code and problem type URI. Document each type: URI, title, status, extension members.
2. **Model them in code.** One exception class (or error value) per problem type, carrying the
   data for `detail` and extensions. Unexpected failures need no class.
3. **Map at one boundary.** Write one mapper from errors to Problem Details: expected errors use
   their type; anything else returns 500 with `about:blank`, logs the cause, and puts the log
   correlation id in `instance` or an extension.
4. **Capture real responses** (from integration tests or a staging environment) into a samples
   file shaped like `assets/examples/problems-conforming.yaml`.
5. **Validate the contract.** `python3 scripts/error_contract.py problems samples.yaml
   [--require instance]`. Fix every FAIL; decide on each WARN.
6. **Scan for swallowed exceptions.** `python3 scripts/error_contract.py scan src/`. Each finding
   either handles the error, rethrows it with context, or carries an `allow-swallow: <reason>`
   comment that a reviewer accepted.
7. **Run both in CI.**

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| The caller can fix it (validation, missing field) | 400 or 422 with a specific problem type and per-field extension data | The client needs to know what to change |
| The resource does not exist or is hidden from the caller | 404 with a problem type | Same answer for "absent" and "not yours" avoids leaking existence |
| The request conflicts with current state (already paid, version mismatch) | 409 or 412 with a problem type | The client must re-read state before retrying |
| The failure has no meaning beyond the status code | `type: about:blank`, `title` = the status phrase | RFC 9457 defines exactly this case |
| An unexpected exception reaches the boundary | 500, generic title, `instance` id, full cause in logs | Internals stay private; support can still find the log |
| A lower layer's error crosses into a higher one | Wrap with context, keep the cause | The log keeps the chain; the caller sees the right abstraction |
| A failure is part of normal flow and frequent (parsing user input) | Return a result or error value instead of throwing | Cheaper and explicit at the call site |
| Ignoring an error is truly correct (best-effort cache warm-up) | Catch the narrowest type, comment `allow-swallow: <reason>`, count it in metrics | The intent is reviewable and the scanner accepts it |

## Examples

### Errors mapped to Problem Details at one boundary (Python)

```python
import json
import logging
import uuid

log = logging.getLogger("orders")


class DomainError(Exception):
    """Expected failures the client can act on. Each subclass is one documented problem type."""
    type_uri = "about:blank"
    title = "Bad Request"
    status = 400

    def __init__(self, detail: str, **extensions):
        super().__init__(detail)
        self.detail = detail
        self.extensions = extensions


class OrderNotFound(DomainError):
    type_uri = "https://errors.example.com/orders/not-found"
    title = "Order not found"
    status = 404


class OutOfStock(DomainError):
    type_uri = "https://errors.example.com/orders/out-of-stock"
    title = "Item out of stock"
    status = 409


def to_problem(exc: Exception, instance: str) -> tuple[int, dict]:
    """The one place that turns exceptions into RFC 9457 responses."""
    if isinstance(exc, DomainError):
        body = {"type": exc.type_uri, "title": exc.title, "status": exc.status,
                "detail": exc.detail, "instance": instance, **exc.extensions}
        return exc.status, body
    log.error("unhandled error at %s", instance, exc_info=exc)  # full cause in the log only
    return 500, {"type": "about:blank", "title": "Internal Server Error", "status": 500, "instance": instance}


def handle(action) -> tuple[int, str, str]:
    instance = f"urn:uuid:{uuid.uuid4()}"
    try:
        return 200, "application/json", json.dumps(action())
    except Exception as exc:  # boundary: every exception ends here, none is swallowed
        status, body = to_problem(exc, instance)
        return status, "application/problem+json", json.dumps(body)
```

Raising `OutOfStock("Only 2 left.", available=2)` produces:

```text
409 application/problem+json {"type": "https://errors.example.com/orders/out-of-stock", "title": "Item out of stock", "status": 409, "detail": "Only 2 left.", "instance": "urn:uuid:...", "available": 2}
```

and a `KeyError` produces a 500 with `about:blank`, `Internal Server Error` and the `instance` id,
nothing else. All three responses pass `error_contract.py problems`.

### Wrapping with context and matching the cause (Go)

```go
var ErrNotFound = errors.New("not found")

func (s store) find(id string) (string, error) {
	row, ok := s.rows[id]
	if !ok {
		return "", fmt.Errorf("order %s: %w", id, ErrNotFound) // add context, keep the cause
	}
	return row, nil
}

func status(err error) int {
	switch {
	case err == nil:
		return 200
	case errors.Is(err, ErrNotFound): // matches through any number of %w wraps
		return 404
	default:
		return 500
	}
}
// find("2") returns "order 2: not found", and status maps it to 404.
```

In ASP.NET Core, `builder.Services.AddProblemDetails()` together with exception-handling
middleware produces Problem Details responses for unhandled exceptions; map your own exception
types to problem types in the same place.

### Checking responses and source

```text
$ python3 scripts/error_contract.py problems assets/examples/problems-violations.yaml
FAIL: 1 of 4 samples conform to RFC 9457 (5 fail, 2 warn)
[FAIL] body: not even JSON: body is not valid JSON: Expecting value
[FAIL] leak: plain JSON media type and a leaked stack trace: 'detail' contains a .NET stack frame; ...
[FAIL] media-type: plain JSON media type and a leaked stack trace: Content-Type is 'application/json'; use application/problem+json
[FAIL] member-type: status in the body disagrees with the response: 'status' must be a JSON number (integer), got "422"; ...
[FAIL] uri-reference: status in the body disagrees with the response: 'instance' is not a valid URI reference: '/orders/new attempt'
[WARN] about-blank-title: about:blank with a custom title and short extension names: ...
[WARN] extension-name: about:blank with a custom title and short extension names: extension member 'id': ...

$ python3 scripts/error_contract.py scan assets/examples/swallow-sample
FAIL: 7 swallowed exception(s), 2 warning(s) in 6 file(s); 2 allowed by 'allow-swallow'
[FAIL] empty-catch: dotnet/Notifier.cs:7: catch (Exception) { }
[FAIL] empty-err-check: go/store.go:7: if err != nil {
[WARN] discarded-error: go/store.go:10: _ = closeErr
[FAIL] empty-catch: java/Importer.java:9: } catch (IOException e) {
[FAIL] empty-catch: php/Mailer.php:9: } catch (TransportException $e) {
[FAIL] except-pass: python/sync.py:8: except Exception:
[WARN] bare-except: python/sync.py:24: except:
[FAIL] empty-catch: ts/checkout.ts:4: } catch {
[FAIL] promise-swallow: ts/checkout.ts:7: track("checkout").catch(() => {});
[ALLOWED] empty-catch: dotnet/Notifier.cs:6: catch (SmtpException ex) when (ex.StatusCode == 450) { /* allow-swallow: retried by the outbox */ }
[ALLOWED] except-pass: python/sync.py:17: except KeyError:  # allow-swallow: warm-up is best effort; misses are loaded on demand
```

## Patterns and anti-patterns

```text
✅ Do: Content-Type: application/problem+json with type, title, status, detail, instance.
❌ Don't: {"error": true, "message": "..."} with 200 OK; clients and tools cannot tell it failed.

✅ Do: clients branch on the problem "type" URI.
❌ Don't: clients parse "detail" text; any wording change breaks them.

✅ Do: raise OrderLookupFailed("order 42") from exc — context plus the original cause.
❌ Don't: raise OrderLookupFailed(str(exc)) — the stack and type of the cause are lost.

✅ Do: catch the narrowest type where you can recover; let the rest reach the boundary.
❌ Don't: catch (Exception) { } — the bug becomes a wrong answer later, far from its cause.

✅ Do: return an instance id and log the stack trace under it.
❌ Don't: put exception messages, SQL or file paths in "detail".
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `error-contract` problems | `python3 scripts/error_contract.py problems samples.yaml [--require MEMBER] [--json]` | Each captured response uses `application/problem+json`, a JSON object with correctly typed standard members, a `status` that matches the HTTP status, valid URI references, conventional extension names, no stack traces or database error codes, and your required members | That every endpoint is covered (only captured samples are checked); that titles and details are helpful; XML problem details |
| `error-contract` scan | `python3 scripts/error_contract.py scan src/ [--marker TEXT] [--json]` | No empty catch/except/err-check blocks and no no-op promise catches, except those marked with the reason marker | Handlers that log and continue, return defaults or rethrow less specific errors; patterns hidden from regex (macros, raw strings, regex literals); Go errors dropped with `v, _ :=` |

Exit codes: 0 pass, 1 a FAIL finding, 2 invalid input. Capture samples in integration tests and
run both modes in CI.

## Checklist

- [ ] Every expected failure has a documented problem type URI, title and status code.
- [ ] One boundary maps errors to responses; no endpoint builds its own error body.
- [ ] `error_contract.py problems` passes on samples captured from real responses.
- [ ] 500 responses carry an `instance` (or trace id) and no internals.
- [ ] Translated errors keep their cause (`from`, `cause`, `%w`).
- [ ] `error_contract.py scan` passes; every `allow-swallow` comment states a reason.
- [ ] Clients branch on `type`, and the client SDK ignores unknown extension members.

## Sharp edges

- **Framework defaults differ** — some frameworks already emit Problem Details for some errors
  (ASP.NET Core with `AddProblemDetails`); others return HTML error pages for 404 and 405 from
  the router. Capture samples for routing errors and unsupported media types, not only your own.
- **`status` as a string** — serializers sometimes emit `"status": "404"`. RFC 9457 says
  consumers MUST ignore a member with the wrong type, so the client sees no status at all.
- **`about:blank` with a custom title** — RFC 9457 asks for the status phrase as the title in
  that case. A custom title means the problem has its own meaning: give it a type URI.
- **Validation errors** — return all field errors at once in an extension member (for example a
  list of JSON Pointers and messages), not one per request.
- **Errors after the response started** — once a streaming body began, the status code cannot
  change; validate before you start writing.
- **Catch-all in background jobs** — a job loop that catches everything to "keep running" must
  log, count and move the message aside (dead-letter), or failures vanish.

## Related skills

- `request-pipeline-middleware` — placing the exception boundary outermost.
- `api-evolution` — evolving problem types without breaking clients.
- `resilience-patterns` — which errors are transient and worth a retry.
- `observability-engineering` — correlating `instance` ids with logs and traces.
- `api-design` — status codes and resource design (original skill).

## Reference files

| File | Read it when |
|---|---|
| [references/problem-details.md](references/problem-details.md) | You define problem types, choose status codes, or need the member rules in one place |
| [assets/examples/problems-conforming.yaml](assets/examples/problems-conforming.yaml) | You capture samples for the checker |

## Sources

- [RFC 9457, Problem Details for HTTP APIs](https://rfc-editor.org/rfc/rfc9457.html) — members and JSON types, `application/problem+json`, status must match the response, title stable except localization, `about:blank` title is the status phrase, consumers ignore unknown extensions and wrong-typed members, extension name guidance, not a debugging tool, obsoletes RFC 7807.
- [IANA, HTTP Status Code Registry](https://www.iana.org/assignments/http-status-codes?web=1) — the status phrases used for the `about:blank` title check.
- [MITRE, CWE-1069: Empty Exception Block](https://cwe.mitre.org/data/definitions/1069.html) — an exception handling block that contains no code is a weakness; its example is an empty catch with the comment "this can never happen".
