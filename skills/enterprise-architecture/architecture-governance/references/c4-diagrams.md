# C4 diagrams

The C4 model is a hierarchical, notation-independent and tooling-independent way to diagram
software architecture. It uses a small set of abstractions and "zoom levels" so that different
audiences get the right amount of detail.

## Abstractions

| Abstraction | Meaning in practice |
|-------------|---------------------|
| Person | A human user or role (customer, back-office clerk, administrator). |
| Software system | The highest level of abstraction that delivers value to people; usually owned by one team. |
| Container | A separately runnable or deployable unit that executes code or stores data: a web app, API, function app, database, queue, blob container. Not "Docker container" specifically. |
| Component | A grouping of related functionality behind an interface inside one container. |
| Code | Classes, functions, tables; usually generated, rarely drawn by hand. |

## Diagram types

| Diagram | Shows | Typical audience | Draw it? |
|---------|-------|------------------|----------|
| System context | The system in scope, its users and the other systems it talks to | Everyone, including non-technical | Always |
| Container | The containers inside the system, their technology and how they communicate | Architects, developers, operations | Always |
| Component | Components inside one container | Developers of that container | Only for complex containers |
| Code | Code structure inside a component | Developers | Rarely; generate it |
| System landscape | All systems and people across the enterprise or domain | Enterprise architecture, leadership | Once per enterprise or domain |
| Dynamic | How elements collaborate at runtime for one scenario | Developers, reviewers | For important or tricky flows |
| Deployment | How containers map to infrastructure in an environment | Operations, platform, security | For each production topology |

The C4 site's own advice: you do not need all four levels; system context and container diagrams
are sufficient for most teams.

## Notation rules that prevent confusion

- Give every diagram a title, a type and a scope ("Container diagram for Order Management").
- Add a key/legend for shapes, colours, line styles and border styles.
- Label every element with name, type and one-line responsibility; add technology for containers.
- Label every relationship with intent and, for containers, protocol ("Publishes OrderPlaced
  events [AMQP]"). Unlabelled arrows are the most common source of misreading.
- Make arrows unidirectional and consistent (who initiates, or which way data flows; pick one).
- Show external systems in a different style from the system in scope.

## Diagrams as code

Keep diagrams as text in the repository so they change with the code and are reviewed in pull
requests. When choosing a tool, the C4 site suggests asking two questions: drag-and-drop or
diagrams as code, and diagramming (each picture drawn separately) or modelling (one model,
many generated views). Modelling tools keep views consistent with each other; plain diagramming
tools are quicker to start.

Mermaid has native C4 diagram types (`C4Context`, `C4Container`, `C4Component`, `C4Dynamic`,
`C4Deployment`) whose syntax is compatible with the PlantUML C4 library. Its documentation notes
that layout follows statement order and that some features (legends, tags, links) are not
implemented, so add a key in the surrounding text.

```mermaid
C4Container
  title Container diagram for Order Management
  Person(customer, "Customer", "Places and tracks orders")
  System_Ext(payments, "Payment Provider", "Authorises card payments")
  System(billing, "Billing", "Finance team; invoices customers")
  Container_Boundary(oms, "Order Management") {
    Container(web, "Web App", "SPA", "Ordering UI")
    Container(api, "Order API", ".NET", "Validates and stores orders")
    ContainerDb(db, "Order DB", "SQL database", "Orders and order lines")
    ContainerQueue(bus, "Order Events", "Message broker topic", "OrderPlaced, OrderCancelled")
  }
  Rel(customer, web, "Uses", "HTTPS")
  Rel(web, api, "Calls", "JSON/HTTPS")
  Rel(api, db, "Reads/writes", "SQL")
  Rel(api, payments, "Authorises payment", "HTTPS")
  Rel(api, bus, "Publishes OrderPlaced", "AMQP")
  Rel(bus, billing, "Delivers OrderPlaced", "AMQP")
```

If the renderer in use does not support C4 syntax, draw the same elements as a plain flowchart
with the type in each label ("Order API [Container: .NET]").

## Applying C4 on Azure

- At container level, name the Azure service as the technology ("[Container: Azure Functions]",
  "[Container: Azure SQL Database]", "[Container: Service Bus topic]") rather than drawing Azure
  icons for everything. Icons belong on deployment diagrams.
- Use deployment diagrams for regions, virtual networks, private endpoints and availability
  zones; keep those details out of the container diagram.
- Put the system landscape next to your service catalogue so ownership is visible.

## Review checklist

- [ ] Title, type, scope and key on every diagram.
- [ ] Every element has name, type, responsibility; containers have technology.
- [ ] Every relationship is labelled with intent and protocol.
- [ ] External systems are visually distinct.
- [ ] Diagrams are stored as code and changed in the same PR as the architecture.
- [ ] No diagram is older than the last structural change it should reflect.
