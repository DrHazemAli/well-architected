---
title: Refactoring and Legacy Safety
folder: 02-clean-code
order: 3
sources_verified: 2026-12-14
---

# Refactoring and Legacy Safety

Refactoring is a behaviour-preserving change made safe by tests and small steps; legacy work is refactoring where the tests do not exist yet, so the first job is to create evidence.

> **The principle I use here.** Refactoring is only safe when behaviour is verified before and after. Otherwise it is a rewrite with a nicer name. See [Verification-dominant engineering](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/02-verification-dominant-engineering.md).

## The definition worth keeping

Fowler's *Refactoring* defines refactoring as a change to internal structure that does not change observable behaviour, and insists on the two hats: either you change structure or you change behaviour, never both in one step. That discipline is what makes a large change reviewable, and it is why "refactor" used as a synonym for "rewrite while fixing bugs" destroys trust in the word.

The practical loop:

1. Pin the current behaviour with tests, even if the behaviour is ugly.
2. Make one small structural change.
3. Run the tests.
4. Commit.
5. Repeat.

If step 1 is impossible because the code has no seams, you are in legacy territory.

## Legacy code is a testing problem

The working definition used here is that legacy code is code without tests, and the useful move is to find a seam: a place where you can change behaviour without editing in place, such as extracting an interface, injecting a clock, or wrapping a static call. *Working Effectively with Legacy Code* is further reading for the technique. Characterization tests are the tool: write a test that asserts what the code does now, warts included, so a later change that alters behaviour fails loudly.

For systems with no tests at all, the order that works is:

1. **Find the observable surface.** HTTP endpoints, message handlers, batch jobs, database effects.
2. **Write end-to-end characterization tests against that surface** with recorded inputs and outputs. These are slow but they are the only evidence available.
3. **Introduce seams inward from the surface**, one dependency at a time (clock, HTTP client, repository), replacing the slow test with a faster one as you go.
4. **Keep a golden dataset** of production-shaped inputs, scrubbed of personal data, so tests exercise real distributions rather than three hand-written cases.

## Changing behaviour safely in production

Structure and behaviour are not the only axes. You also need to change what the system does without a big-bang release:

- **Feature toggles** decouple deploy from release, so new code can ship dark and be enabled per tenant or per cohort. Hodgson's [feature toggle article](https://martinfowler.com/articles/feature-toggles.html) on martinfowler.com groups them into four usage categories: release, experiment, ops and permissioning toggles, and says a toggle's category should drive how it is managed, because a short-lived release toggle and a long-lived kill switch need different handling. The article also says a toggle should be retired once it is no longer needed, which is the part teams skip.
- **Strangler fig** routes traffic incrementally from old to new implementation, with the old path kept alive until the new one has proven itself ([Fowler](https://martinfowler.com/bliki/StranglerFigApplication.html), [Azure Architecture Center](https://learn.microsoft.com/en-us/azure/architecture/patterns/strangler-fig)).
- **Expand and contract** for schema change: add the new column or field, write both, migrate readers, then remove the old one. Never rename in a single step on a live system.
- **Parallel run** for money or entitlement logic: compute with both implementations, compare, log divergence, and only then trust the new one. This is the same comparison machinery described in [../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md](../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md).

## What to measure

Refactoring without a metric is a hobby. Track:

- Change fail rate and change lead time for the area you are working in (see [05-engineering-workflow-and-delivery-hygiene.md](05-engineering-workflow-and-delivery-hygiene.md)).
- Cyclomatic or cognitive complexity trend per module, used as a conversation starter, not a gate.
- The number of files touched by a typical change in that module. If it grows, coupling is growing.
- Time to first failing test after a defect report: how fast can someone reproduce it?

## Anti-patterns

- A "refactor" branch open for six weeks. Long-lived branches convert refactoring into a merge conflict with production.
- Rewriting the module instead of changing it, with no characterization tests, then discovering the undocumented behaviours in production.
- Toggles with no owner and no expiry date.
- Cleanup deferred forever because "it works". The cost is paid by the next person, at interest.

## Sources

- *Refactoring: Improving the Design of Existing Code*, Martin Fowler, 2nd edition, Addison-Wesley, 2018. Book, cited by title.
- *Working Effectively with Legacy Code*, Michael Feathers, Prentice Hall, 2004. Book, cited by title: legacy definition, seams, characterization tests.
- [Refactoring](https://refactoring.com/), Martin Fowler, read 2026-12-14. Supports: refactoring as a change to internal structure that does not change observable behaviour, made of small behaviour-preserving transformations.
- [Feature Toggles (aka Feature Flags)](https://martinfowler.com/articles/feature-toggles.html), Pete Hodgson on martinfowler.com. Supports: the four toggle categories, category-driven management, and the rule that a toggle should be retired.
- [Strangler Fig Application](https://martinfowler.com/bliki/StranglerFigApplication.html), Martin Fowler; [Strangler fig pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/strangler-fig), Azure Architecture Center. Supports: incremental replacement of a legacy system rather than a rewrite.
- [Continuous Delivery](https://continuousdelivery.com/), Dave Farley and Jez Humble. Supports: expand-and-contract and small-batch change.

## Related

- [04-testing-strategy-and-test-design.md](04-testing-strategy-and-test-design.md)
- [05-engineering-workflow-and-delivery-hygiene.md](05-engineering-workflow-and-delivery-hygiene.md)
- [../06-modular-monolith-blueprint/04-extraction-path-to-services.md](../06-modular-monolith-blueprint/04-extraction-path-to-services.md)

## Related skills

- [`code-quality`](../../skills/software-engineering/code-quality/SKILL.md)
- [`reuse-and-compatibility`](../../skills/software-engineering/reuse-and-compatibility/SKILL.md)
- [`legacy-modernization`](../../skills/enterprise-architecture/legacy-modernization/SKILL.md)
- [`test-architecture`](../../skills/software-engineering/test-architecture/SKILL.md)
