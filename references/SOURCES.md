---
title: Sources
kind: bibliography
compiled: 2026-12-14
---

# Sources

Every external source cited in these notes, grouped by folder and copied from the chapter that cites it. The principles and the research behind them come first.

## Principles and research

- [Hazem's Principles](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/README.md), Hazem Ali. The method: object, contract, authority, scope, evidence, recovery.
- [Engineering principles](https://github.com/DrHazemAli/enterprise-system-design/tree/main/principles/engineering), [mission-critical systems](https://github.com/DrHazemAli/enterprise-system-design/tree/main/principles/mission-critical-systems), [cybersecurity](https://github.com/DrHazemAli/enterprise-system-design/tree/main/principles/cybersecurity), [AI systems](https://github.com/DrHazemAli/enterprise-system-design/tree/main/principles/ai-systems), [networking](https://github.com/DrHazemAli/enterprise-system-design/tree/main/principles/networking), [reliability and operations](https://github.com/DrHazemAli/enterprise-system-design/tree/main/principles/reliability-and-operations), Hazem Ali.
- [The hidden boundaries of modern AI](https://techcommunity.microsoft.com/blog/educatordeveloperblog/the-hidden-boundaries-of-modern-ai/4522995), Microsoft Tech Community.
- [The hidden memory architecture of LLMs](https://techcommunity.microsoft.com/blog/educatordeveloperblog/the-hidden-memory-architecture-of-llms/4485367), Microsoft Tech Community.
- [AI didn't break your production, your architecture did](https://techcommunity.microsoft.com/blog/educatordeveloperblog/ai-didn%E2%80%99t-break-your-production-%E2%80%94-your-architecture-did/4482848), Microsoft Tech Community.
- [The hidden architecture of nano-architectures](https://techcommunity.microsoft.com/blog/educatordeveloperblog/the-hidden-architecture-of-nano-architectures/4493391), Microsoft Tech Community.
- [Building an auditable security layer for agentic AI](https://techcommunity.microsoft.com/blog/educatordeveloperblog/building-an-auditable-security-layer-for-agentic-ai/4495753), Microsoft Tech Community.
- [The silent collapse](https://drhazemali.com/blog/the-silent-collapse-deep-stack-hardware-software-failure-modes), Hazem Ali.
- [From silicon to pixels](https://drhazemali.com/blog/from-silicon-to-pixels-why-no-ai-agent-can-ship-a-production-browser), Hazem Ali.
- [LAAF: Logic-layer Automated Attack Framework](https://arxiv.org/abs/2603.17239), Hazem Ali et al.

## 01-well-architected-foundations

### [01-the-well-architected-pillars.md](01-well-architected-foundations/01-the-well-architected-pillars.md)

- [Azure Well-Architected Framework](https://learn.microsoft.com/en-us/azure/well-architected/), Microsoft. Supports: quality-driven tenets, five pillars and their stated intents, technical design areas and workload guides.
- [AWS Well-Architected Framework](https://docs.aws.amazon.com/wellarchitected/latest/framework/welcome.html), Amazon Web Services. Supports: purpose, review-not-audit framing, six pillars.
- [Operational excellence pillar](https://docs.aws.amazon.com/wellarchitected/latest/operational-excellence-pillar/welcome.html), [Security pillar](https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/welcome.html), [Reliability pillar](https://docs.aws.amazon.com/wellarchitected/latest/reliability-pillar/welcome.html), [Performance efficiency pillar](https://docs.aws.amazon.com/wellarchitected/latest/performance-efficiency-pillar/welcome.html), [Cost optimization pillar](https://docs.aws.amazon.com/wellarchitected/latest/cost-optimization-pillar/welcome.html), [Sustainability pillar](https://docs.aws.amazon.com/wellarchitected/latest/sustainability-pillar/sustainability-pillar.html), AWS. Supports: the pillar names and their design principles.
- [AWS SaaS Lens](https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/saas-lens.html), AWS. Supports: the SaaS-specific review questions.
- [Google Cloud Well-Architected Framework](https://cloud.google.com/architecture/framework), Google Cloud. Supports: six pillars, perspectives, financial-services example.

### [02-quality-attributes-and-tradeoffs.md](01-well-architected-foundations/02-quality-attributes-and-tradeoffs.md)

- [ISO/IEC 25010 quality model overview](https://iso25000.com/index.php/en/iso-25000-standards/iso-25010), ISO 25000 portal. Supports: characteristic families.
- [ATAM collection](https://www.sei.cmu.edu/library/architecture-tradeoff-analysis-method-collection/), Software Engineering Institute. Supports: scenario-based evaluation and utility trees.
- [Azure Architecture Center patterns](https://learn.microsoft.com/en-us/azure/architecture/patterns/), Microsoft. Supports: named tactics per attribute.
- [AWS Well-Architected Framework](https://docs.aws.amazon.com/wellarchitected/latest/framework/welcome.html), AWS. Supports: pros-and-cons framing.
- [Azure Well-Architected Framework](https://learn.microsoft.com/en-us/azure/well-architected/), Microsoft. Supports: decision-point framing.
- [PACELC paper (Abadi)](https://www.cs.umd.edu/~abadi/papers/abadi-pacelc.pdf). Supports: latency-consistency tradeoff beyond partitions.
- [Microservice Premium](https://martinfowler.com/bliki/MicroservicePremium.html), Martin Fowler. Supports: the cost side of service decomposition.
- [FinOps Framework](https://www.finops.org/framework/), FinOps Foundation. Supports: unit economics as a quality measure.

### [03-architecture-styles-and-selection.md](01-well-architected-foundations/03-architecture-styles-and-selection.md)

- [Architecture styles](https://learn.microsoft.com/en-us/azure/architecture/guide/architecture-styles/), Microsoft Azure Architecture Center. Supports: style catalogue and selection notes.
- [Microservices style](https://learn.microsoft.com/en-us/azure/architecture/guide/architecture-styles/microservices), [Event-driven style](https://learn.microsoft.com/en-us/azure/architecture/guide/architecture-styles/event-driven), [N-tier style](https://learn.microsoft.com/en-us/azure/architecture/guide/architecture-styles/n-tier), [Web-queue-worker style](https://learn.microsoft.com/en-us/azure/architecture/guide/architecture-styles/web-queue-worker), Microsoft. Supports: the style catalogue and the trade-offs it states.
- [MonolithFirst](https://martinfowler.com/bliki/MonolithFirst.html) and [MicroservicePremium](https://martinfowler.com/bliki/MicroservicePremium.html), Martin Fowler. Supports: almost all successful microservice stories started as a monolith; building from scratch usually ends in ser....
- [Microservices](https://martinfowler.com/articles/microservices.html), Lewis and Fowler. Supports: module structure with an internal and a public surface; component boundaries inside one deployable; data ow....
- [Strangler Fig Application](https://martinfowler.com/bliki/StranglerFigApplication.html), Martin Fowler; [Strangler fig pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/strangler-fig), Azure Architecture Center. Supports: incremental replacement of a legacy system rather than a rewrite.

### [04-architecture-reviews-scorecards-and-adrs.md](01-well-architected-foundations/04-architecture-reviews-scorecards-and-adrs.md)

- [Azure Well-Architected Framework](https://learn.microsoft.com/en-us/azure/well-architected/), Microsoft. Supports: tenets, decision points, review tools.
- [Architecture decision record guidance](https://learn.microsoft.com/en-us/azure/well-architected/architect-role/architecture-decision-record), Microsoft. Supports: ADRs as an architect deliverable.
- [AWS Well-Architected Framework](https://docs.aws.amazon.com/wellarchitected/latest/framework/welcome.html), AWS. Supports: review purpose and framing.
- [AWS Well-Architected Tool](https://aws.amazon.com/well-architected-tool/), AWS. Supports: tooling for repeatable reviews.
- [Documenting architecture decisions](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions), Michael Nygard. Supports: ADR format.
- [ADR site and templates](https://adr.github.io/). Supports: templates and tooling.
- [C4 model](https://c4model.com/). Supports: diagram levels.
- ISO/IEC/IEEE 42010:2022, Systems and software engineering, Architecture description. Standard, paywalled; cited by number. Further reading: paywalled, cited by number only.

## 02-clean-code

### [01-naming-functions-and-readability.md](02-clean-code/01-naming-functions-and-readability.md)

- *Clean Code: A Handbook of Agile Software Craftsmanship*, Robert C. Martin, Prentice Hall, 2008. Book, cited by title.
- [Google style guides](https://google.github.io/styleguide/), Google. Supports: language-level naming and formatting rules.
- [C# coding conventions](https://learn.microsoft.com/en-us/dotnet/csharp/fundamentals/coding-style/coding-conventions), Microsoft Learn. Supports: .NET naming and formatting.
- [Google engineering practices: code review](https://google.github.io/eng-practices/review/), Google. Supports: review standards and what reviewers should look for.

### [02-solid-and-design-principles.md](02-clean-code/02-solid-and-design-principles.md)

- [SOLID](https://en.wikipedia.org/wiki/SOLID), Wikipedia. Supports: standard definitions of the five principles.
- [The Clean Architecture](https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html), Robert C. Martin. Supports: the principle stated as gathering what changes for the same reasons, and the dependency rule.
- *Clean Architecture: A Craftsman's Guide to Software Structure and Design*, Robert C. Martin, Prentice Hall, 2017. Book, cited by title.
- *Agile Software Development, Principles, Patterns, and Practices*, Robert C. Martin. Book, cited by title.
- [Architectural principles](https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/architectural-principles), Microsoft Learn. Supports: separation of concerns, explicit dependencies and boundary guidance in .NET.

### [03-refactoring-and-legacy-safety.md](02-clean-code/03-refactoring-and-legacy-safety.md)

- *Refactoring: Improving the Design of Existing Code*, Martin Fowler, 2nd edition, Addison-Wesley, 2018. Book, cited by title.
- *Working Effectively with Legacy Code*, Michael Feathers, Prentice Hall, 2004. Book, cited by title: legacy definition, seams, characterization tests.
- [Refactoring](https://refactoring.com/), Martin Fowler, read 2026-12-14. Supports: refactoring as a change to internal structure that does not change observable behaviour, made of small behaviour-preserving transformations.
- [Feature Toggles (aka Feature Flags)](https://martinfowler.com/articles/feature-toggles.html), Pete Hodgson on martinfowler.com. Supports: the four toggle categories, category-driven management, and the rule that a toggle should be retired.
- [Strangler Fig Application](https://martinfowler.com/bliki/StranglerFigApplication.html), Martin Fowler; [Strangler fig pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/strangler-fig), Azure Architecture Center. Supports: incremental replacement of a legacy system rather than a rewrite.
- [Continuous Delivery](https://continuousdelivery.com/), Dave Farley and Jez Humble. Supports: expand-and-contract and small-batch change.

### [04-testing-strategy-and-test-design.md](02-clean-code/04-testing-strategy-and-test-design.md)

- [Test Pyramid](https://martinfowler.com/bliki/TestPyramid.html), Martin Fowler. Supports: many more low-level tests than high-level ones.
- [Test Sizes](https://testing.googleblog.com/2010/12/test-sizes.html), Google Testing Blog, read 2026-12-14. Supports: small, medium and large tests distinguished by resource access such as network, database, file system and threads.
- [Mocks Aren't Stubs](https://martinfowler.com/articles/mocksArentStubs.html), Martin Fowler, read 2026-12-14. Supports: the stub, fake, mock and dummy vocabulary, following Meszaros, and the distinction between state and interaction verification.
- [Given When Then](https://martinfowler.com/bliki/GivenWhenThen.html), Martin Fowler. Supports: Given/When/Then as the structure of a test.
- [Pact documentation](https://docs.pact.io/), Pact Foundation. Supports: consumer-driven contract testing.
- [Hypothesis documentation](https://hypothesis.readthedocs.io/), property-based testing. Supports: property-based testing with generated examples.
- *xUnit Test Patterns*, Gerard Meszaros, Addison-Wesley, 2007. Book, cited by title: test double taxonomy.
- *Software Engineering at Google*, Winters, Manshreck and Wright, O'Reilly, 2020. Book, cited by title: test size versus scope.
- *Release It!*, Michael T. Nygard, 2nd edition, Pragmatic Bookshelf, 2018. Book, cited by title: failure-path testing.

### [05-engineering-workflow-and-delivery-hygiene.md](02-clean-code/05-engineering-workflow-and-delivery-hygiene.md)

- [Google engineering practices: code review](https://google.github.io/eng-practices/review/), Google. Supports: what code review is expected to check.
- [Trunk Based Development](https://trunkbaseddevelopment.com/). Supports: short-lived branches and release from trunk.
- [The Twelve-Factor App](https://12factor.net/). Supports: configuration, statelessness, disposability, logs.
- [DORA's software delivery metrics](https://dora.dev/guides/dora-metrics-four-keys/), DORA. Supports: the throughput and instability split, the three and two metrics in each group, the statement that speed and stability are not a trade-off, and the note that the five-metric model replaced the original four keys.
- [Continuous Delivery](https://continuousdelivery.com/), Farley and Humble. Supports: deployment pipelines and release as a repeatable process.
- [OpenAPI Specification](https://spec.openapis.org/oas/latest.html), OpenAPI Initiative. Supports: the interface description format used for HTTP contracts.
- [AsyncAPI documentation](https://www.asyncapi.com/docs), AsyncAPI Initiative. Supports: interface descriptions for event-driven contracts.
- [Semantic Versioning 2.0.0](https://semver.org/). Supports: major, minor and patch as the meaning of a version number.
- [RFC 9457: Problem Details for HTTP APIs](https://www.rfc-editor.org/rfc/rfc9457.html), IETF. Supports: problem details as a standard error body.

## 03-clean-architecture

### [01-the-dependency-rule-and-layers.md](03-clean-architecture/01-the-dependency-rule-and-layers.md)

- [The Clean Architecture](https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html), Robert C. Martin. Supports: the rings and the dependency rule.
- *Clean Architecture: A Craftsman's Guide to Software Structure and Design*, Robert C. Martin, Prentice Hall, 2017. Book, cited by title.
- [Architectural principles](https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/architectural-principles), Microsoft Learn. Supports: separation of concerns and dependency direction in .NET.

### [02-hexagonal-ports-and-adapters.md](03-clean-architecture/02-hexagonal-ports-and-adapters.md)

- [Hexagonal Architecture (Ports and Adapters)](https://alistair.cockburn.us/hexagonal-architecture/), Alistair Cockburn. Supports: the pattern's definition, primary and secondary ports, adapters. The page did not render for automated reading on 2026-12-14; the outcome claims are also supported by Martin's description below.
- [The Clean Architecture](https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html), Robert C. Martin. Supports: relationship to the clean architecture rings.
- [Architectural principles](https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/architectural-principles), Microsoft Learn. Supports: separation of concerns and explicit dependencies.

### [03-use-cases-and-application-boundaries.md](03-clean-architecture/03-use-cases-and-application-boundaries.md)

- *Clean Architecture: A Craftsman's Guide to Software Structure and Design*, Robert C. Martin, Prentice Hall, 2017. Book: use case layer, screaming architecture.
- [The Clean Architecture](https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html), Robert C. Martin. Supports: the principle stated as gathering what changes for the same reasons and separating what changes for differe....
- [Screaming Architecture](https://blog.cleancoder.com/uncle-bob/2011/09/30/Screaming-Architecture.html), Robert C. Martin, 30 September 2011. Supports: the domain-first directory argument, read directly.
- [Hexagonal Architecture](https://alistair.cockburn.us/hexagonal-architecture/), Alistair Cockburn. Supports: driving ports as use case entry points.
- [Azure Architecture Center patterns](https://learn.microsoft.com/en-us/azure/architecture/patterns/), Microsoft. Supports: transactional outbox neighbours, compensating transaction.

### [04-enforcing-boundaries-fitness-functions.md](03-clean-architecture/04-enforcing-boundaries-fitness-functions.md)

- *Building Evolutionary Architectures*, Neal Ford, Rebecca Parsons and Patrick Kua, O'Reilly, 2017 (2nd edition 2022). Book: fitness functions.
- [ArchUnit](https://www.archunit.org/). Supports: architecture rules as tests.
- [NetArchTest](https://github.com/BenMorris/NetArchTest). Supports: dependency rules as .NET tests.
- [dependency-cruiser](https://github.com/sverweij/dependency-cruiser). Supports: module dependency validation and cycle detection.
- [Architectural principles](https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/architectural-principles), Microsoft Learn. Supports: separation of concerns and explicit dependencies.

## 04-dependency-injection

### [01-inversion-of-control-and-di-basics.md](04-dependency-injection/01-inversion-of-control-and-di-basics.md)

- [Inversion of Control](https://martinfowler.com/bliki/InversionOfControl.html), Martin Fowler. Supports: the general principle and its relationship to DI.
- [Dependency injection in .NET](https://learn.microsoft.com/en-us/dotnet/core/extensions/dependency-injection), Microsoft Learn. Supports: container responsibilities, registration and resolution, disposal.
- [Dependency injection guidelines](https://learn.microsoft.com/en-us/dotnet/core/extensions/dependency-injection-guidelines), Microsoft Learn. Supports: design guidelines and anti-patterns.
- [Composition Root](https://blog.ploeh.dk/2011/07/28/CompositionRoot/), Mark Seemann. Supports: a single location, as close as possible to the application's entry point.

### [02-lifetimes-scopes-and-captive-dependencies.md](04-dependency-injection/02-lifetimes-scopes-and-captive-dependencies.md)

- [Dependency injection guidelines](https://learn.microsoft.com/en-us/dotnet/core/extensions/dependency-injection-guidelines), Microsoft Learn. Supports: lifetime rules, captive dependencies, scope validation, disposal guidance.
- [Dependency injection in .NET](https://learn.microsoft.com/en-us/dotnet/core/extensions/dependency-injection), Microsoft Learn. Supports: service lifetimes and scope creation.
- [Worker services in .NET](https://learn.microsoft.com/en-us/dotnet/core/extensions/workers), Microsoft Learn. Supports: scoped work inside hosted services.

### [03-composition-root-and-wiring.md](04-dependency-injection/03-composition-root-and-wiring.md)

- [Composition Root](https://blog.ploeh.dk/2011/07/28/CompositionRoot/), Mark Seemann. Supports: single composition location per application.
- [Dependency injection guidelines](https://learn.microsoft.com/en-us/dotnet/core/extensions/dependency-injection-guidelines), Microsoft Learn. Supports: registration guidance, validation, factories.
- [Options pattern in .NET](https://learn.microsoft.com/en-us/dotnet/core/extensions/options), Microsoft Learn. Supports: typed configuration and validation.
- [Dependency injection in .NET](https://learn.microsoft.com/en-us/dotnet/core/extensions/dependency-injection), Microsoft Learn. Supports: container registration and resolution.

### [04-di-anti-patterns-and-service-locator.md](04-dependency-injection/04-di-anti-patterns-and-service-locator.md)

- [Service Locator is an Anti-Pattern](https://blog.ploeh.dk/2010/02/03/ServiceLocatorisanAnti-Pattern/), Mark Seemann. Supports: the failure modes listed here.
- [Dependency injection guidelines](https://learn.microsoft.com/en-us/dotnet/core/extensions/dependency-injection-guidelines), Microsoft Learn. Supports: recommended patterns and anti-patterns.
- [Composition Root](https://blog.ploeh.dk/2011/07/28/CompositionRoot/), Mark Seemann. Supports: a single location, as close as possible to the application's entry point.

## 05-domain-driven-design

### [01-ubiquitous-language-and-bounded-contexts.md](05-domain-driven-design/01-ubiquitous-language-and-bounded-contexts.md)

- *Domain-Driven Design: Tackling Complexity in the Heart of Software*, Eric Evans, Addison-Wesley, 2003. Book: bounded context, ubiquitous language.
- [Bounded Context](https://martinfowler.com/bliki/BoundedContext.html), Martin Fowler. Supports: definition and boundary reasoning.
- [Domain Driven Design](https://martinfowler.com/bliki/DomainDrivenDesign.html), Martin Fowler. Supports: strategic versus tactical DDD.
- *Implementing Domain-Driven Design*, Vaughn Vernon, Addison-Wesley, 2013. Book: context mapping and model discipline.
- [Decompose by business capability](https://microservices.io/patterns/decomposition/decompose-by-business-capability.html), microservices.io. Supports: capability-based boundaries.

### [02-aggregates-invariants-and-consistency.md](05-domain-driven-design/02-aggregates-invariants-and-consistency.md)

- *Domain-Driven Design*, Eric Evans, 2003. Book: aggregate, invariants, repositories.
- *Implementing Domain-Driven Design*, Vaughn Vernon, 2013. Book: aggregate design rules, small aggregates, eventual consistency between aggregates.
- [Effective Aggregate Design](https://www.dddcommunity.org/wp-content/uploads/files/pdf_articles/Vernon_2011_1.pdf), Vaughn Vernon, 2011, read 2026-12-14. Supports: the aggregate as a consistency boundary, keeping aggregates small, and the trade between protecting invariants and avoiding contention.
- [Domain Driven Design](https://martinfowler.com/bliki/DomainDrivenDesign.html), Martin Fowler. Supports: tactical patterns in context.
- [Microservice DDD and CQRS guidance](https://learn.microsoft.com/en-us/dotnet/architecture/microservices/microservice-ddd-cqrs-patterns/), Microsoft Learn. Supports: aggregate and repository practice in .NET.

### [03-context-mapping-and-integration-contracts.md](05-domain-driven-design/03-context-mapping-and-integration-contracts.md)

- *Domain-Driven Design*, Eric Evans, 2003. Book: context mapping patterns.
- [DDD context mapping](https://www.infoq.com/articles/ddd-contextmapping/), InfoQ. Supports: the pattern catalogue and its use.
- [Anti-corruption layer pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer), Microsoft. Supports: ACL structure and intent.
- [OpenAPI Specification](https://spec.openapis.org/oas/latest.html), OpenAPI Initiative. Supports: API contract format.
- [AsyncAPI documentation](https://www.asyncapi.com/docs), AsyncAPI Initiative. Supports: event contract format.

### [04-domain-events-and-event-storming.md](05-domain-driven-design/04-domain-events-and-event-storming.md)

- *Domain-Driven Design*, Eric Evans, 2003. Book: domain events and their role in the model.
- [Domain Driven Design](https://martinfowler.com/bliki/DomainDrivenDesign.html) and [Domain Event](https://martinfowler.com/eaaDev/DomainEvent.html), Martin Fowler. Supports: definition and capture patterns.
- [EventStorming](https://www.eventstorming.com/), Alberto Brandolini. Supports: the three levels and workshop mechanics.
- [Microservice DDD and CQRS guidance](https://learn.microsoft.com/en-us/dotnet/architecture/microservices/microservice-ddd-cqrs-patterns/), Microsoft Learn. Supports: domain events versus integration events.

## 06-modular-monolith-blueprint

### [01-why-modular-monolith-first.md](06-modular-monolith-blueprint/01-why-modular-monolith-first.md)

- [MonolithFirst](https://martinfowler.com/bliki/MonolithFirst.html), Martin Fowler. Supports: the sequencing argument.
- [Microservice Premium](https://martinfowler.com/bliki/MicroservicePremium.html), Martin Fowler. Supports: the conditions under which services pay off.
- [Deconstructing the Monolith](https://shopify.engineering/deconstructing-monolith-designing-software-maximizes-developer-productivity), Shopify Engineering. Supports: production experience with a modular monolith.
- [Modular monolith primer](https://www.kamilgrzybek.com/blog/posts/modular-monolith-primer), Kamil Grzybek. Supports: module structure and enforcement approach.
- [Architecture styles](https://learn.microsoft.com/en-us/azure/architecture/guide/architecture-styles/), Microsoft. Supports: style comparison.

### [02-module-anatomy-and-blueprint.md](06-modular-monolith-blueprint/02-module-anatomy-and-blueprint.md)

- [Modular monolith primer](https://www.kamilgrzybek.com/blog/posts/modular-monolith-primer), Kamil Grzybek. Supports: module structure, internal/public surface, module registration.
- [Deconstructing the Monolith](https://shopify.engineering/deconstructing-monolith-designing-software-maximizes-developer-productivity), Shopify Engineering. Supports: component boundaries inside one deployable.
- [Bounded Context](https://martinfowler.com/bliki/BoundedContext.html), Martin Fowler. Supports: shared kernel and boundary reasoning.
- [Architectural principles](https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/architectural-principles), Microsoft Learn. Supports: separation of concerns and explicit boundaries.
- [Database per service](https://microservices.io/patterns/data/database-per-service.html), microservices.io. Supports: data ownership as a boundary.

### [03-enforcing-module-boundaries.md](06-modular-monolith-blueprint/03-enforcing-module-boundaries.md)

- [ArchUnit](https://www.archunit.org/), [NetArchTest](https://github.com/BenMorris/NetArchTest), [dependency-cruiser](https://github.com/sverweij/dependency-cruiser). Support: architecture rules as tests.
- [Modular monolith primer](https://www.kamilgrzybek.com/blog/posts/modular-monolith-primer), Kamil Grzybek. Supports: module isolation approach.
- [Database per service](https://microservices.io/patterns/data/database-per-service.html), microservices.io. Supports: data ownership as an enforceable boundary.
- *Building Evolutionary Architectures*, Neal Ford, Rebecca Parsons and Patrick Kua, O'Reilly, 2nd edition 2022. Book: fitness functions. Cited by title; no publisher link because the vendor page blocks automated verification.

### [04-extraction-path-to-services.md](06-modular-monolith-blueprint/04-extraction-path-to-services.md)

- [Strangler Fig Application](https://martinfowler.com/bliki/StranglerFigApplication.html), Martin Fowler; [Strangler fig pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/strangler-fig), Azure Architecture Center. Supports: incremental cutover.
- [Database per service](https://microservices.io/patterns/data/database-per-service.html) and [Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html), microservices.io. Supports: module structure with an internal and a public surface; component boundaries inside one deployable; data ow....
- [Microservice Premium](https://martinfowler.com/bliki/MicroservicePremium.html), Martin Fowler. Supports: the cost of microservices against a monolith.
- [Microservices](https://martinfowler.com/articles/microservices.html), Lewis and Fowler. Supports: the obligations that come with a service boundary.
- [Circuit breaker](https://learn.microsoft.com/en-us/azure/architecture/patterns/circuit-breaker) and [Retry](https://learn.microsoft.com/en-us/azure/architecture/patterns/retry), Microsoft. Supports: failure threshold opens the breaker; reset returns it to closed.

## 07-enterprise-architecture

### [01-enterprise-architecture-practice-and-frameworks.md](07-enterprise-architecture/01-enterprise-architecture-practice-and-frameworks.md)

- [TOGAF](https://www.opengroup.org/togaf), The Open Group. Supports: ADM phases and framework scope.
- [ArchiMate overview](https://www.opengroup.org/archimate-forum/archimate-overview), The Open Group. Supports: modelling language and layers.
- [Microsoft Cloud Adoption Framework](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/), Microsoft Learn. Supports: adoption phases and governance.
- [Landing zone design area](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/ready/landing-zone/), Microsoft Learn. Supports: what a landing zone contains.
- [AWS Cloud Adoption Framework](https://aws.amazon.com/cloud-adoption-framework/), AWS. Supports: the six perspectives.

### [02-integration-styles-and-patterns.md](07-enterprise-architecture/02-integration-styles-and-patterns.md)

- [Enterprise Integration Patterns: messaging patterns catalogue](https://www.enterpriseintegrationpatterns.com/patterns/messaging/toc.html), Hohpe and Woolf, read 2026-12-14. Supports: the four integration styles and the pattern names used in this chapter, each of which appears in the catalogue index.
- [Idempotent Receiver](https://www.enterpriseintegrationpatterns.com/patterns/messaging/IdempotentReceiver.html) and [Dead Letter Channel](https://www.enterpriseintegrationpatterns.com/patterns/messaging/DeadLetterChannel.html), Enterprise Integration Patterns. Supports: four classic styles and the pattern vocabulary (message channel, router, splitter, aggregator, translator,....
- [Asynchronous messaging](https://learn.microsoft.com/en-us/azure/architecture/guide/technology-choices/messaging), Microsoft. Supports: broker selection guidance.
- [Publisher-Subscriber pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/publisher-subscriber), Microsoft. Supports: publish-subscribe delivery to decoupled consumers.

### [03-api-gateways-bff-and-anti-corruption-layers.md](07-enterprise-architecture/03-api-gateways-bff-and-anti-corruption-layers.md)

- [API gateway pattern](https://microservices.io/patterns/apigateway.html), microservices.io. Supports: gateway responsibilities and rationale.
- [Gateway Routing pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/gateway-routing), Microsoft. Supports: route-level concerns at the edge.
- [Backends for Frontends](https://samnewman.io/patterns/architectural/bff/), Sam Newman. Supports: BFF intent and tradeoffs.
- [Backends for Frontends pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/backends-for-frontends), Microsoft. Supports: a backend per client experience.
- [Anti-corruption layer pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer), Microsoft. Supports: ACL structure.

### [04-governance-guardrails-and-platform-engineering.md](07-enterprise-architecture/04-governance-guardrails-and-platform-engineering.md)

- [Microsoft Cloud Adoption Framework](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/), Microsoft Learn. Supports: governance disciplines and adoption phases.
- [Landing zone design area](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/ready/landing-zone/), Microsoft Learn. Supports: platform baseline.
- [Azure Policy overview](https://learn.microsoft.com/en-us/azure/governance/policy/overview), Microsoft Learn. Supports: policy effects including deny and audit.
- [Terraform introduction](https://developer.hashicorp.com/terraform/intro), HashiCorp. Supports: infrastructure-as-code workflow.
- [OpenGitOps principles](https://opengitops.dev/). Supports: GitOps definition.
- [Kubernetes concepts](https://kubernetes.io/docs/concepts/), CNCF. Supports: the object model policy operates on.
- [AWS Cloud Adoption Framework](https://aws.amazon.com/cloud-adoption-framework/), AWS. Supports: the adoption framework's perspectives and governance guidance.

## 08-cqrs-read-models

### [01-cqrs-fundamentals.md](08-cqrs-read-models/01-cqrs-fundamentals.md)

- [CQRS](https://martinfowler.com/bliki/CQRS.html), Martin Fowler. Supports: definition and separation of models.
- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: pattern structure, tradeoffs, relationship to event sourcing.
- [Materialized View pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/materialized-view), Microsoft. Supports: the cheap end of the spectrum.
- [Event Sourcing pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing), Microsoft. Supports: the pairing with an event log.

### [02-read-model-design-and-projections.md](08-cqrs-read-models/02-read-model-design-and-projections.md)

- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: projection structure and tradeoffs.
- [Materialized View pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/materialized-view), Microsoft. Supports: refresh strategies.
- [Marten documentation](https://martendb.io/). Supports: inline and asynchronous projections over PostgreSQL.
- [Kurrent documentation for EventStoreDB projections](https://docs.kurrent.io/server/v24.10/features/projections/), read 2026-12-14. Supports: built-in and user-defined projections, continuous queries, and catchup subscriptions for read models. The product is now published under Kurrent; developers.eventstore.com redirects there.
- [Apache Kafka documentation](https://kafka.apache.org/documentation/). Supports: partitions, offsets and consumer groups.

### [03-consistency-rebuild-and-backfill.md](08-cqrs-read-models/03-consistency-rebuild-and-backfill.md)

- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: rebuild and consistency considerations.
- [Materialized View pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/materialized-view), Microsoft. Supports: refresh and staleness tradeoffs.
- [Event Sourcing pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing), Microsoft. Supports: replay as a rebuild mechanism.
- [Apache Kafka documentation](https://kafka.apache.org/documentation/). Supports: retention, offsets, log compaction.

### [04-cqrs-failure-modes-and-cost.md](08-cqrs-read-models/04-cqrs-failure-modes-and-cost.md)

- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: tradeoffs and when to use the pattern.
- [Materialized View pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/materialized-view), Microsoft. Supports: a materialized view is a read model or projection that persists data derived from one or more source stores.
- [Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html), microservices.io. Supports: closing the dual-write gap.
- [Idempotent Receiver](https://www.enterpriseintegrationpatterns.com/patterns/messaging/IdempotentReceiver.html), Enterprise Integration Patterns. Supports: duplicate handling.
- [Apache Kafka documentation](https://kafka.apache.org/documentation/). Supports: retention and replay mechanics.

## 09-event-driven-messaging

### [01-messaging-models-and-delivery-guarantees.md](09-event-driven-messaging/01-messaging-models-and-delivery-guarantees.md)

- [Apache Kafka documentation](https://kafka.apache.org/documentation/), Apache Software Foundation. Further reading on partitions, retention, compaction and transactions; the page did not render for automated reading on 2026-12-14, so the mechanics above are cited to the Confluent consumer guide, which was read.
- [Kafka consumer guide](https://docs.confluent.io/platform/current/clients/consumer.html), Confluent. Supports: consumer groups, offsets, rebalancing, fetching from a log position.
- [Exactly-once semantics in Kafka](https://www.confluent.io/blog/exactly-once-semantics-are-possible-heres-how-apache-kafka-does-it/), Confluent. Supports: the scope of exactly-once guarantees.
- [Asynchronous messaging technology choices](https://learn.microsoft.com/en-us/azure/architecture/guide/technology-choices/messaging), Microsoft. Supports: broker comparison and selection.
- [Publisher-Subscriber pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/publisher-subscriber), Microsoft. Supports: publish-subscribe delivery to decoupled consumers.
- [Enterprise Integration Patterns: messaging](https://www.enterpriseintegrationpatterns.com/patterns/messaging/toc.html), Hohpe and Woolf. Supports: pattern names for messaging models and routing.

### [02-transactional-outbox-and-cdc.md](09-event-driven-messaging/02-transactional-outbox-and-cdc.md)

- [Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html), microservices.io. Supports: the pattern and its guarantees.
- [Saga pattern](https://microservices.io/patterns/data/saga.html), microservices.io. Supports: why local transactions plus events replace distributed transactions.
- [Apache Kafka documentation](https://kafka.apache.org/documentation/). Supports: producer idempotence and transactions.
- [Exactly-once semantics in Kafka](https://www.confluent.io/blog/exactly-once-semantics-are-possible-heres-how-apache-kafka-does-it/), Confluent. Supports: the boundary of broker-level guarantees.
- [Dead Letter Channel](https://www.enterpriseintegrationpatterns.com/patterns/messaging/DeadLetterChannel.html), Enterprise Integration Patterns. Supports: four classic styles and the pattern vocabulary (message channel, router, splitter, aggregator, translator,....

### [03-event-sourcing-and-event-stores.md](09-event-driven-messaging/03-event-sourcing-and-event-stores.md)

- [Event Sourcing](https://martinfowler.com/eaaDev/EventSourcing.html), Martin Fowler. Supports: definition, audit and temporal query benefits.
- [Event Sourcing pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing), Microsoft. Supports: mechanics, snapshots, tradeoffs.
- [Kurrent documentation for EventStoreDB](https://docs.kurrent.io/server/v24.10/features/projections/), read 2026-12-14. Supports: projections over the event store, built-in and user-defined, and catchup subscriptions. The product is now published under Kurrent.
- [Marten documentation](https://martendb.io/). Supports: event storage and projections over PostgreSQL.
- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: relationship between event sourcing and read models.

### [04-idempotency-ordering-and-poison-messages.md](09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md)

- [Idempotent requests](https://docs.stripe.com/api/idempotent_requests), Stripe. Supports: idempotency keys for client writes.
- [Idempotent Receiver](https://www.enterpriseintegrationpatterns.com/patterns/messaging/IdempotentReceiver.html) and [Dead Letter Channel](https://www.enterpriseintegrationpatterns.com/patterns/messaging/DeadLetterChannel.html), Enterprise Integration Patterns. Supports: four classic styles and the pattern vocabulary (message channel, router, splitter, aggregator, translator,....
- [Retry pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/retry), Microsoft. Supports: bounded retries with backoff for transient failures.
- [Timeouts, retries and backoff with jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/), AWS Builders' Library. Supports: why full jitter matters.
- [Exponential Backoff and Jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/), AWS Architecture Blog. Supports: exponential backoff with jitter.
- [Apache Kafka documentation](https://kafka.apache.org/documentation/). Supports: partitioning and consumer offsets.

## 10-count-reconciliation

### [01-consistency-models-for-counters-and-ledgers.md](10-count-reconciliation/01-consistency-models-for-counters-and-ledgers.md)

- *Designing Data-Intensive Applications*, Martin Kleppmann, O'Reilly, 2017. Book: consistency models, replication, distributed transactions. Publisher page: [dataintensive.net](https://dataintensive.net/).
- [PACELC paper](https://www.cs.umd.edu/~abadi/papers/abadi-pacelc.pdf), Daniel Abadi. Supports: latency-consistency tradeoff.
- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: read model staleness.
- [Materialized View pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/materialized-view), Microsoft. Supports: a materialized view is a read model or projection that persists data derived from one or more source stores.

### [02-double-entry-ledgers-and-invariants.md](10-count-reconciliation/02-double-entry-ledgers-and-invariants.md)

- [TigerBeetle repository and README](https://github.com/tigerbeetle/tigerbeetle), read 2026-12-14. Supports: accounts, transfers, debit and credit primitives, and the pending and posted amounts held per account. The project documentation site did not render for automated reading.
- [Double-entry bookkeeping](https://en.wikipedia.org/wiki/Double-entry_bookkeeping), Wikipedia, read 2026-12-14. Supports: equal and opposite entries for every transaction, the accounting equation, and the stated purpose of maintaining accuracy and detecting errors or fraud.
- [Idempotent requests](https://docs.stripe.com/api/idempotent_requests), Stripe. Supports: idempotency keys and stored responses for payment writes.
- [Event Sourcing](https://martinfowler.com/eaaDev/EventSourcing.html), Martin Fowler. Supports: immutable entries and derived state.
- [Compensating Transaction pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/compensating-transaction), Microsoft. Supports: correction by reversing entry.
- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: derived balances as read models.

### [03-reconciliation-design-and-drift-detection.md](10-count-reconciliation/03-reconciliation-design-and-drift-detection.md)

- [TigerBeetle documentation](https://docs.tigerbeetle.com/). Supports: ledger-level invariants to reconcile against.
- [Compensating Transaction pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/compensating-transaction), Microsoft. Supports: correcting entries as the repair mechanism.
- [Saga pattern](https://learn.microsoft.com/en-us/azure/architecture/reference-architectures/saga/saga), Microsoft. Supports: failure handling across steps.
- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: derived values and rebuild.
- [Designing Data-Intensive Applications](https://dataintensive.net/), Kleppmann. Supports: consistency and convergence reasoning.

### [04-sagas-compensation-and-money-safety.md](10-count-reconciliation/04-sagas-compensation-and-money-safety.md)

- [Saga pattern](https://microservices.io/patterns/data/saga.html), microservices.io. Supports: definition, orchestration versus choreography, compensation.
- [Saga distributed transactions pattern](https://learn.microsoft.com/en-us/azure/architecture/reference-architectures/saga/saga), Microsoft. Supports: coordination styles and design considerations.
- [Compensating Transaction pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/compensating-transaction), Microsoft. Supports: compensation semantics.
- [Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html), microservices.io. Supports: reliable step-to-step messaging.
- [Idempotent requests](https://docs.stripe.com/api/idempotent_requests), Stripe. Supports: idempotency for payment steps.

## 11-saas-architecture

### [01-tenancy-models-and-isolation.md](11-saas-architecture/01-tenancy-models-and-isolation.md)

- [Tenancy models for a multitenant solution](https://learn.microsoft.com/en-us/azure/architecture/guide/multitenant/considerations/tenancy-models), Microsoft. Supports: pooled, bridge and silo models and their properties.
- [Multitenant SaaS solution architecture](https://learn.microsoft.com/en-us/azure/architecture/guide/saas-multitenant-solution-architecture/), Microsoft. Supports: end-to-end SaaS architecture concerns.
- [Deployment Stamps pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/deployment-stamp), Microsoft. Supports: bounding a tenant group to one stack.
- [Azure Architecture Center patterns](https://learn.microsoft.com/en-us/azure/architecture/patterns/), Microsoft. Supports: sharding and data partitioning for per-tenant stores.
- [SaaS Lens, AWS Well-Architected](https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/saas-lens.html), AWS. Supports: SaaS-specific pillar guidance, tenancy and isolation.

### [02-identity-routing-and-tenant-context.md](11-saas-architecture/02-identity-routing-and-tenant-context.md)

- [Tenancy models](https://learn.microsoft.com/en-us/azure/architecture/guide/multitenant/considerations/tenancy-models), Microsoft. Supports: isolation properties per model.
- [SaaS Lens, AWS Well-Architected](https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/saas-lens.html), AWS. Supports: identity and tenant isolation guidance for SaaS.
- [Multitenant SaaS solution architecture](https://learn.microsoft.com/en-us/azure/architecture/guide/saas-multitenant-solution-architecture/), Microsoft. Supports: multitenant architecture considerations.
- [OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0.html), OpenID Foundation. Supports: token claims and identity verification.
- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html), OWASP. Supports: server-side authorization enforcement.

### [03-noisy-neighbour-fairness-and-scale.md](11-saas-architecture/03-noisy-neighbour-fairness-and-scale.md)

- [Rate limit policy](https://learn.microsoft.com/en-us/azure/api-management/rate-limit-policy), Azure API Management. Supports: limits per subscription and time window, with a 429 when exhausted.
- [Bulkhead pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/bulkhead), Microsoft. Supports: resource partitioning.
- [Queue-Based Load Leveling pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling), Microsoft. Supports: burst absorption.
- [Throttling pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/throttling), Microsoft. Supports: rate limiting and quotas.
- [Deployment Stamps pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/deployment-stamp), Microsoft. Supports: stamps as the scaling and isolation unit.
- [SaaS Lens, AWS Well-Architected](https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/saas-lens.html), AWS. Supports: noisy neighbour and tiering guidance.

### [04-metering-billing-and-tenant-lifecycle.md](11-saas-architecture/04-metering-billing-and-tenant-lifecycle.md)

- [Usage-based billing](https://docs.stripe.com/billing/subscriptions/usage-based), Stripe. Supports: metered subscriptions and usage records.
- [FinOps Framework](https://www.finops.org/framework/), FinOps Foundation. Supports: unit economics and cost allocation.
- [SaaS Lens, AWS Well-Architected](https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/saas-lens.html), AWS. Supports: metering and billing guidance in SaaS.
- [Idempotent requests](https://docs.stripe.com/api/idempotent_requests), Stripe. Supports: idempotency for billing writes.
- [Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html), microservices.io. Supports: the command writes state and message in one local transaction; a relay publishes from the outbox.

## 12-security-and-zero-trust

### [01-threat-modeling-and-secure-design.md](12-security-and-zero-trust/01-threat-modeling-and-secure-design.md)

- [OWASP Threat Modeling Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Threat_Modeling_Cheat_Sheet.html), OWASP. Supports: the four questions, quoted from the Threat Modeling Manifesto, and the phases that answer them.
- [OWASP Threat Modeling](https://community.owasp.org/Threat_Modeling), OWASP. Supports: threat modeling as identifying, communicating and understanding threats and mitigations.
- [Threat Modeling Tool: STRIDE categories](https://learn.microsoft.com/en-us/azure/security/develop/threat-modeling-tool-threats), Microsoft. Supports: STRIDE definitions and mitigations.
- [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/), OWASP, ASVS 5.0.0 published 30 May 2025, read 2026-12-14. Supports: the standard as the reference for what verified means.
- [OWASP SAMM](https://owaspsamm.org/), OWASP. Supports: program-level security practices including design review.
- [NIST SP 800-218, Secure Software Development Framework](https://csrc.nist.gov/pubs/sp/800/218/final), NIST. Supports: secure design and review practices.

### [02-identity-authorization-and-zero-trust.md](12-security-and-zero-trust/02-identity-authorization-and-zero-trust.md)

- [NIST SP 800-207: Zero Trust Architecture](https://csrc.nist.gov/pubs/sp/800/207/final), NIST. Supports: the seven tenets and the policy decision and enforcement model.
- [Microsoft zero trust guidance](https://learn.microsoft.com/en-us/security/zero-trust/zero-trust-overview), Microsoft. Supports: verify explicitly, least privilege, assume breach.
- [RFC 6749: OAuth 2.0](https://www.rfc-editor.org/rfc/rfc6749.html) and [RFC 9700: OAuth 2.0 Security Best Current Practice](https://www.rfc-editor.org/rfc/rfc9700.html), IETF. Supports: PKCE for public clients, exact redirect URI matching, and the discouragement of the implicit grant.
- [OpenID Connect Core 1.0](https://openid.net/specs/openid-connect-core-1_0.html), OpenID Foundation. Supports: the ID token and its claims.
- [OWASP API Security Top 10](https://api-security.owasp.org/editions/2023/en/0x11-t10), OWASP. Supports: broken object level authorization and related API risks.
- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html), OWASP. Supports: authorization enforced on the server, not the client.
- [NIST SP 800-63B](https://pages.nist.gov/800-63-3/sp800-63b.html), NIST. Supports: authenticator and MFA requirements.

### [03-application-and-api-security-controls.md](12-security-and-zero-trust/03-application-and-api-security-controls.md)

- [OWASP Top 10:2025](https://owasp.org/Top10/2025/0x00_2025-Introduction/), OWASP, read 2026-12-14. Supports: the ten 2025 categories, and the note that SSRF is folded into A01. The 2021 edition was cited in an earlier draft and is superseded.
- [OWASP API Security Top 10:2023](https://api-security.owasp.org/editions/2023/en/0x11-t10), OWASP. Supports: all ten API categories, read on the edition page, including API1 broken object level authorization and API7 server-side request forgery.
- [OWASP Cheat Sheet Series](https://cheatsheetseries.owasp.org/), OWASP. Supports: per-control implementation guidance.
- [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/), OWASP, ASVS 5.0.0 published 30 May 2025, read 2026-12-14. Supports: verification requirements for designing, developing and testing an application.
- [RFC 8446: TLS 1.3](https://www.rfc-editor.org/rfc/rfc8446.html) and [RFC 9457: Problem Details](https://www.rfc-editor.org/rfc/rfc9457.html), IETF. Supports: problem details as a standard error body.
- [NIST SP 800-53 Rev. 5](https://csrc.nist.gov/pubs/sp/800/53/r5/final), NIST. Supports: control catalogue for regulated environments.

### [04-supply-chain-secrets-and-secure-delivery.md](12-security-and-zero-trust/04-supply-chain-secrets-and-secure-delivery.md)

- [NIST SP 800-218: Secure Software Development Framework](https://csrc.nist.gov/pubs/sp/800/218/final), NIST. Supports: supply chain practice areas.
- [SLSA specification v1.2, build requirements](https://slsa.dev/spec/v1.2/build-requirements), OpenSSF, read 2026-12-14. Supports: the L1 to L3 build levels, provenance strength and isolation strength. Version 1.2 is the approved specification; v1.0 and v1.1 are retired.
- [CycloneDX](https://cyclonedx.org/) and [SPDX](https://spdx.dev/). Support: SBOM formats.
- [Sigstore](https://www.sigstore.dev/) and [in-toto](https://in-toto.io/), both read 2026-12-14. Supports: signing and verifying software provenance (Sigstore), and recording which steps ran, by whom and in what order (in-toto).
- [Sigstore keyless signing](https://docs.sigstore.dev/cosign/signing/overview/), read 2026-12-14. Supports: keyless signing that associates an identity rather than a key, Fulcio issuing short-lived certificates bound to an OpenID Connect identity, and Rekor as a signature transparency log.
- [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html), OWASP. Supports: secret lifecycle rules.
- [Azure Key Vault best practices](https://learn.microsoft.com/en-us/azure/key-vault/general/best-practices), Microsoft. Supports: managed secret store practice.
- [NIST SP 800-57 Part 1 Rev. 5](https://csrc.nist.gov/pubs/sp/800/57/pt1/r5/final), NIST. Supports: key management lifecycle.

## 13-reliability-and-observability

### [01-slos-error-budgets-and-alerting.md](13-reliability-and-observability/01-slos-error-budgets-and-alerting.md)

- [Site Reliability Engineering, table of contents](https://sre.google/sre-book/table-of-contents/), Google. Supports: SLI, SLO and SLA definitions, and the four golden signals.
- [Embracing Risk](https://sre.google/sre-book/embracing-risk/), Google SRE book. Supports: error budgets.
- [Implementing SLOs](https://sre.google/workbook/implementing-slos/), Google SRE workbook. Supports: user-centric SLI selection.
- [Alerting on SLOs](https://sre.google/workbook/alerting-on-slos/), Google SRE workbook. Supports: multi-window burn-rate alerting.
- [Monitoring Distributed Systems](https://sre.google/sre-book/monitoring-distributed-systems/), Google SRE book. Supports: the four golden signals.

### [02-resilience-patterns-and-failure-containment.md](13-reliability-and-observability/02-resilience-patterns-and-failure-containment.md)

- [Circuit Breaker](https://martinfowler.com/bliki/CircuitBreaker.html), Martin Fowler; [Circuit Breaker pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/circuit-breaker), Microsoft. Supports: failure threshold opens the breaker; reset returns it to closed.
- [Retry pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/retry), [Bulkhead pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/bulkhead), [Throttling pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/throttling), [Queue-Based Load Leveling](https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling), [Health Endpoint Monitoring](https://learn.microsoft.com/en-us/azure/architecture/patterns/health-endpoint-monitoring), Microsoft. Supports: retry handles transient failures when connecting to a service or network resource.
- [Timeouts, retries, and backoff with jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/) and [Avoiding fallback in distributed systems](https://aws.amazon.com/builders-library/avoiding-fallback-in-distributed-systems/), AWS Builders' Library. Supports: timeouts, retries and backoff with jitter for transient failures.
- [Handling Overload](https://sre.google/sre-book/handling-overload/), Google SRE book. Supports: load shedding and criticality.
- [Disaster Recovery Options in the Cloud](https://docs.aws.amazon.com/whitepapers/latest/disaster-recovery-workloads-on-aws/disaster-recovery-options-in-the-cloud.html), AWS whitepaper chapter, read 2026-12-14. Supports: the four strategy names and choosing between them by RTO and RPO.
- [Architecture strategies for disaster recovery](https://learn.microsoft.com/en-us/azure/well-architected/reliability/disaster-recovery), Microsoft Azure Well-Architected Framework. Supports: RTO and RPO definitions, drills and restore testing.
- [Principles of Chaos Engineering](https://principlesofchaos.org/) and [Azure Chaos Studio](https://learn.microsoft.com/en-us/azure/chaos-studio/chaos-studio-overview), Microsoft. Supports: experiments with a stated hypothesis against a steady state.

### [03-observability-and-telemetry.md](13-reliability-and-observability/03-observability-and-telemetry.md)

- [What is OpenTelemetry](https://opentelemetry.io/docs/what-is-opentelemetry/) and [semantic conventions](https://opentelemetry.io/docs/concepts/semantic-conventions/), OpenTelemetry. Supports: standard instrumentation and attribute naming.
- [Monitoring Distributed Systems](https://sre.google/sre-book/monitoring-distributed-systems/), Google SRE book. Supports: the four golden signals and symptom-based alerting.
- [Alerting on SLOs](https://sre.google/workbook/alerting-on-slos/), Google SRE workbook. Supports: SLI, SLO, SLA definitions; burn-rate alerting over multiple windows.
- [The Twelve-Factor App: Logs](https://12factor.net/logs), Adam Wiggins. Supports: logs as event streams.
- [Azure Monitor OpenTelemetry](https://learn.microsoft.com/en-us/azure/azure-monitor/app/opentelemetry-overview), Microsoft. Supports: exporting OpenTelemetry traces, metrics and logs to Azure Monitor.

### [04-incident-response-and-learning.md](13-reliability-and-observability/04-incident-response-and-learning.md)

- [Postmortem Culture: Learning from Failure](https://sre.google/sre-book/postmortem-culture/), Google SRE book. Supports: blameless postmortem practice.
- [Managing Incidents](https://sre.google/sre-book/managing-incidents/), Google SRE book. Supports: incident roles and communication.
- [Embracing Risk](https://sre.google/sre-book/embracing-risk/), Google SRE book. Supports: error budget policy.
- [Principles of Chaos Engineering](https://principlesofchaos.org/). Supports: turning incidents into repeatable experiments.
- [NIST SP 800-61](https://csrc.nist.gov/pubs/sp/800/61/r3/final), NIST. Supports: incident handling lifecycle for security incidents.

## 14-scale-and-performance

### [01-capacity-estimation-and-latency-numbers.md](14-scale-and-performance/01-capacity-estimation-and-latency-numbers.md)

- [Latency Comparison Numbers](https://gist.githubusercontent.com/jboner/2841832/raw), credited to Jeff Dean and originally Peter Norvig, around 2012 with later additions. Source of every figure in the table, read in plain text on 2026-12-14, including the California to Netherlands round trip. The table documents no measurement methodology, so the figures are presented as historical illustrative estimates. The interactive version by Colin Scott presents the same list and is script-driven, so it is not the source of record here. Supports: historical illustrative estimates for cache, memory, SSD, disk, datacenter round trip and a California to N....
- [Managing load](https://sre.google/workbook/managing-load/), Google SRE workbook. Supports: demand, capacity and headroom framing.
- [Handling Overload](https://sre.google/sre-book/handling-overload/), Google SRE book. Supports: behaviour at saturation.
- [Caching guidance](https://learn.microsoft.com/en-us/azure/architecture/best-practices/caching), Microsoft Azure Architecture Center. Supports: cache behaviour under load.
- [Caching challenges and strategies](https://aws.amazon.com/builders-library/caching-challenges-and-strategies/), AWS Builders' Library. Supports: stampede and invalidation failure modes.
- [Azure Architecture Center patterns](https://learn.microsoft.com/en-us/azure/architecture/patterns/), Microsoft. Supports: cache-aside and sharding patterns.

### [02-caching-strategies.md](14-scale-and-performance/02-caching-strategies.md)

- [Caching guidance](https://learn.microsoft.com/en-us/azure/architecture/best-practices/caching), Microsoft Azure Architecture Center. Supports: cache types, expiration and consistency trade-offs.
- [Cache-Aside pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cache-aside), Microsoft. Supports: read and write path options.
- [Caching challenges and strategies](https://aws.amazon.com/builders-library/caching-challenges-and-strategies/), AWS Builders' Library. Supports: stampede, invalidation and failure behaviour.
- [Materialized View pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/materialized-view), Microsoft. Supports: precomputed views as a cache variant.
- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: read models as deliberate caches with rebuild paths.

### [03-sharding-partitioning-and-consistent-hashing.md](14-scale-and-performance/03-sharding-partitioning-and-consistent-hashing.md)

- [Sharding pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/sharding), Microsoft. Supports: shard key selection, hot partitions, shard maps.
- [MongoDB sharding](https://www.mongodb.com/docs/manual/sharding/), MongoDB. Supports: hashed and ranged shard keys.
- [Cassandra architecture](https://cassandra.apache.org/doc/latest/cassandra/architecture/), Apache Cassandra. Supports: ring topology and partitioners.
- [Consistent Hashing](https://tom-e-white.com/2007/11/consistent-hashing.html), Tom White. Supports: the ring algorithm.
- [Dynamo paper](https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf), DeCandia et al. Supports: consistent hashing with virtual nodes in production.
- [RFC 9562: UUIDs](https://www.rfc-editor.org/rfc/rfc9562.html) and [ULID spec](https://github.com/ulid/spec). Support: globally unique, time-ordered identifiers.

### [04-queues-backpressure-and-rate-limiting.md](14-scale-and-performance/04-queues-backpressure-and-rate-limiting.md)

- [Queue-Based Load Leveling pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling), Microsoft. Supports: a queue smoothing load between producer and consumer.
- [Throttling pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/throttling), Microsoft. Supports: rate limiting approaches.
- [Handling Overload](https://sre.google/sre-book/handling-overload/), Google SRE book. Supports: load shedding and criticality.
- [Timeouts, retries, and backoff with jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/) and [Exponential Backoff and Jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/), AWS. Supports: timeouts, retries and backoff with jitter for transient failures.
- [Rate limit policy](https://learn.microsoft.com/en-us/azure/api-management/rate-limit-policy), Azure API Management. Supports: call counts per subscription and time window, with a 429 when exhausted.
- [Apache Kafka documentation](https://kafka.apache.org/documentation/). Supports: pull-based consumption and consumer lag.
