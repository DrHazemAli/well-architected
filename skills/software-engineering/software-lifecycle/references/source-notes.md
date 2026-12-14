# Source notes: exact claims behind the lifecycle model

These notes record the exact passages used. The standard and framework pages were read in full
where publicly accessible; the ISO 12207:2017 and ISO 42010:2022 full texts are paywalled, so the
public 2008 ISO 12207 PDF, the 2017 summary and the ISO 42010 sample are used and labelled.

## ISO/IEC/IEEE 12207:2008

Read: the full public PDF, 138 pages, including the process architecture, technical processes,
configuration management, verification and validation, operation, maintenance and disposal.

Exact claims:

- The standard “establishes a common framework for software life cycle processes” covering
  acquisition, supply, development, operation, maintenance and disposal.
- The technical processes are stakeholder requirements definition, system requirements analysis,
  system architectural design, implementation, system integration, system qualification testing,
  software installation, software acceptance support, software operation, software maintenance and
  software disposal.
- Stakeholder requirements outcomes include: “traceability of stakeholder requirements to
  stakeholders and their needs is achieved.”
- System requirements outcomes include: “consistency and traceability are established between the
  system requirements and the customer’s requirements baseline.”
- Architectural design outcomes include: “the requirements allocated to the system elements and
  their interfaces are traceable to the customer’s requirements baseline” and “consistency and
  traceability between the system requirements and system architecture design is maintained.”
- Configuration management outcomes include baselines, controlled changes, controlled released
  items, and status “made available throughout the life cycle.”
- Verification purpose: “confirm that each software work product and/or service of a process or
  project properly reflects the specified requirements.”
- Validation purpose: “confirm that the requirements for a specific intended use of the software
  work product are fulfilled.”
- Disposal purpose: “end the existence of a system’s software entity”; outcomes include a disposal
  strategy, destruction or storage, an agreed environment and records for knowledge retention.
- Maintenance outcomes include a maintenance strategy, impact analysis, updated documentation,
  tests that show requirements are not compromised, migration and communication.

## ISO/IEC/IEEE 12207:2017 summary (arc42)

Read: the full page. The 2017 edition is paywalled; this is a standards summary, not the standard
text.

Exact claims:

- The standard defines processes, activities and tasks “during the acquisition, development,
  operation, maintenance, and disposal of software systems.”
- Process categories: Agreement, Organizational Project-Enabling, Technical Management, Technical.
- Technical processes: stakeholder requirements definition, requirements analysis, architectural
  design, implementation, integration, verification, validation, operation, maintenance, disposal.
- Quality attributes include traceability, consistency, configuration management, verification and
  validation.
- The standard supports waterfall, iterative, agile and DevOps through process tailoring.

## ISO/IEC/IEEE 42010:2022 sample

Read: the accessible 15-page sample, including the conceptual model and stakeholders/concerns.

Exact claim:

> “During the entity of interest’s life cycle, concerns can arise at any time including (but not
> limited to) during conceptualization, when design choices are made, from construction or
> implementation, through deployment, operation, transfer of ownership, retirement and disposal.”

Also: the architecture description is a work product for stakeholders and their concerns, and the
standard requires recording architecture decisions and rationale (Clause 6.10).

## SEBoK: Software Engineering in the Systems Engineering Life Cycle

Read: the full article.

Exact claims:

- SWEBOK describes the life cycle of a software product as “analysis and design, construction,
  testing, operation, maintenance, and eventually retirement or replacement.”
- The relationship between systems and software processes involves “concurrency, iteration and
  recursion”; software requirements and architecture run alongside system requirements and
  architecture, and software integration and test run alongside system integration, verification
  and validation.
- Product and Service Life Management includes service life extension, capability updates,
  modernization, and “system Disposal and Retirement.”

## AWS Well-Architected Framework

Read: the full page.

Exact claims:

- “Conduct Well-Architected reviews at key milestones in the workload lifecycle.”
- “Design for change rather than designing for a fixed end state.”
- Evolutionary architecture means making decisions reversible, using data to inform decisions,
  testing changes through experimentation and treating architecture as a living artifact.
- Architecture governance records decisions in “a lightweight, consistent format (such as
  architecture decision records).”

## Microsoft Azure Well-Architected: Performance efficiency

Read: the full quick-links page.

Exact claims:

- “Negotiate realistic performance targets.”
- “Design to meet capacity requirements.”
- “Achieve and sustain performance.”
- “Improve efficiency through optimization.”
- How-to guidance covers setting targets, capacity planning, collecting performance data, scaling
  and partitioning, continuous optimization, performance testing and performance incidents.

## Thoughtworks: Fitness function-driven development

Read: the full article.

Exact claims:

- An architectural fitness function describes “how close an architecture is to achieving an
  architectural aim.”
- Fitness function-driven development introduces “continuous feedback for architectural conformance
  and inform the development process as it happens, rather than after the fact.”
- Fitness functions “can help organizations avoid organic architectural drift.”
- Examples include code quality, resiliency, observability, performance, compliance, security and
  operability (runbook, README, alerts, tracing IDs).

## Jepsen: Consistency Models

Read: the full page.

Exact claims:

- A consistency model is a set of histories; it defines which histories are legal.
- Strict serializable implies serializability and linearizability; linearizability implies
  sequential; sequential implies causal; causal implies read-your-writes and monotonic reads.
- Snapshot isolation and repeatable read are incomparable; snapshot isolation permits write skew.

## microservices.io: Saga and Transactional outbox

Read: both full pages.

Exact claims:

- A saga is a “reliably coordinated sequence of local transactions” with compensating transactions;
  it maintains data consistency across services without distributed transactions, and lacks
  isolation.
- The outbox stores the message in the database in the same transaction as the state change; a
  separate relay publishes it; the relay may publish twice, so consumers must be idempotent.

## What is editorial

The eight stage names, the artifact kinds and the gate matrix are our synthesis. The standard
anchors are the ISO 12207 technical processes, ISO 42010 life-cycle concerns, SWEBOK/SEBoK stages,
and the AWS/Microsoft/Thoughtworks feedback practices. The policy choices (which evidence is
required at which stage) are stated as policy, not as standard requirements.
