# Bounded context card

Copy one card per bounded context into `docs/contexts/<context-name>.md`. Keep it to one page.
Revisit when the context's responsibilities, team or integrations change.

---

## {Context name}

**Purpose:** {One or two sentences: what business capability this context provides and why it
exists.}

**Subdomain and type:** {Subdomain name} — {core | supporting | generic}

**Strategy:** {build with rich model | build simply | buy/SaaS | open source | outsource}

**Owning team:** {team name} ({stream-aligned | platform | complicated subsystem})

### Ubiquitous language

| Term | Meaning in this context | Differs from |
|------|-------------------------|--------------|
| {Customer} | {A party with an active delivery contract} | {Sales: a prospect in the pipeline} |

### Business decisions and rules

- {Key rules this context enforces, e.g. "A parcel can only be dispatched to a verified address".}

### Inbound

| Message / call | Type | From | Pattern |
|----------------|------|------|---------|
| {ScheduleDelivery} | command | {Ordering} | {customer-supplier} |

### Outbound

| Message / call | Type | To | Pattern |
|----------------|------|----|---------|
| {ParcelDispatched.v1} | event | {Tracking, Invoicing} | {open host service / published language} |

### Data owned (source of truth)

- {Shipment, delivery route, delivery attempts}

### Data used but owned elsewhere

- {Customer address (from Accounts, cached copy via events)}

### Upstream dependencies and protection

- {ERP: anticorruption layer translating ERP item codes to Shipping product references}

### Quality attributes

- {Availability target, latency budget, data residency, compliance obligations}

### Open questions / hotspots

- {Unresolved question from EventStorming, with an owner}

### Decisions

- {Links to ADRs that shaped this boundary}
