---
title: Enforcing Boundaries with Fitness Functions
folder: 03-clean-architecture
order: 4
sources_verified: 2026-12-14
---

# Enforcing Boundaries with Fitness Functions

An architecture that is not checked by the build is an aspiration; automated dependency rules turn the diagram into a test that fails the moment someone reaches across a boundary.

> **The principle I use here.** An architectural rule that is not executed is a preference. Make the boundary fail the build. See [System-level verification](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/04-system-level-verification.md).

## The concept

An architecture fitness function is an objective check that a stated architectural property still holds: dependencies point inward, modules do not reach into each other's tables, no domain type references a framework. The idea is developed at book length in *Building Evolutionary Architectures* (Ford, Parsons and Kua), which is cited here as further reading rather than as the source of a taxonomy. For code-level boundaries the useful kind is the check that runs on every commit and gives a binary answer, because anything slower or vaguer stops being a gate.

## The four levels of enforcement, weakest to strongest

| Level | Mechanism | Strength |
|---|---|---|
| Convention | Documented rule and review checklist | Breaks silently under deadline |
| Lint and static rule | Custom analyzer or import restriction | Catches most violations, easy to suppress |
| Architecture test | Rules executed as tests in CI | Fails the build, visible to everyone |
| Physical separation | Separate projects, packages or repositories | Compiler prevents the reference |

Prefer the strongest level the codebase can bear. In .NET, putting the domain in its own project with no reference to the ORM or web framework makes the dependency rule a compiler error, which is the cheapest enforcement available. In Java and TypeScript, architecture tests do the job.

## Tools that exist

- **Java**: [ArchUnit](https://www.archunit.org/) runs rules as JUnit tests, including layered-architecture and cycle checks.
- **.NET**: [NetArchTest](https://github.com/BenMorris/NetArchTest) expresses dependency rules as unit tests over the compiled assembly.
- **JavaScript and TypeScript**: [dependency-cruiser](https://github.com/sverweij/dependency-cruiser) validates module dependencies and detects cycles.
- **Any language**: a small script that parses imports and asserts an allow-list. Twenty lines of code and no dependency.

## Rules worth writing down first

1. `domain` may not reference `adapters`, `application` may not reference `adapters`.
2. No type outside `adapters/persistence` may reference the ORM package.
3. No module may read another module's tables; cross-module access goes through a published interface.
4. No circular dependencies between modules.
5. Handlers and controllers may not contain business rules: a size or complexity check on adapter classes catches the worst cases.
6. No public type in a module's internals namespace is referenced from outside that module.

## Handling legitimate exceptions

Every rule set needs an escape hatch that leaves a trace. Use a checked-in allowlist with an expiry date and a reason, reviewed like code:

```yaml
allow:
  - from: "billing.application"
    to: "shared.legacy.TaxTables"
    reason: "ADR-021 migration in progress"
    expires: 2027-03-31
```

An allowlist without an expiry is a permanent hole with documentation attached.

## Measuring coupling, not just counting violations

Two numbers make boundary discussions concrete: afferent coupling (who depends on this module) and efferent coupling (what this module depends on). A module with high efferent coupling and low afferent coupling is unstable and will change often; a module with high afferent coupling should be the most carefully reviewed, because everything else moves when it does. The instability metric (efferent divided by the sum of efferent and afferent) is standard in the structural-analysis literature and cheap to compute per module.

## What to do when the build goes red

Treat a boundary violation like a failing test, not like a warning. Fix the dependency, or change the rule through a decision record per [../01-well-architected-foundations/04-architecture-reviews-scorecards-and-adrs.md](../01-well-architected-foundations/04-architecture-reviews-scorecards-and-adrs.md). What you must not do is suppress the rule in the same pull request that violates it, which is how architecture tests become decoration.

## Sources

- *Building Evolutionary Architectures*, Neal Ford, Rebecca Parsons and Patrick Kua, O'Reilly, 2017 (2nd edition 2022). Book: fitness functions.
- [ArchUnit](https://www.archunit.org/). Supports: architecture rules as tests.
- [NetArchTest](https://github.com/BenMorris/NetArchTest). Supports: dependency rules as .NET tests.
- [dependency-cruiser](https://github.com/sverweij/dependency-cruiser). Supports: module dependency validation and cycle detection.
- [Architectural principles](https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/architectural-principles), Microsoft Learn. Supports: separation of concerns and explicit dependencies.
## Related

- [01-the-dependency-rule-and-layers.md](01-the-dependency-rule-and-layers.md)
- [../06-modular-monolith-blueprint/03-enforcing-module-boundaries.md](../06-modular-monolith-blueprint/03-enforcing-module-boundaries.md)
- [../02-clean-code/05-engineering-workflow-and-delivery-hygiene.md](../02-clean-code/05-engineering-workflow-and-delivery-hygiene.md)

## Related skills

- [`clean-architecture`](../../skills/software-design/clean-architecture/SKILL.md)
- [`modular-architecture`](../../skills/software-design/modular-architecture/SKILL.md)
- [`modular-monolith-blueprint`](../../skills/software-design/modular-monolith-blueprint/SKILL.md)
- [`analyze-repo`](../../skills/tools-integrations/analyze-repo/SKILL.md)
