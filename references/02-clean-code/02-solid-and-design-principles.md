---
title: SOLID and Design Principles, With Their Limits
folder: 02-clean-code
order: 2
sources_verified: 2026-12-14
---

# SOLID and Design Principles, With Their Limits

SOLID names five forces that make code hard to change; applied as rules instead of forces they produce indirection nobody asked for.

> **The principle I use here.** Gather what changes together and separate what changes for different reasons. That is most of SOLID in one sentence. See [Contracts, invariants and state transitions](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/03-contracts-invariants-and-state-transitions.md).

## The five, and what each one is actually protecting

| Principle | The force it names | The smell when violated |
|---|---|---|
| Single Responsibility | One reason to change per module | A class edited by four teams for four reasons |
| Open/Closed | Extend behaviour without editing stable code | Every new case edits a growing `switch` |
| Liskov Substitution | Subtypes honour the contract of the base type | An override that throws `NotSupportedException` |
| Interface Segregation | Clients depend only on what they use | A 40-method interface where each caller uses three |
| Dependency Inversion | Policy does not depend on mechanism | Business rules importing the ORM or HTTP client |

The definitions are standard and widely documented (see the [SOLID overview](https://en.wikipedia.org/wiki/SOLID)); the design reasoning behind them is in Martin's *Clean Architecture*, and the inversion half is the one that matters most for the rest of this handbook, because it is what makes [../03-clean-architecture/](../03-clean-architecture/00-index.md) possible.

## Where the principles mislead

**SRP is not "one method per class".** The principle is about reasons to change, and the reason is almost always a person or a group asking for the change, not a code shape. Martin's own description of the principle in [The Clean Architecture](https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html) is in those terms: gather together the things that change for the same reasons and separate those that change for different reasons. Splitting a cohesive class into five anemic ones creates coupling through callers instead of removing it.

**OCP is not "never edit code".** Extension points cost indirection. The advice this handbook gives is to make the parts you know will vary extensible and to let stable code be edited; a codebase with a plugin seam at every join is harder to read than one with a `switch`. That is judgement, not a rule the sources state.

**DIP is not "everything behind an interface".** An interface with exactly one implementation and no test seam adds a file and removes nothing. That last sentence is design judgement, not a quoted rule: no source here states it, and it is the position this handbook takes. Introduce the abstraction at the boundary that actually varies (database, clock, payment provider, message bus), which is the same rule as [../04-dependency-injection/03-composition-root-and-wiring.md](../04-dependency-injection/03-composition-root-and-wiring.md).

**LSP is about contracts, not inheritance trees.** If a subtype cannot honour the documented preconditions, postconditions and invariants, the hierarchy is wrong. This is also why "prefer composition over inheritance" keeps reappearing: composition does not promise substitutability, so it cannot break it.

## Principles that matter as much as SOLID and get less airtime

- **Cohesion over count.** A module with one job and a clear name beats five modules with vague ones.
- **Explicit dependencies.** Everything a unit needs arrives as an argument or a constructor parameter. Ambient state is untestable state.
- **Law of Demeter, applied loosely.** `order.customer().address().city()` couples you to three shapes. A single derived property on the right object removes the chain.
- **Tell, don't ask.** Move behaviour next to the data it needs, or the data will leak out and the logic will scatter.
- **Fail fast at the boundary, be tolerant inside.** Validate untrusted input once, then let internal code assume its invariants. Half-validated data in the middle of the system is where most "impossible" bugs live.

## A review heuristic

For each module under review, ask three questions:

1. What reason would make me change this file? If the answer is more than one, is the second reason a different stakeholder?
2. If I replaced the database or the message broker tomorrow, how many files change? Anything outside the adapter layer is a boundary leak.
3. Which of these abstractions exists only to satisfy a principle? Delete it and see whether the tests still pass.

The last question is the useful one. Principles are heuristics for people, and the codebase is judged by change cost, not by how faithfully it illustrates a book.

## Sources

- [SOLID](https://en.wikipedia.org/wiki/SOLID), Wikipedia. Supports: standard definitions of the five principles.
- [The Clean Architecture](https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html), Robert C. Martin. Supports: the principle stated as gathering what changes for the same reasons, and the dependency rule.
- *Clean Architecture: A Craftsman's Guide to Software Structure and Design*, Robert C. Martin, Prentice Hall, 2017. Book, cited by title.
- *Agile Software Development, Principles, Patterns, and Practices*, Robert C. Martin. Book, cited by title.
- [Architectural principles](https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/architectural-principles), Microsoft Learn. Supports: separation of concerns, explicit dependencies and boundary guidance in .NET.

## Related

- [01-naming-functions-and-readability.md](01-naming-functions-and-readability.md)
- [../03-clean-architecture/01-the-dependency-rule-and-layers.md](../03-clean-architecture/01-the-dependency-rule-and-layers.md)
- [../04-dependency-injection/01-inversion-of-control-and-di-basics.md](../04-dependency-injection/01-inversion-of-control-and-di-basics.md)

## Related skills

- [`code-quality`](../../skills/software-engineering/code-quality/SKILL.md)
- [`design-patterns`](../../skills/software-design/design-patterns/SKILL.md)
- [`architecture-patterns`](../../skills/software-design/architecture-patterns/SKILL.md)
- [`clean-architecture`](../../skills/software-design/clean-architecture/SKILL.md)
