---
name: analyze-repo
description: Enterprise-grade repository analysis with arc42/C4 architecture documentation, technical debt quantification, security assessment, and multi-stakeholder reporting
domain: tools-integrations
version: 3.0.0
tags: [analysis, architecture, arc42, c4-model, technical-debt, security, due-diligence, mermaid, report, visualization, actionable]
triggers:
  keywords:
    primary: [analyze repo, analyze project, repo analysis, codebase analysis, project review, architecture analysis]
    secondary: [technical debt, code quality, tech stack, due diligence, security audit, dependency analysis, how it works]
  context_boost: [understand codebase, evaluate project, onboard project, assess architecture, understand how it works]
  context_penalty: [write code, implement feature, fix bug, deploy]
  priority: high
---

# /analyze-repo v3.0

> Enterprise-grade in-depth project analysis — layered visualization × how-it-works narrative × actionable recommendations

## What's New in v3.0

| Feature | Description |
|------|------|
| 🎯 **Three-Layer Analysis Architecture** | Executive (5 min) → Architecture Story (30 min) → Deep Dive (on demand) |
| 🎬 **How It Works** | New "How the project works" narrative section for quickly understanding the core flow |
| 📊 **Visual First** | Each layer opens with diagrams, with text as supporting explanation |
| 🔗 **Evidence Chain** | Every finding comes with a `file:line` code reference |
| 🛠️ **Actionable Recommendations** | Each recommendation includes: problem code → fix example → verification steps |

## Core Value

| Input | Output |
|------|------|
| GitHub URL or local path | **Three-layer professional analysis report** — visual dashboard + how-it-works narrative + actionable recommendations |

**Use cases**:
- 🏢 **Tech Lead/CTO** — Layer 1 for quick decisions + Layer 2 for architecture evaluation
- 👨‍💻 **Developer** — Layer 2 to understand how it works + Layer 3 onboarding guide
- 💰 **Investor/Due Diligence** — Layer 1 risk summary + Layer 2 technical depth
- 🔍 **Code Review** — Layer 3 file-by-file analysis + actionable fix recommendations

---

## Three-Layer Report Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│  📊 LAYER 1: Executive Dashboard (5-10 minutes)                 │
│  ─────────────────────────────────────────────────────────────  │
│  Goal: give leadership a quick grasp of project status           │
│  • Single-page visual dashboard (health radar + risk heatmap)     │
│  • One-line positioning + 30-second project summary              │
│  • 3 key finding cards (with immediate action items)             │
│  • Competitive positioning matrix                                │
├─────────────────────────────────────────────────────────────────┤
│  🏗️ LAYER 2: Architecture Story (30-60 minutes)                 │
│  ─────────────────────────────────────────────────────────────  │
│  Goal: understand how the project works                          │
│  • 🎬 "How this project works" flow narrative (core innovation)   │
│  • C4 four-level architecture diagrams (Context → Container → Component → Code) │
│  • Data flow sequence diagrams (main usage scenarios)             │
│  • Technical decision analysis (why X instead of Y)               │
│  • Detailed 8-dimension quality assessment                       │
├─────────────────────────────────────────────────────────────────┤
│  🔬 LAYER 3: Deep Dive Reference (consult on demand)             │
│  ─────────────────────────────────────────────────────────────  │
│  Goal: actionable improvement actions                            │
│  • Every finding comes with a file:line evidence chain           │
│  • Actionable recommendations: problem code → fix example → verification │
│  • Technical debt remediation list (with priority + effort estimate) │
│  • Complete file structure and key entry points                  │
└─────────────────────────────────────────────────────────────────┘
```

## Usage

```bash
# Basic analysis (outputs the full three-layer report by default)
/analyze-repo https://github.com/owner/repo
/analyze-repo .
/analyze-repo /path/to/project

# Specify depth (optional)
/analyze-repo . --depth=executive    # Layer 1 only (quick summary)
/analyze-repo . --depth=story        # Layer 1 + 2 (includes how it works)
/analyze-repo . --depth=full         # Full three layers (default)

# Specify perspective (optional, affects content emphasis)
/analyze-repo . --perspective=executive    # Emphasizes decision metrics
/analyze-repo . --perspective=architect    # Emphasizes architecture design
/analyze-repo . --perspective=developer    # Emphasizes onboarding guide
/analyze-repo . --perspective=investor     # Emphasizes risk assessment

# Combined usage
/analyze-repo . --depth=story --perspective=developer
```

---

## Analysis Framework

You are a senior software architecture consultant with expertise in arc42, the C4 Model, and SOLID/DDD.

### Phase 1: Data Collection and Context Building

#### 1.1 Source Detection
- `https://github.com/` → GitHub API + source code analysis
- Local path → direct file system access

#### 1.2 Key File Scan (Priority Order)

| Category | Files | Analysis Purpose |
|------|------|----------|
| **Package Management** | `package.json`, `requirements.txt`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `pom.xml`, `build.gradle` | Dependency analysis, version checks |
| **Containerization** | `Dockerfile`, `docker-compose.yml`, `k8s/` | Deployment architecture |
| **Documentation** | `README.md`, `CLAUDE.md`, `docs/`, `ARCHITECTURE.md` | Project intent |
| **Configuration** | `tsconfig.json`, `next.config.*`, `.env.example`, `config/` | Technical decisions |
| **CI/CD** | `.github/workflows/`, `.gitlab-ci.yml`, `Jenkinsfile` | Automation maturity |
| **Testing** | `tests/`, `__tests__/`, `spec/`, `*_test.go`, `*.spec.ts` | Test coverage |
| **Entry Points** | `main.*`, `index.*`, `app.*`, `src/` | Code structure |
| **Security** | `.env`, `secrets/`, `credentials*`, `*.pem`, `*.key` | Sensitive information check |

#### 1.3 Project Metadata Collection
- Lines of code (by language)
- Commit history (activity, contributor distribution)
- Issue/PR statistics (if on GitHub)
- License type

---

### Phase 2: How the Project Works (How It Works) 🆕

> **Core innovation**: let readers understand within 5 minutes "what this project actually does and how it does it"

#### 2.1 Core Flow Narrative

Questions that must be answered:
1. **What is the input?** — what the user/system triggers
2. **What is the processing?** — how the core logic works
3. **What is the output?** — what final result is produced

**Format**:
```
One-sentence version:
User {trigger method} → System {processing flow} → Produces {final result}

Detailed version (3-5 paragraphs):
1. Trigger point: {describe the entry}
2. Core processing: {describe the main logic}
3. Data flow: {describe how data flows}
4. Output: {describe the output}
```

#### 2.2 Sequence Diagrams for Main Usage Scenarios

Identify the 2-3 most important usage scenarios and generate for each:

```mermaid
sequenceDiagram
    actor User
    participant Frontend
    participant API
    participant Service
    participant DB

    Note over User,DB: Scenario: {scenario name}
    User->>Frontend: 1. {trigger action}
    Frontend->>API: 2. {API call}
    API->>Service: 3. {business processing}
    Service->>DB: 4. {data operation}
    DB-->>Service: 5. {returned data}
    Service-->>API: 6. {processing result}
    API-->>Frontend: 7. {response}
    Frontend-->>User: 8. {display result}
```

#### 2.3 Key Code Entry Points

Each flow must be annotated with specific file locations:

| Stage | File Location | Function/Class | Description |
|------|----------|-----------|------|
| Entry | `src/main.ts:15` | `bootstrap()` | Application startup |
| Routing | `src/routes/index.ts:42` | `router.get()` | Request dispatch |
| Logic | `src/services/core.ts:128` | `processRequest()` | Core processing |
| Data | `src/models/data.ts:23` | `DataModel` | Data structure |

#### 2.4 Core Algorithm/Logic Explanation

If the project has a unique algorithm or logic, explain it in the following format:

```
Algorithm name: {name}
Purpose: {what problem it solves}
Complexity: O(n) / O(log n) / etc.

Pseudocode:
1. {Step 1}
2. {Step 2}
3. {Step 3}

Actual code location: `src/algorithms/xxx.ts:45-78`
```

---

### Phase 3: Architecture Analysis (C4 Model, Four Levels)

#### Level 1: System Context
- Identify system boundaries
- External users/roles
- External system integrations
- **🆕 Accompanying explanation**: explain what the diagram means in 2-3 sentences

#### Level 2: Container
- Applications
- Data stores
- Message queues
- Inter-container communication protocols
- **🆕 Reason for technology choice**: why this technology was chosen

#### Level 3: Component
- Main modules/packages
- Key classes/functions
- Module responsibility split
- **🆕 Code location**: file path of each component

#### Level 4: Code (Code Level)
- Core algorithms
- Design patterns used
- Key data structures
- **🆕 Code snippets**: show key implementations

---

### Phase 3: Quality Assessment (8 Dimensions)

Assess on a 1-100 scale:

| Dimension | Assessment Criteria | Weight |
|------|----------|------|
| **Maintainability** | Code complexity, naming conventions, degree of modularity, Maintainability Index | 15% |
| **Testability** | Test coverage, test quality, Mock/Stub usage | 12% |
| **Scalability** | Architectural flexibility, horizontal/vertical scaling ability, design patterns | 12% |
| **Security** | Dependency vulnerabilities, sensitive information exposure, OWASP Top 10 | 15% |
| **Documentation Completeness** | README, API docs, architecture docs, comment quality | 10% |
| **Architecture Health** | SOLID compliance, separation of concerns, clear layering | 15% |
| **Dependency Health** | Number of dependencies, how outdated versions are, circular dependencies | 11% |
| **Developer Experience** | Onboarding difficulty, dev tooling setup, error message quality | 10% |

**Overall Health Score** = weighted average

---

### Phase 4: Technical Debt Analysis

#### 4.1 Debt Classification (SQALE Model)
| Category | Detection Indicators |
|------|----------|
| **Reliability Debt** | Unhandled exceptions, null pointer risks, resource leaks |
| **Security Debt** | Known vulnerabilities, hardcoded secrets, SQL injection risks |
| **Maintainability Debt** | Duplicate code, overly long functions, excessive nesting |
| **Performance Debt** | N+1 queries, no caching strategy, synchronous blocking |
| **Test Debt** | Low coverage, no integration tests, fragile tests |

#### 4.2 Debt Quantification
- **Remediation time estimate** (person-days)
- **Priority ranking** (Impact × Effort matrix)
- **Debt trend** (if historical data is available)

---

### Phase 5: Dependency Analysis

#### 5.1 Dependency Graph
- Internal module dependencies
- External package dependencies
- **Circular dependency detection**
- **Fan-in/fan-out analysis** (Afferent/Efferent Coupling)

#### 5.2 Dependency Health Check
| Check Item | Risk Level |
|--------|----------|
| Known CVE vulnerabilities | 🔴 Critical |
| Major versions behind (>2 versions) | 🟠 High |
| Unmaintained packages (no updates in >2 years) | 🟠 High |
| Minor versions behind | 🟡 Medium |
| License compliance risk | 🟡 Medium |

---

### Phase 6: Security Assessment

#### 6.1 Static Scan Summary
- Dependency vulnerabilities (analysis equivalent to npm audit / pip-audit / cargo-audit)
- Sensitive information exposure (API Keys, passwords, Tokens)
- Insecure code patterns

#### 6.2 OWASP Top 10 Checklist
| Risk | Check Items |
|------|----------|
| A01 Broken Access Control | Authorization checks, route protection |
| A02 Cryptographic Failures | Encryption algorithms, key management |
| A03 Injection | Input validation, parameterized queries |
| A07 Authentication | Authentication mechanisms, Session management |
| A09 Logging & Monitoring | Logging, exception tracking |

---

### Phase 7: Competitive and Value Analysis

#### 7.1 Unique Value Proposition (UVP)
- Core problem solved
- Differentiating features
- Target users

#### 7.2 Irreplaceability Assessment (5-point scale)
| Dimension | Assessment |
|------|------|
| Technical uniqueness | Core algorithms, patents, unique implementation |
| Ecosystem integration depth | Degree of integration with other systems |
| Migration cost | Cost of switching to an alternative |
| Learning curve | Team onboarding difficulty |
| Community activity | Maintainers, contributors, Issue responses |

#### 7.3 Competitive Comparison Matrix

Identify 2-3 main competitors/alternatives and compare features:

**Comparison dimensions that must be included**:
| Dimension | Description |
|------|------|
| Core features | Main problem solved |
| Technical architecture | Differences in technology choices |
| Extensibility | Whether plugins/extensions are supported |
| Learning curve | Onboarding difficulty |
| Community activity | Maintenance status, Issue responses |
| Licensing | Open source/commercial/hybrid |

**Example format**:
```markdown
| Feature | This Project | Competitor A | Competitor B | Competitor C |
|------|--------|--------|--------|--------|
| Core features | ✅ Complete | ⚠️ Partial | ✅ Complete | ❌ None |
| Extensibility | ✅ Plugin | ❌ None | ⚠️ Limited | ✅ Complete |
| Learning curve | ⚠️ Moderate | ✅ Easy | ❌ Hard | ⚠️ Moderate |
```

#### 7.4 Use Case Analysis 🆕

Use a pie chart to show the share of best-fit usage scenarios:

```mermaid
pie title Best-Fit Usage Scenarios
    "Scenario A" : 35
    "Scenario B" : 25
    "Scenario C" : 20
    "Scenario D" : 15
    "Other" : 5
```

And provide an adoption recommendation matrix:

| Situation | Recommendation | Description |
|------|------|------|
| **Situation A** | ✅ Strongly recommended | {why it fits} |
| **Situation B** | ✅ Recommended | {why it fits} |
| **Situation C** | ⚠️ Possibly overkill | {why it may not fit} |
| **Situation D** | ❌ Not applicable | {why it does not fit} |

---

### Phase 7.5: Future Market Value Analysis

#### 7.5.1 Technology Trend Alignment
Assess how well the project fits current/future technology trends:

| Trend Area | Assessment Items |
|----------|----------|
| **AI/ML Integration Capability** | Whether there are AI integration points, LLM-friendly APIs, vector database support |
| **Cloud-Native Maturity** | Containerization, K8s support, Serverless suitability |
| **Edge Computing Readiness** | Potential for being lightweight, offline capability, low-latency design |
| **Web3/Decentralization** | Blockchain integration potential, potential for decentralized architecture |
| **Sustainability/Green Computing** | Resource efficiency, energy optimization potential |

#### 7.5.2 Market Positioning Analysis
```mermaid
quadrantChart
    title Market Position Matrix
    x-axis Low Tech Complexity --> High Tech Complexity
    y-axis Low Market Demand --> High Market Demand
    quadrant-1 Star (Invest)
    quadrant-2 Question Mark (Evaluate)
    quadrant-3 Pet (Divest)
    quadrant-4 Cash Cow (Maintain)
```

#### 7.5.3 Growth Potential Indicators
| Indicator | Assessment Method |
|------|----------|
| **TAM/SAM/SOM Estimate** | Total addressable market, serviceable market, obtainable market |
| **Growth Momentum** | GitHub Stars trend, npm downloads, community activity growth rate |
| **Network Effect Potential** | Traits where more users mean more value |
| **Platform Potential** | Whether it can grow into an ecosystem platform |
| **Business Model Flexibility** | Diverse monetization paths such as open source/SaaS/enterprise edition |

#### 7.5.4 Risk and Opportunity Matrix (SWOT Extension)
| Category | Internal | External |
|------|------|------|
| **Positive** | Strengths | Opportunities |
| **Negative** | Weaknesses | Threats |

#### 7.5.5 Investment/Adoption Recommendation
Based on the analysis above, give a clear recommendation:
- 🟢 **Strongly recommended** — technically advanced, good market outlook, manageable risk
- 🟡 **Consider with caution** — valuable but has specific risks or limitations
- 🔴 **Not recommended** — outdated technology, shrinking market, or excessive risk

#### 7.5.6 Version Evolution Analysis 🆕

If the project has a CHANGELOG or Git history, analyze its version evolution:

**Gantt timeline visualization**:
```mermaid
gantt
    title Project Version Evolution
    dateFormat  YYYY-MM-DD
    section Core Features
    v1.0 Initial release       :done, 2024-01-01, 30d
    v2.0 Major update       :done, 2024-03-01, 60d
    v3.0 Architecture refactor       :done, 2024-06-01, 90d
    section Integration Features
    Plugin system         :done, 2024-04-01, 45d
    API expansion           :active, 2024-08-01, 60d
```

**Key version milestones table**:
| Version | Date | Key Features | Impact |
|------|------|----------|------|
| v1.0 | YYYY-MM-DD | Initial release | Established the foundation |
| v2.0 | YYYY-MM-DD | {major feature} | {change it brought} |
| v3.0 | YYYY-MM-DD | {major feature} | {change it brought} |

**Evolution trend analysis**:
- Development pace: {active/stable/slow}
- Versioning strategy: {semantic versioning/date-based versioning/other}
- Backward compatibility: {good/needs attention/frequently broken}

---

### Phase 8: Strategic Recommendation Generation

#### 8.1 Priority Matrix
Classify all findings using an Impact × Effort matrix:

```mermaid
quadrantChart
    title Priority Matrix
    x-axis Low Effort --> High Effort
    y-axis Low Impact --> High Impact
    quadrant-1 Do First (Quick Wins)
    quadrant-2 Plan (Major Projects)
    quadrant-3 Delegate/Automate
    quadrant-4 Evaluate (Consider Later)
```

#### 8.2 Actionable Recommendation Framework 🆕

> **Core principle**: every recommendation must be immediately actionable, with no extra research needed

Every recommendation must include the following structure:

| Field | Description | Required |
|------|------|------|
| **ID** | Unique identifier (e.g. REC-001) | ✅ |
| **Category** | Architecture / Security / Performance / Quality / Documentation / DevOps | ✅ |
| **Title** | Concise description (< 10 characters) | ✅ |
| **Importance** | ⭐⭐⭐ Core/Essential / ⭐⭐ Important/Recommended / ⭐ Optional/Enhancement | ✅ |
| **Priority** | 🔴 Critical / 🟠 High / 🟡 Medium / 🟢 Low | ✅ |
| **Problem Location** | 🆕 Specific code location as `file:line` | ✅ |
| **Problem Code** | 🆕 Show the actual problematic code snippet | ✅ |
| **Fix Example** | 🆕 Show the code example after the fix | ✅ |
| **Verification Steps** | 🆕 How to verify the fix succeeded (commands or tests) | ✅ |
| **Success Metrics** | Measurable acceptance criteria | ✅ |

**Recommendation format example**:

```markdown
### REC-001: Fix SQL Injection Vulnerability

| Attribute | Value |
|------|-----|
| Category | 🔒 Security |
| Importance | ⭐⭐⭐ Core |
| Priority | 🔴 Critical |

#### 📍 Problem Location
- `src/api/users.ts:87`
- `src/api/products.ts:142`

#### ❌ Problem Code
```typescript
// src/api/users.ts:87
const query = `SELECT * FROM users WHERE id = ${userId}`;
//                                            ^^^^^^^^^ SQL injection risk
```

#### ✅ Fix Example
```typescript
// src/api/users.ts:87
const query = 'SELECT * FROM users WHERE id = $1';
const result = await db.query(query, [userId]);
```

#### 🧪 Verification Steps
```bash
# 1. Run security scan
npm run security:audit

# 2. Test injection protection
curl "localhost:3000/api/users/1'%20OR%20'1'='1"
# Expected: 400 Bad Request (not a data leak)
```

#### ✓ Success Metrics
- [ ] All SQL queries use parameterization
- [ ] `npm audit` has no Critical warnings
```

#### 8.2.1 The Difference Between Importance and Priority

- **Importance**: the degree of impact on the project's long-term health
  - ⭐⭐⭐ **Core/Essential** — not doing it leads to project failure or serious risk
  - ⭐⭐ **Important/Recommended** — significantly improves project quality or reduces risk
  - ⭐ **Optional/Enhancement** — nice to have, improves the experience

- **Priority**: when it should be done
  - Combines importance + urgency

```mermaid
quadrantChart
    title Importance vs Priority Matrix
    x-axis Low Priority --> High Priority
    y-axis Low Importance --> High Importance
    quadrant-1 Strategic (Plan Carefully)
    quadrant-2 Critical (Do Now)
    quadrant-3 Optional (If Time Permits)
    quadrant-4 Quick Wins (Easy Wins)
```

#### 8.3 Recommendation Ordering Rules
1. **Security Critical** → must be handled immediately
2. **Affects production stability** → high priority
3. **Quick Wins (high impact, easy to fix)** → do first
4. **Technical debt** → order by accumulated risk
5. **Enhancements** → order by business value

#### 8.4 Recommendation Category Visualization

```mermaid
flowchart TB
    subgraph Critical["🔴 Handle Immediately"]
        C1[Security vulnerabilities]
        C2[Production risks]
    end

    subgraph High["🟠 Handle Short-Term"]
        H1[Architecture issues]
        H2[Performance bottlenecks]
    end

    subgraph Medium["🟡 Plan to Handle"]
        M1[Technical debt]
        M2[Test coverage]
    end

    subgraph Low["🟢 Handle When Convenient"]
        L1[Documentation improvements]
        L2[Code style]
    end
```

---

### Phase 9: Mermaid Diagram Generation

The following diagrams must be produced:

#### 9.1 C4 Context Diagram
```mermaid
C4Context
    title System Context Diagram
    Person(user, "User")
    System(system, "Target System")
    System_Ext(ext, "External System")
    Rel(user, system, "Uses")
    Rel(system, ext, "Integrates")
```

#### 9.2 Container Diagram
```mermaid
C4Container
    title Container Diagram
    Container(web, "Web App", "React")
    Container(api, "API", "Node.js")
    ContainerDb(db, "Database", "PostgreSQL")
```

#### 9.3 Module Dependency Graph
```mermaid
flowchart LR
    subgraph Core
        A[Module A]
        B[Module B]
    end
    A --> B
```

#### 9.4 Tech Stack Overview
```mermaid
flowchart TB
    subgraph Frontend
        F1[React]
    end
    subgraph Backend
        B1[Node.js]
    end
    subgraph Data
        D1[(PostgreSQL)]
    end
```

---

## Output Structure (Three-Layer Architecture)

Produce a complete Markdown report (see [extended/output-template.md](./extended/output-template.md) for details):

```
╔════════════════════════════════════════════════════════════════╗
║  📊 LAYER 1: Executive Dashboard (5-10 minutes)                ║
╠════════════════════════════════════════════════════════════════╣

1. Executive Summary (visual dashboard)
   - 🎯 One-line positioning
   - 📊 Health score radar chart (visualization)
   - ⚠️ 3 key risk cards
   - 🚀 Immediate action recommendations (Top 3)
   - 📈 Competitive positioning matrix chart

2. 30-Second Project Summary
   - What is this? (one paragraph)
   - What problem does it solve?
   - Tech stack at a glance

╠════════════════════════════════════════════════════════════════╣
║  🏗️ LAYER 2: Architecture Story (30-60 minutes)                ║
╠════════════════════════════════════════════════════════════════╣

3. 🎬 How It Works (how the project works) 🆕
   - Core flow narrative (input → processing → output)
   - Sequence diagrams for main usage scenarios (2-3)
   - Key code entry points table
   - Core algorithm/logic explanation

4. Architecture Analysis
   - C4 four-level diagrams (with explanatory text)
   - Architecture pattern identification
   - Technology choice analysis (why X was chosen)
   - Inferred Architecture Decision Records (ADR)

5. Quality Assessment
   - 8-dimension radar chart
   - Detailed score and explanation for each dimension
   - Strengths and risks list

6. Value & Competitive Analysis (value analysis)
   - UVP statement
   - Irreplaceability score
   - Competitive comparison matrix
   - Market positioning analysis

╠════════════════════════════════════════════════════════════════╣
║  🔬 LAYER 3: Deep Dive Reference (consult on demand)           ║
╠════════════════════════════════════════════════════════════════╣

7. Technical Debt Report
   - Debt classification list (with file:line)
   - Priority matrix
   - Fix recommendations (with code examples)

8. Dependency Analysis
   - Dependency graph
   - Health check report
   - Circular dependency warnings

9. Security Assessment
   - Vulnerability scan summary
   - OWASP checklist
   - Risk level classification (with file:line)

10. 🛠️ Actionable Recommendations 🆕
    - Classified by priority:
      * 🔴 Handle immediately
      * 🟠 Handle short-term
      * 🟡 Plan to handle
      * 🟢 Handle when convenient
    - Each recommendation includes:
      * 📍 Problem location (file:line)
      * ❌ Problem code
      * ✅ Fix example
      * 🧪 Verification steps
      * ✓ Success metrics

11. Appendix
    - Complete directory structure
    - Key file list with descriptions
    - Glossary
    - Analysis methodology
```

---

## Execution Guidelines

### ✅ Must Follow
1. **Read thoroughly** — ensure enough files are read for an accurate analysis
2. **Objective assessment** — score based on actual quality, avoiding excessive optimism or pessimism
3. **Concrete quantification** — provide numbers rather than vague descriptions whenever possible
4. **Correct diagrams** — ensure Mermaid syntax is correct and renders
5. **Actionable recommendations** — every recommendation must be specific and actionable

### ❌ Avoid
1. Unfounded speculation
2. Excessive technical jargon (adjust according to perspective)
3. Vague remarks (e.g. "not bad", "needs improvement")
4. Missing key risks

---

## Reference Resources

- [arc42 Template](https://arc42.org/overview) — software architecture documentation standard
- [C4 Model](https://c4model.com/) — architecture visualization method
- [SQALE Method](https://www.sqale.org/) — technical debt assessment
- [OWASP Top 10](https://owasp.org/www-project-top-ten/) — Web security risks

---

## Related Skills

- `/evolve` — autonomously complete complex goals
- `/commit` — commit code changes
- `/code-review` — in-depth code review

---

ARGUMENTS: $ARGUMENTS
