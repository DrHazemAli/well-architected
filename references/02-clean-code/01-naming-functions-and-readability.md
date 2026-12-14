---
title: Naming, Functions and Readability
folder: 02-clean-code
order: 1
sources_verified: 2026-12-14
---

# Naming, Functions and Readability

A reader should be able to predict what a function does from its name and see the whole of it on one screen, because reading code costs far more than writing it.

> **The principle I use here.** A name is a contract. It should reveal the object and the authority the reader has over it. See [Contracts, invariants and state transitions](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/03-contracts-invariants-and-state-transitions.md).

## Names carry the design

Naming advice that survives review comes from the same place as the rules below: the reader's cost. A name like `d` costs every future reader a trip to its definition; `elapsedMs` costs nothing. Language style guides encode the mechanical half of this, and *Clean Code* is listed under further reading for the fuller argument.

Working rules that survive code review:

- **Nouns for values, verbs for actions.** `retryPolicy` and `applyRetryPolicy` are different things and should look different.
- **No noise words.** `data`, `info`, `manager`, `helper`, `util` describe nothing. If a module is called `OrderHelper`, the design has a home it has not admitted.
- **Units in the name when the type does not carry them.** `timeoutMs`, `amountMinorUnits`, `retentionDays`. Currency and time bugs start as unit-free names.
- **Domain vocabulary over technical vocabulary.** If the business says "settlement window", the code says `settlementWindow`, not `processingPeriod`.
- **Consistency beats local elegance.** One term per concept across the codebase, even if a second term is slightly more precise. Language drift is how a domain model splits in two without anyone deciding to split it.

Language style guides give you the mechanical half for free: Google publishes a set of per-language style guides, described on the index page as conventions covering everything from variable casing to exception use, and Microsoft publishes C# coding conventions for .NET. Adopt one and stop arguing.

## Functions: size is a symptom, not the rule

The useful question is not "how many lines" but "how many reasons does a reader have to hold in mind at once". A function that does one thing at one level of abstraction reads as a paragraph; a function that validates, transforms, persists and notifies reads as a scavenger hunt.

Practical checks:

1. **One level of abstraction per function.** Mixing a SQL query with a business rule means the reader switches domains mid-sentence.
2. **Few parameters, and no boolean flags.** A `bool` parameter usually means two functions wearing one name.
3. **Command-query separation.** A function that returns a value should not also change state in a surprising way. `GetOrCreate` is a name that admits it does both; better to have `Get` and `Create`.
4. **No hidden dependencies.** A function that reads a global clock, ambient tenant, or static logger cannot be tested in isolation. Pass it in, per [../04-dependency-injection/](../04-dependency-injection/00-index.md).
5. **Errors are part of the interface.** Decide per boundary whether failure is an exception, a result type or a status, and keep that decision consistent inside the boundary.

## Comments and documentation

Comments explain why, not what. A comment that restates the code is a maintenance liability that will drift out of date. The comments worth keeping are the ones a reader could not reconstruct: a workaround with a ticket reference, a business rule with its regulation, an ordering constraint that looks arbitrary.

Public API documentation is different: it is a contract, and it should state preconditions, failure modes and idempotency, not implementation notes.

## Review checklist

- Can you read the function aloud as a sentence?
- Does any name require the reader to look up a convention?
- Are units and currency explicit?
- Is there a boolean parameter that should be two functions?
- Does the code depend on ambient state that tests will have to fake?
- Do the comments explain why, and are they still true?

## Sources

- *Clean Code: A Handbook of Agile Software Craftsmanship*, Robert C. Martin, Prentice Hall, 2008. Book, cited by title.
- [Google style guides](https://google.github.io/styleguide/), Google. Supports: language-level naming and formatting rules.
- [C# coding conventions](https://learn.microsoft.com/en-us/dotnet/csharp/fundamentals/coding-style/coding-conventions), Microsoft Learn. Supports: .NET naming and formatting.
- [Google engineering practices: code review](https://google.github.io/eng-practices/review/), Google. Supports: review standards and what reviewers should look for.

## Related

- [02-solid-and-design-principles.md](02-solid-and-design-principles.md)
- [../05-domain-driven-design/01-ubiquitous-language-and-bounded-contexts.md](../05-domain-driven-design/01-ubiquitous-language-and-bounded-contexts.md)

## Related skills

- [`code-quality`](../../skills/software-engineering/code-quality/SKILL.md)
- [`reuse-and-compatibility`](../../skills/software-engineering/reuse-and-compatibility/SKILL.md)
- [`documentation`](../../skills/software-engineering/documentation/SKILL.md)
