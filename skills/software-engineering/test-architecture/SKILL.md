---
name: test-architecture
description: >-
  Shapes a test suite that gives fast, trustworthy feedback: the test pyramid and testing trophy as
  cost/confidence trade-offs, hermetic tests with injected clocks and dependencies, test data
  builders, consumer-driven contract tests between services, quarantining and fixing flaky tests,
  and coverage gates on changed lines instead of global percentages, with deterministic tools that
  find flaky tests across repeated JUnit XML runs and compute diff coverage from a Cobertura report
  and a unified diff. Use when the user asks how to structure tests, why CI is flaky, "test
  pyramid", "testing trophy", contract tests, Pact, test fixtures or builders, hermetic tests,
  slow test suites, JUnit XML, Cobertura, diff coverage or coverage gates on pull requests.
license: MIT
metadata:
  category: software-engineering
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "testing, test pyramid, testing trophy, flaky tests, hermetic tests, contract tests, test data builders, junit xml, cobertura, diff coverage"
---

# Test Architecture

A good test suite is a feedback system: it tells you within minutes, on every change, whether the
change broke something that matters, and it is believed when it says so. That requires most
checks to be fast and deterministic, a few broad tests where the risk is in the wiring, explicit
contracts at service boundaries, test data that states intent, zero tolerance for flaky tests, and
coverage gates on the code a change touches. Suite shape (pyramid, trophy) is a means to that end,
not a rule to obey.

## When to use

- Designing the test strategy for a new service, or restructuring a slow or flaky suite.
- Deciding where a new test belongs (unit, integration, contract, end-to-end).
- Introducing tests between services owned by different teams.
- Setting CI gates: flaky-test budgets, coverage on pull requests, test time budgets.

## When not to use

- How to write unit tests, TDD and framework basics: use `testing-strategies`.
- Fault injection and chaos experiments in running systems: use `resilience-testing`.
- Load, latency and capacity tests: use `performance-engineering`.
- Code quality metrics beyond tests: use `code-health-metrics`.

## Core principles

1. **Optimise for confidence per minute.** Each test costs writing, running and maintenance time.
   Push a check down to the cheapest level that can catch the bug; keep broad tests for what only
   they can catch (wiring, configuration, real protocols).
2. **Pyramid or trophy is a local choice.** The practical test pyramid says write lots of small,
   fast unit tests and fewer high-level ones; the testing trophy, from the JavaScript world, echoes
   "mostly integration" because tests that resemble real use give more confidence. Pick by where
   your bugs come from, and measure.
3. **Hermetic by default.** A test controls every input: time, randomness, network, file system,
   environment, data. Inject a clock and a random source; start dependencies per test run
   (in-memory fakes or containers); never depend on shared staging data.
4. **Flaky tests are bugs.** A test that passes and fails on the same code destroys trust in the
   whole suite. Measure flakiness across reruns, quarantine with an owner and a deadline, and fix
   the cause (usually time, ordering, shared state or sleeps).
5. **Contracts at boundaries.** Between services, replace "end-to-end everything" with
   consumer-driven contract tests: consumers state what they rely on, the provider's build verifies
   it. Keep a thin layer of end-to-end tests for critical journeys.
6. **Test data states intent.** Builders with valid defaults make each test show only what matters
   to it; shared mutable fixtures make tests depend on each other.
7. **Gate the change, not the history.** A global coverage percentage rewards testing old easy
   code; a diff-coverage gate asks whether *this* change is tested. Coverage proves execution,
   not correct assertions.

## Workflow

1. **Map risks to levels.** For each component list what can break (logic, mapping, SQL, wiring,
   protocol, UI flow) and the cheapest level that catches it. That map is your suite shape.
2. **Make tests hermetic.** Replace `now()`, random, network and shared data with injected
   collaborators; run databases and brokers per test run. See
   [references/flakiness.md](references/flakiness.md) for causes and fixes.
3. **Add builders** for the main aggregates (valid defaults, fluent overrides) and delete shared
   fixture files as tests migrate.
4. **Introduce contract tests** at each service boundary owned by another team; run provider
   verification in the provider's CI and block on it.
5. **Measure flakiness.** Run the suite several times on the same commit (or collect the last N
   main-branch runs) as JUnit XML, then
   `python3 scripts/flaky_report.py runs/*.xml --max-flaky 0`
   (or `wa check run test-architecture flaky-report -- runs/*.xml`). Quarantine and fix what it lists.
6. **Gate coverage on the diff.** In pull requests, produce Cobertura XML and the branch diff, then
   `python3 scripts/diff_coverage.py coverage.xml change.diff --min 80 --require 'src/*'`.
7. **Watch speed.** Use the slowest-tests list from `flaky_report.py` to keep the pre-merge suite
   within its time budget; move slow broad tests to a later stage rather than deleting coverage.

## Decision guide

| If… | Prefer… | Because… |
|---|---|---|
| Logic with many cases (pricing, rules, parsing) | Unit tests, table-driven | Cheapest and most precise failure |
| The risk is in SQL, mapping or framework wiring | Integration tests against a real instance in a container | Fakes do not reproduce the real engine's behaviour |
| Two services owned by different teams | Consumer-driven contract tests (Pact or equivalent) plus few end-to-end tests | Catches breaking changes in the provider's build, without a shared environment |
| UI components with behaviour | Tests through the rendered component as a user would use it | Tests that resemble usage give more confidence (testing trophy) |
| A test uses the current time or random values | Inject a clock and a seeded source | Removes the most common flakiness causes |
| A test is flaky and blocks merges | Quarantine with owner and deadline, then fix the cause | Retries hide real race conditions and train people to ignore red |
| Global coverage is the only gate | Diff coverage on changed lines | Measures the change under review |
| A dependency has an official fake (in-memory, emulator) | Use it in unit and integration tests | Fakes maintained by the owning team drift less than hand-written mocks |

## Examples

### Test data builder (Python and TypeScript)

```python
@dataclass(frozen=True)
class OrderBuilder:
    customer_id: str = "cust-1"
    currency: str = "EUR"
    lines: tuple = ((Decimal("10.00"), 1),)
    coupon: Optional[str] = None

    def with_coupon(self, code): return replace(self, coupon=code)
    def with_line(self, price, qty): return replace(self, lines=self.lines + ((Decimal(price), qty),))
    def build(self): return Order(self.customer_id, self.currency, self.lines, self.coupon)

def test_half_coupon_halves_total():
    order = OrderBuilder().with_line("5.00", 2).with_coupon("HALF").build()
    assert total(order) == Decimal("10.00")
```

```typescript
const anOrder = (overrides: Partial<Order> = {}): Order => ({
  customerId: "cust-1", currency: "EUR", lines: [[1000, 1]], ...overrides,
});
console.assert(total(anOrder({ coupon: "HALF", lines: [[500, 2]] })) === 500);
```

### A hermetic time-dependent test (Python)

```python
def is_expired(created_at: datetime, now: datetime, ttl=timedelta(days=1)) -> bool:
    return now >= created_at + ttl          # time is an argument, not datetime.now()

def test_expires_after_one_day():
    created = datetime(2026, 1, 1, 23, 59, tzinfo=timezone.utc)
    assert not is_expired(created, now=created + timedelta(hours=23))
    assert is_expired(created, now=created + timedelta(days=1))
```

This is the fix for `cart.ClockTest::expires_at_midnight` in the flaky-report example below.

### Consumer-driven contract, provider side (Python)

```python
CONTRACT = {"consumer": "checkout-web", "provider": "pricing-api", "interactions": [
    {"request": {"method": "GET", "path": "/prices/sku-1"},
     "response": {"status": 200, "body_fields": {"sku": str, "amount_minor": int, "currency": str}}},
    {"request": {"method": "GET", "path": "/prices/unknown"},
     "response": {"status": 404, "body_fields": {}}},
]}

def verify(contract, handler):
    failures = []
    for i in contract["interactions"]:
        status, body = handler(i["request"]["method"], i["request"]["path"])
        if status != i["response"]["status"]:
            failures.append(f"{i['request']['path']}: status {status}")
        for name, kind in i["response"]["body_fields"].items():   # extra provider fields are fine
            if not isinstance(body.get(name), kind):
                failures.append(f"{i['request']['path']}: field {name} missing or not {kind.__name__}")
    return failures
```

Run against the provider's real handler, it prints `contract satisfied`; renaming `amount_minor`
fails the provider's build before any consumer breaks. Pact does this with generated contract
files and a broker; the principle is the same.

### Finding flaky tests across runs

```text
$ python3 scripts/flaky_report.py assets/examples/junit-run1.xml assets/examples/junit-run2.xml assets/examples/junit-run3.xml
FAIL: 3 flaky tests across 3 runs (limit 0), 0 consistently failing, 6 tests
flaky (passed and failed on the same code):
  cart.ClockTest::expires_at_midnight: failed 2/3 (67%)
  cart.PricingTest::rounds_half_even: failed 1/3 (33%)
  orders.CheckoutApiIT::returns_201_for_valid_cart: failed 1/3 (33%)
slowest (mean seconds over executed attempts, top 5):
     3.433s  max 5.000s  orders.CheckoutApiIT::returns_201_for_valid_cart
     1.300s  max 1.400s  orders.RepositoryIT::saves_and_loads_order
     0.004s  max 0.005s  cart.PricingTest::applies_percentage_discount
     0.003s  max 0.003s  cart.PricingTest::rounds_half_even
     0.002s  max 0.002s  cart.ClockTest::expires_at_midnight
```

A `<failure>` or `<error>` child marks a failed attempt, `<skipped>` a skipped one, and `time` is
in seconds. A test that fails in every run is listed as consistently failing, not flaky.

### Coverage of the change, not the codebase

```text
$ python3 scripts/diff_coverage.py assets/examples/coverage-pricing.xml assets/examples/change-pricing.diff
FAIL: diff coverage 77.8% (7/9 changed lines, minimum 80%)
  app/pricing.py: 4/5 (80.0%) uncovered: 10
  app/shipping.py: 3/4 (75.0%) uncovered: 5
  app/refunds.py: not in coverage report (2 added lines not measured)
```

Line 10 is the `raise ValueError("unknown coupon")` branch that no test reaches. `refunds.py` was
never imported, so coverage tools do not list it; `--require 'app/*.py'` counts its lines as
uncovered and the result drops to 63.6%.

## Patterns and anti-patterns

```text
✅ Do: inject a clock, a random source and dependency clients into the code under test.
❌ Don't: datetime.now(), sleep(2) and a shared staging database inside tests.

✅ Do: builders with valid defaults; each test overrides only what it asserts on.
❌ Don't: one giant shared fixture file that every test mutates.

✅ Do: provider verification of consumer contracts in the provider's CI, blocking merges.
❌ Don't: an end-to-end environment as the only place where service integration is tested.

✅ Do: quarantine a flaky test with an owner and a deadline, then fix the cause.
❌ Don't: blanket automatic retries that turn real races into green builds.

✅ Do: a diff-coverage gate on pull requests, plus review of what the tests assert.
❌ Don't: a global 90% target that invites assertion-free tests of trivial code.
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| `flaky-report` | `python3 scripts/flaky_report.py RUN1.xml RUN2.xml ... [--max-flaky N] [--top N] [--json]` | Which tests both passed and failed across the given runs, their failure rates, which fail consistently, and the slowest tests by mean time | That a test passing in every run is not flaky (more runs raise confidence, never to certainty), or why a test is flaky |
| `diff-coverage` | `python3 scripts/diff_coverage.py COVERAGE.xml CHANGE.diff [--min PCT] [--require GLOB] [--json]` | The share of added executable lines that the tests executed, per file with uncovered line numbers, against your minimum | That the executed lines are asserted on, branch coverage, coverage of deleted or moved behaviour, or that the report and the diff are from the same commit |

Exit codes: 0 pass, 1 gate failed (too many flaky tests, diff coverage under the minimum),
2 invalid input (unreadable file, not JUnit XML, not Cobertura, not a unified diff).

## Checklist

- [ ] Each component has a written risk-to-test-level map; broad tests exist only where needed.
- [ ] No test reads the wall clock, unseeded randomness, the network or shared environments.
- [ ] Main aggregates have test data builders; shared mutable fixtures are gone.
- [ ] Every cross-team service boundary has consumer contracts verified in the provider's CI.
- [ ] `flaky_report.py` runs on repeated runs with `--max-flaky 0`; quarantined tests have owners and dates.
- [ ] Pull requests run `diff_coverage.py` with an agreed `--min` and `--require` for source paths.
- [ ] The pre-merge suite meets its time budget; the slowest tests are reviewed regularly.

## Sharp edges

- **Retries hide races** — symptom: green builds, production bugs that "never reproduce". Cause:
  automatic test retries. Fix: record every attempt in JUnit XML and feed them to `flaky_report.py`.
- **Same name, different tests** — symptom: flaky counts that make no sense. Cause: parameterised
  tests reported with the same name. Fix: include the parameters in the test name.
- **Coverage from a different commit** — symptom: uncovered lines that tests clearly reach. Cause:
  the report was generated before a rebase. Fix: generate coverage and diff in the same job.
- **Path mismatch** — symptom: every file "not in coverage report". Cause: report paths relative to
  another root. Fix: configure the report's source root, or check the paths printed by the tool.
- **Mocks that drift** — symptom: unit tests pass, integration fails. Cause: hand-written mocks of
  services you do not own. Fix: contract tests, or fakes maintained by the owning team.
- **Order-dependent tests** — symptom: failures only when run in parallel or in another order.
  Cause: shared state. Fix: per-test data and random test order in CI.

## Related skills

- `testing-strategies` — unit, integration, E2E and TDD basics (original skill).
- `resilience-testing` — fault injection in running systems.
- `performance-engineering` — load and latency testing.
- `code-health-metrics` — metrics beyond tests.
- `devops-cicd` — where these gates run in the pipeline (original skill).
- `software-lifecycle` — the verification gate and the evidence a release needs.

## Reference files

| File | Read it when |
|---|---|
| [references/flakiness.md](references/flakiness.md) | You diagnose a flaky test or set up quarantine and rerun policy |
| [assets/examples/junit-run2.xml](assets/examples/junit-run2.xml) | You check which JUnit XML elements the flaky report reads |
| [assets/examples/coverage-pricing.xml](assets/examples/coverage-pricing.xml) | You check the Cobertura shape the diff-coverage tool reads |

## Sources

- [Martin Fowler / Ham Vocke, The Practical Test Pyramid](https://martinfowler.com/articles/practical-test-pyramid.html) — lots of small fast unit tests, fewer high-level tests, push tests down, consumer-driven contracts with Pact, the pyramid as a simplification.
- [Kent C. Dodds, The Testing Trophy and Testing Classifications](https://kentcdodds.com/blog/the-testing-trophy-and-testing-classifications) — static, unit, integration and end-to-end layers; return on investment in confidence; tests that resemble usage.
- [Software Engineering at Google, Chapter 14: Larger Testing](https://abseil.io/resources/swe-book/html/ch14.html) — hermetic SUTs reduce flakiness, eliminating flakiness is a priority, test doubles drift, owner-provided fakes, consumer-driven contracts.
- [testmoapp/junitxml, JUnit XML format](https://github.com/testmoapp/junitxml) — `testsuites`/`testsuite` roots, `testcase` attributes, `failure`, `error`, `skipped`, time in seconds.
- [coverage.py XML reporter source](https://fuchsia.googlesource.com/third_party/github.com/nedbat/coveragepy/+/683fa89c06ee70b70e5f32aa41932d50c65c0335/coverage/xmlreport.py) — Cobertura output based on coverage-04.dtd: `class` `filename` relative to a source root, `line` `number` and `hits`.
