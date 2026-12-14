---
title: Testing Strategy and Test Design
folder: 02-clean-code
order: 4
sources_verified: 2026-12-14
---

# Testing Strategy and Test Design

Tests are a portfolio: cheap fast tests for logic, fewer integration tests for contracts, and a thin layer of end-to-end tests for journeys. Coverage is a symptom; the question is which failure each test would catch.

> **The principle I use here.** Test the failure path, not the happy path. A suite that only proves success proves very little. See [System-level verification](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/04-system-level-verification.md).

## The pyramid, and its honest limits

Fowler's [Test Pyramid](https://martinfowler.com/bliki/TestPyramid.html) is the standard shorthand: many unit tests, fewer service or integration tests, very few UI tests. Its value is economic, since a unit test that runs in milliseconds can be run thousands of times a day while an end-to-end test costs minutes and flakes.

Two documented corrections matter:

- Google's engineering practice distinguishes **test size** (small, medium, large, defined by resource use such as network, disk and threads) from **test scope**, which is what the test verifies. Size is what makes a suite fast and stable; scope is what makes it meaningful. A large-scope test can still be small if it uses fakes.
- Alternative shapes (the testing trophy and the honeycomb are the ones usually named) put more weight on integration tests, on the argument that in many systems the risk lives in wiring, serialization and SQL rather than in branching logic. Which shape fits is a judgement about your own defect history rather than something the sources settle.

## Naming tests so failures explain themselves

Use Given/When/Then to structure the name and the body ([Fowler](https://martinfowler.com/bliki/GivenWhenThen.html)):

```
given_anOrderAlreadyPaid_when_paymentCallbackArrives_then_noSecondChargeIsPosted
```

A failing test should tell you the broken rule without opening the file. That is also the difference between a test suite that guides refactoring and one that merely reports red.

## Test doubles, chosen deliberately

The stub, fake and mock vocabulary below is the one Meszaros uses, as Fowler sets it out in "Mocks Aren't Stubs"; that article is the readable account this table follows.

| Double | Use when | Risk |
|---|---|---|
| Stub | You need a canned response | Hides contract drift |
| Fake | You need working behaviour (in-memory repo, fake clock) | Diverges from the real implementation |
| Mock | You need to assert an interaction happened | Couples tests to implementation |
| Real dependency | The contract itself is under test | Slow, needs infrastructure |

The rule that keeps suites healthy: fake your own boundaries, never fake the thing you are integrating with in the test that is supposed to prove the integration. Contract tests exist for that gap; [Pact](https://docs.pact.io/) documents the consumer-driven approach.

## Time, randomness and data

Three sources of flakiness account for most unstable suites:

- **Wall clock.** Inject a clock. Tests that sleep are tests that fail on loaded CI machines.
- **Randomness and UUIDs.** Inject an ID generator, or assert shape rather than value.
- **Shared state.** Each test owns its data, including tenant, or the suite becomes order-dependent. In multi-tenant systems this is also a leak risk: a test that writes to a shared tenant can be seen by another run. See [../11-saas-architecture/01-tenancy-models-and-isolation.md](../11-saas-architecture/01-tenancy-models-and-isolation.md).

Property-based testing complements example tests for invariants: state the property (totals never go negative, sum of entries equals balance) and let the framework generate cases. [Hypothesis](https://hypothesis.readthedocs.io/) documents the approach for Python and the same model exists in most ecosystems.

## What to test, in priority order

1. **Invariants and money.** Anything where a wrong result is expensive or irreversible.
2. **Boundaries.** Serialization, auth decisions, idempotency keys, retry behaviour.
3. **Failure paths.** Timeout, partial failure, duplicate delivery, out-of-order events.
4. **Happy-path journeys**, thinly, to prove the wiring.
5. **Rendering and accessibility** where the interface carries risk.

Coverage percentages belong at the bottom of this list. A module at 95 percent coverage with no failure-path tests is less safe than one at 70 percent that tests its error branches.

## Suite health metrics worth tracking

- Duration of the fast suite (target: developers run it before every commit).
- Flake rate: percentage of runs with at least one non-deterministic failure.
- Time from defect report to a failing test.
- Escaped defects per release, by area, to rebalance the portfolio.

## Sources

- [Test Pyramid](https://martinfowler.com/bliki/TestPyramid.html), Martin Fowler. Supports: many more low-level tests than high-level ones.
- [Test Sizes](https://testing.googleblog.com/2010/12/test-sizes.html), Google Testing Blog, read 2026-12-14. Supports: small, medium and large tests distinguished by resource access such as network, database, file system and threads.
- [Mocks Aren't Stubs](https://martinfowler.com/articles/mocksArentStubs.html), Martin Fowler, read 2026-12-14. Supports: the stub, fake, mock and dummy vocabulary, following Meszaros, and the distinction between state and interaction verification.
- [Given When Then](https://martinfowler.com/bliki/GivenWhenThen.html), Martin Fowler. Supports: Given/When/Then as the structure of a test.
- [Pact documentation](https://docs.pact.io/), Pact Foundation. Supports: consumer-driven contract testing.
- [Hypothesis documentation](https://hypothesis.readthedocs.io/), property-based testing. Supports: property-based testing with generated examples.
- *xUnit Test Patterns*, Gerard Meszaros, Addison-Wesley, 2007. Book, cited by title: test double taxonomy.
- *Software Engineering at Google*, Winters, Manshreck and Wright, O'Reilly, 2020. Book, cited by title: test size versus scope.
- *Release It!*, Michael T. Nygard, 2nd edition, Pragmatic Bookshelf, 2018. Book, cited by title: failure-path testing.

## Related

- [03-refactoring-and-legacy-safety.md](03-refactoring-and-legacy-safety.md)
- [05-engineering-workflow-and-delivery-hygiene.md](05-engineering-workflow-and-delivery-hygiene.md)
- [../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md](../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md)

## Related skills

- [`testing-strategies`](../../skills/software-engineering/testing-strategies/SKILL.md)
- [`test-architecture`](../../skills/software-engineering/test-architecture/SKILL.md)
- [`foundry-evaluation`](../../skills/cloud/microsoft/microsoft-foundry/foundry-evaluation/SKILL.md)
