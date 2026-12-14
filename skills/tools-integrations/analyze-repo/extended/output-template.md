# Output Template v3.0

> Three-layer architecture: Executive Dashboard → Architecture Story → Deep Dive Reference

Complete Markdown report template:

```markdown
# Project Analysis Report: {project name}

> Analysis date: {YYYY-MM-DD}
> Analysis version: v3.0
> Analysis tool: Claude Code analyze-repo Skill

---

# 📊 LAYER 1: Executive Dashboard

> Estimated reading time: 5-10 minutes

---

## 1. Executive Summary

### One-Line Positioning

> {Describe the project's core function, target users and unique value in one sentence}

### Health Score Overview

```
Overall health score: {score}/100  {health grade}

Maintainability             ████████░░  {score1}/100
Testability                 ███████░░░  {score2}/100
Scalability                 ██████░░░░  {score3}/100
Security                    █████████░  {score4}/100
Documentation Completeness  ███████░░░  {score5}/100
Architecture Health         ████████░░  {score6}/100
Dependency Health           ██████░░░░  {score7}/100
Developer Experience        ███████░░░  {score8}/100
```

### Key Findings (Top 5)

| # | Finding | Impact | Urgency |
|---|------|------|--------|
| 1 | {finding1} | {impact} | 🔴 |
| 2 | {finding2} | {impact} | 🟠 |
| 3 | {finding3} | {impact} | 🟠 |
| 4 | {finding4} | {impact} | 🟡 |
| 5 | {finding5} | {impact} | 🟢 |

### Immediate Action Recommendations

1. 🔴 **{action1}** — {reason} → [See REC-001](#rec-001)
2. 🟠 **{action2}** — {reason} → [See REC-002](#rec-002)
3. 🟡 **{action3}** — {reason} → [See REC-003](#rec-003)

---

## 2. 30-Second Project Summary

### What Is This?

> {One paragraph describing the nature and purpose of the project}

### What Problem Does It Solve?

| Problem | This Project's Solution |
|------|--------------|
| {problem1} | {solution1} |
| {problem2} | {solution2} |

### Tech Stack at a Glance

```mermaid
flowchart LR
    subgraph Frontend
        F["{frontend_tech}"]
    end
    subgraph Backend
        B["{backend_tech}"]
    end
    subgraph Data
        D[("{database}")]
    end
    subgraph Infra
        I["{infrastructure}"]
    end
    F --> B --> D
    B --> I
```

### Competitive Positioning

```mermaid
quadrantChart
    title Competitive Positioning Matrix
    x-axis Low Complexity --> High Complexity
    y-axis Low Market Demand --> High Market Demand
    quadrant-1 Star Product
    quadrant-2 Rising Potential
    quadrant-3 Marginal Product
    quadrant-4 Cash Cow
    "{This Project}": [{x}, {y}]
    "{Competitor A}": [{x}, {y}]
    "{Competitor B}": [{x}, {y}]
```

---

# 🏗️ LAYER 2: Architecture Story

> Estimated reading time: 30-60 minutes

---

## 3. 🎬 How It Works (How the Project Works)

### Core Flow Narrative

**One-sentence version**:
> User {trigger method} → System {processing flow} → Produces {final result}

**Detailed explanation**:

{2-3 paragraphs describing the project's core operating logic}

### Main Usage Scenarios

#### Scenario 1: {scenario name}

```mermaid
sequenceDiagram
    actor User
    participant Frontend
    participant API
    participant Service
    participant DB

    Note over User,DB: {scenario description}
    User->>Frontend: 1. {action}
    Frontend->>API: 2. {API call}
    API->>Service: 3. {processing}
    Service->>DB: 4. {data operation}
    DB-->>Service: 5. {return}
    Service-->>API: 6. {result}
    API-->>Frontend: 7. {response}
    Frontend-->>User: 8. {display}
```

#### Scenario 2: {scenario name}

```mermaid
sequenceDiagram
    {similar format}
```

### Key Code Entry Points

| Stage | File Location | Function/Class | Responsibility |
|------|----------|-----------|------|
| 🚪 Entry | `{file}:{line}` | `{function}` | {description} |
| 🛣️ Routing | `{file}:{line}` | `{function}` | {description} |
| ⚙️ Logic | `{file}:{line}` | `{function}` | {description} |
| 💾 Data | `{file}:{line}` | `{class}` | {description} |

### Core Algorithm/Logic

**{algorithm name}**

Purpose: {what problem it solves}

```
Pseudocode:
1. {Step 1}
2. {Step 2}
3. {Step 3}
```

Actual code location: `{file}:{start_line}-{end_line}`

---

## 4. Project Overview

### Basic Information

| Item | Content |
|------|------|
| Project name | {name} |
| Description | {description} |
| Primary language | {language} ({percentage}%) |
| Lines of code | {total_loc} |
| License | {license} |
| Created | {created_at} |
| Last updated | {updated_at} |
| GitHub Stars | {stars} |
| Contributors | {contributors_count} |

### Tech Stack Summary

| Category | Technology | Version |
|------|------|------|
| Programming languages | {languages} | {versions} |
| Frameworks | {frameworks} | {versions} |
| Build tools | {build_tools} | {versions} |
| Test frameworks | {test_frameworks} | {versions} |
| Databases | {databases} | {versions} |
| Infrastructure | {infra} | - |

### Project Lifecycle Stage

```mermaid
flowchart LR
    A[🌱 Startup] --> B[📈 Growth]
    B --> C[🏢 Mature]
    C --> D[🔧 Maintenance]
    D --> E[📉 Decline]

    style {current_stage} fill:#4CAF50,color:#fff
```

**Current stage**: {stage_name}
**Basis for judgment**: {stage_reason}

---

## 5. Architecture Analysis

### 5.1 System Context Diagram (C4 Level 1)

> **Diagram explanation**: {2-3 sentences explaining what this diagram shows}

```mermaid
C4Context
    title System Context Diagram - {project name}

    Person(user, "End User", "Main role using the system")
    Person(admin, "Administrator", "System administrator")

    System(system, "{project name}", "Core system description")

    System_Ext(ext1, "External System 1", "Third-party service")
    System_Ext(ext2, "External System 2", "Data source")

    Rel(user, system, "Uses")
    Rel(admin, system, "Manages")
    Rel(system, ext1, "Integrates", "API")
    Rel(system, ext2, "Reads", "HTTP")
```

### 5.2 Container Diagram (C4 Level 2)

> **Diagram explanation**: {2-3 sentences explaining what this diagram shows}

```mermaid
C4Container
    title Container Diagram - {project name}

    Person(user, "User")

    System_Boundary(system, "{project name}") {
        Container(web, "Web Application", "React/Vue", "User interface")
        Container(api, "API Server", "Node.js/Python", "Business logic processing")
        Container(worker, "Background Worker", "Same tech stack", "Asynchronous task processing")
        ContainerDb(db, "Database", "PostgreSQL", "Persistent storage")
        ContainerDb(cache, "Cache", "Redis", "Cache layer")
    }

    Rel(user, web, "Uses", "HTTPS")
    Rel(web, api, "Calls", "REST/GraphQL")
    Rel(api, db, "Reads/writes")
    Rel(api, cache, "Caches")
    Rel(api, worker, "Dispatches tasks", "Message Queue")
```

### 5.3 Component Diagram (C4 Level 3)

> **Diagram explanation**: {2-3 sentences explaining what this diagram shows}

```mermaid
C4Component
    title Component Diagram - API Server

    Container_Boundary(api, "API Server") {
        Component(routes, "Routes/Controllers", "Handles HTTP requests")
        Component(services, "Services", "Business logic")
        Component(repos, "Repositories", "Data access")
        Component(models, "Models", "Data models")
        Component(utils, "Utilities", "Shared utilities")
    }

    Rel(routes, services, "Calls")
    Rel(services, repos, "Uses")
    Rel(repos, models, "Operates on")
    Rel(services, utils, "Uses")
```

### 5.4 Architecture Pattern Identification

**Main architecture pattern**: {pattern_name}

| Pattern | Description | Degree of Fit |
|------|------|--------|
| {pattern1} | {description} | ✅ High |
| {pattern2} | {description} | ⚠️ Partial |
| {pattern3} | {description} | ❌ None |

### 5.5 Main Components and Responsibilities

| Component | Path | Responsibility | Dependencies |
|------|------|------|------|
| {component1} | `src/{path}` | {responsibility} | {deps} |
| {component2} | `src/{path}` | {responsibility} | {deps} |

### 5.6 Technology Choice Analysis 🆕

> **Why were these technologies chosen?**

| Technology | Choice | Why It Was Chosen | Alternatives |
|------|------|------------|----------|
| Language | {lang} | {reason} | {alternatives} |
| Framework | {framework} | {reason} | {alternatives} |
| Database | {db} | {reason} | {alternatives} |
| Deployment | {deploy} | {reason} | {alternatives} |

### 5.7 Inferred Architecture Decision Records (ADR)

| ADR | Decision | Possible Reason | Impact |
|-----|------|----------|------|
| ADR-001 | Chose {framework} | {reason} | {impact} |
| ADR-002 | Adopted {pattern} | {reason} | {impact} |

### 5.8 Directory Structure

```
{project name}/
├── src/                    # Source code
│   ├── components/         # UI components
│   ├── services/           # Business logic
│   ├── models/             # Data models
│   └── utils/              # Utility functions
├── tests/                  # Tests
├── docs/                   # Documentation
├── config/                 # Configuration
└── package.json            # Package management
```

---

## 6. Quality Assessment

### 6.1 Eight-Dimension Radar Chart

```mermaid
%%{init: {'theme': 'base'}}%%
pie showData
    title Quality Dimensions Distribution
    "Maintainability" : {score1}
    "Testability" : {score2}
    "Scalability" : {score3}
    "Security" : {score4}
    "Documentation Completeness" : {score5}
    "Architecture Health" : {score6}
    "Dependency Health" : {score7}
    "Developer Experience" : {score8}
```

### 6.2 Detailed Score per Dimension

#### 6.2.1 Maintainability ({score1}/100)

| Metric | Score | Description |
|------|------|------|
| Code complexity | {sub_score} | Average Cyclomatic Complexity |
| Naming conventions | {sub_score} | Consistency and readability |
| Degree of modularity | {sub_score} | Adherence to the single responsibility principle |
| Duplicate code | {sub_score} | Adherence to the DRY principle |

**Strengths**: {strengths}
**Risks**: {risks}

#### 6.2.2 Testability ({score2}/100)

| Metric | Score | Description |
|------|------|------|
| Test coverage | {coverage}% | Percentage of code covered |
| Test quality | {sub_score} | Effectiveness of test cases |
| Mock usage | {sub_score} | Degree of dependency isolation |

#### 6.2.3 Scalability ({score3}/100)

| Metric | Score | Description |
|------|------|------|
| Architectural flexibility | {sub_score} | Ease of adding new features |
| Horizontal scaling | {sub_score} | Ability to deploy multiple instances |
| Design patterns | {sub_score} | Use of extensibility patterns |

#### 6.2.4 Security ({score4}/100)

| Metric | Score | Description |
|------|------|------|
| Dependency vulnerabilities | {sub_score} | Number and severity of CVEs |
| Sensitive information | {sub_score} | Exposure risk |
| Input validation | {sub_score} | Protection against injection attacks |

#### 6.2.5 Documentation Completeness ({score5}/100)

| Metric | Score | Description |
|------|------|------|
| README | {sub_score} | Quality of the project description |
| API docs | {sub_score} | Interface documentation |
| Code comments | {sub_score} | Internal documentation |

#### 6.2.6 Architecture Health ({score6}/100)

| Metric | Score | Description |
|------|------|------|
| SOLID compliance | {sub_score} | Adherence to design principles |
| Separation of concerns | {sub_score} | Clarity of layering |
| Dependency direction | {sub_score} | Adherence to dependency rules |

#### 6.2.7 Dependency Health ({score7}/100)

| Metric | Score | Description |
|------|------|------|
| Number of dependencies | {sub_score} | Number of direct dependencies |
| Version freshness | {sub_score} | Share of outdated dependencies |
| Circular dependencies | {sub_score} | Number of circular dependencies |

#### 6.2.8 Developer Experience ({score8}/100)

| Metric | Score | Description |
|------|------|------|
| Onboarding difficulty | {sub_score} | Newcomer onboarding time |
| Development tools | {sub_score} | Completeness of tooling setup |
| Error messages | {sub_score} | Readability of errors |

### 6.3 Strengths and Risks Summary

#### Strengths ✅
1. {strength1}
2. {strength2}
3. {strength3}

#### Risks ⚠️
1. {risk1}
2. {risk2}
3. {risk3}

---

## 7. Value & Competitive Analysis

### 7.1 Problems the Project Solves

| Problem | Pain Level | Existing Solutions | This Project's Advantage |
|------|----------|--------------|------------|
| {problem1} | 🔴 High | {alternatives} | {advantage} |
| {problem2} | 🟠 Medium | {alternatives} | {advantage} |

### 7.2 Unique Value Proposition (UVP)

> **"{one-sentence UVP}"**

Core value:
1. **{value1}** — {description}
2. **{value2}** — {description}
3. **{value3}** — {description}

### 7.3 Irreplaceability Assessment

| Dimension | Score | Description |
|------|------|------|
| Technical uniqueness | ★★★★☆ | {description} |
| Ecosystem integration depth | ★★★☆☆ | {description} |
| Migration cost | ★★★★☆ | {description} |
| Learning curve | ★★★☆☆ | {description} |
| Community activity | ★★★★★ | {description} |

**Overall irreplaceability score: {X.X}/5**

### 7.4 Competitive Comparison Matrix

> **Compare 3-6 main competitors/alternatives in detail**

| Dimension | This Project | {Competitor A} | {Competitor B} | {Competitor C} |
|------|--------|---------|---------|---------|
| **Core features** | {description} | {description} | {description} | {description} |
| **Technical architecture** | {description} | {description} | {description} | {description} |
| **Extensibility** | ✅ Plugin system | ⚠️ Limited | ❌ None | ✅ Complete |
| **Learning curve** | 🟡 Moderate | 🟢 Low | 🔴 High | 🟡 Moderate |
| **Community activity** | ⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐ | ⭐⭐⭐ |
| **Licensing** | MIT | Apache-2.0 | GPL-3.0 | Commercial |
| **Last updated** | {date} | {date} | {date} | {date} |

**Selection advice**:
- Choose **this project** if: {applicable scenario}
- Choose **{Competitor A}** if: {applicable scenario}
- Choose **{Competitor B}** if: {applicable scenario}

### 7.5 Use Case Analysis

> **Use a pie chart to show the share of best-fit usage scenarios**

```mermaid
pie title Best-Fit Usage Scenarios
    "{Scenario A}" : 35
    "{Scenario B}" : 30
    "{Scenario C}" : 20
    "{Scenario D}" : 15
```

**Scenario descriptions**:

| Scenario | Recommendation Rating | Description |
|------|----------|------|
| {Scenario A} | ⭐⭐⭐⭐⭐ | {why it is especially suitable} |
| {Scenario B} | ⭐⭐⭐⭐ | {why it is suitable} |
| {Scenario C} | ⭐⭐⭐ | {constraints} |
| {Scenario D} | ⭐⭐ | {caveats} |

**Adoption recommendation matrix**:

| Your Situation | Recommendation | Reason |
|----------|------|------|
| {Situation 1} | 🟢 Strongly recommended | {reason} |
| {Situation 2} | 🟡 Consider with caution | {reason} |
| {Situation 3} | 🔴 Not recommended | {reason} |

### 7.6 Version Evolution Analysis

> **If the project has a CHANGELOG or Git history, analyze its version evolution**

#### Version Timeline

```mermaid
gantt
    title Project Version Evolution
    dateFormat  YYYY-MM-DD
    section Major Versions
    v1.0 Initial Release     :done, v1, 2024-01-01, 30d
    v2.0 Major Rewrite       :done, v2, 2024-02-01, 60d
    v3.0 Current             :active, v3, 2024-04-01, 90d
    section Milestones
    Core Features Complete   :milestone, m1, 2024-01-30, 0d
    Production Ready         :milestone, m2, 2024-03-31, 0d
```

#### Key Version Milestones

| Version | Date | Key Features | Impact |
|------|------|----------|------|
| v1.0 | {date} | {feature description} | 🌱 Laid the foundation |
| v2.0 | {date} | {feature description} | 📈 Major improvements |
| v3.0 | {date} | {feature description} | 🚀 Current stable release |

#### Evolution Trend Analysis

- **Development activity**: {high/medium/low}, {N} commits in the past 6 months
- **Release frequency**: one release every {N} weeks on average
- **Breaking Changes**: {M} breaking changes in the past {N} versions
- **Future direction**: based on Issues/Roadmap, expected {direction description}

---

# 🔬 LAYER 3: Deep Dive Reference

> Consult on demand; includes specific code locations and actionable recommendations

---

## 8. Technical Debt Report

### 8.1 Debt Overview

| Category | Item Count | Estimated Remediation Time | Risk Level |
|------|--------|--------------|----------|
| Reliability debt | {count} | {days} person-days | 🔴 |
| Security debt | {count} | {days} person-days | 🔴 |
| Maintainability debt | {count} | {days} person-days | 🟠 |
| Performance debt | {count} | {days} person-days | 🟡 |
| Test debt | {count} | {days} person-days | 🟡 |
| **Total** | **{total}** | **{total_days} person-days** | - |

### 8.2 Debt Details (with Code Locations)

#### Reliability Debt

| ID | Issue | Location | Risk | Remediation Time |
|----|------|------|------|----------|
| TD-001 | {issue} | `{file}:{line}` | 🔴 | {hours}h |

#### Security Debt

| ID | Issue | Location | Risk | Remediation Time |
|----|------|------|------|----------|
| TD-002 | {issue} | `{file}:{line}` | 🔴 | {hours}h |

#### Maintainability Debt

| ID | Issue | Location | Risk | Remediation Time |
|----|------|------|------|----------|
| TD-003 | {issue} | `{file}:{line}` | 🟠 | {hours}h |

### 8.3 Priority Matrix

```mermaid
quadrantChart
    title Technical Debt Priority
    x-axis Low Effort --> High Effort
    y-axis Low Impact --> High Impact
    quadrant-1 Quick Wins
    quadrant-2 Major Projects
    quadrant-3 Fill-ins
    quadrant-4 Thankless Tasks
    TD-001: [0.8, 0.9]
    TD-002: [0.3, 0.8]
    TD-003: [0.5, 0.5]
```

---

## 9. Dependency Analysis

### 9.1 Dependency Overview

| Type | Count |
|------|------|
| Direct dependencies | {direct_count} |
| Transitive dependencies | {transitive_count} |
| Dev dependencies | {dev_count} |
| **Total** | **{total_count}** |

### 9.2 Module Dependency Graph

```mermaid
flowchart LR
    subgraph Core["Core Modules"]
        A["{module1}"]
        B["{module2}"]
    end

    subgraph Services["Service Layer"]
        C["{service1}"]
        D["{service2}"]
    end

    subgraph Data["Data Layer"]
        E["{repo1}"]
    end

    A --> C
    B --> C
    C --> E
    D --> E

    %% Circular dependency warning
    %% C -.->|⚠️ Circular| A
```

### 9.3 Dependency Health Check

| Package | Current Version | Latest Version | Status | Risk |
|------|----------|----------|------|------|
| {package1} | {current} | {latest} | 🔴 CVE | Critical |
| {package2} | {current} | {latest} | 🟠 2+ versions behind | High |
| {package3} | {current} | {latest} | 🟡 Minor version behind | Medium |
| {package4} | {current} | {latest} | ✅ Latest | None |

### 9.4 Circular Dependency Warnings

| Cycle Path | Impact | Recommendation |
|----------|------|------|
| A → B → C → A | {impact} | {suggestion} |

### 9.5 License Compliance Check

| License Type | Package Count | Compliance Risk |
|----------|--------|----------|
| MIT | {count} | ✅ None |
| Apache-2.0 | {count} | ✅ None |
| GPL-3.0 | {count} | ⚠️ Possibly viral |
| Unknown | {count} | 🔴 Needs confirmation |

---

## 10. Security Assessment

### 10.1 Security Score: {score}/100

### 10.2 Vulnerability Scan Summary

| Severity | Count | Example |
|--------|------|------|
| 🔴 Critical | {count} | {example} |
| 🟠 High | {count} | {example} |
| 🟡 Medium | {count} | {example} |
| 🟢 Low | {count} | {example} |

### 10.3 OWASP Top 10 Check

| Risk | Status | Description |
|------|------|------|
| A01:2021 Broken Access Control | ✅/⚠️/🔴 | {detail} |
| A02:2021 Cryptographic Failures | ✅/⚠️/🔴 | {detail} |
| A03:2021 Injection | ✅/⚠️/🔴 | {detail} |
| A04:2021 Insecure Design | ✅/⚠️/🔴 | {detail} |
| A05:2021 Security Misconfiguration | ✅/⚠️/🔴 | {detail} |
| A06:2021 Vulnerable Components | ✅/⚠️/🔴 | {detail} |
| A07:2021 Authentication Failures | ✅/⚠️/🔴 | {detail} |
| A08:2021 Software and Data Integrity | ✅/⚠️/🔴 | {detail} |
| A09:2021 Logging Failures | ✅/⚠️/🔴 | {detail} |
| A10:2021 SSRF | ✅/⚠️/🔴 | {detail} |

### 10.4 Sensitive Information Check

| Type | Location | Risk | Recommendation |
|------|------|------|------|
| API Key exposure | `{file}` | 🔴 | Move to environment variables |
| Hardcoded password | `{file}` | 🔴 | Use secret management |

---

## 11. 🛠️ Actionable Recommendations

> **Every recommendation includes: problem location → problem code → fix example → verification steps**

### 11.1 Recommendation Summary Table

| ID | Title | Category | Importance | Priority | Problem Location |
|----|------|------|--------|--------|----------|
| REC-001 | {title} | Security | ⭐⭐⭐ | 🔴 | `{file}:{line}` |
| REC-002 | {title} | Architecture | ⭐⭐⭐ | 🟠 | `{file}:{line}` |
| REC-003 | {title} | Performance | ⭐⭐ | 🟡 | `{file}:{line}` |
| REC-004 | {title} | Quality | ⭐ | 🟢 | `{file}:{line}` |

### 11.2 Priority Matrix

```mermaid
quadrantChart
    title Recommendations Priority Matrix
    x-axis Low Urgency --> High Urgency
    y-axis Low Importance --> High Importance
    quadrant-1 Strategic
    quadrant-2 Critical
    quadrant-3 Optional
    quadrant-4 Quick Wins
    "REC-001": [0.9, 0.9]
    "REC-002": [0.7, 0.8]
    "REC-003": [0.4, 0.5]
    "REC-004": [0.2, 0.3]
```

---

### 🔴 Handle Immediately

#### REC-001: {title}

| Attribute | Value |
|------|-----|
| Category | 🔒 Security |
| Importance | ⭐⭐⭐ Core |
| Priority | 🔴 Critical |

##### 📍 Problem Location
- `{file1}:{line1}`
- `{file2}:{line2}`

##### ❌ Problem Code
```{language}
// {file}:{line}
{problematic_code}
//   ^^^^^^^^^ {problem explanation}
```

##### ✅ Fix Example
```{language}
// {file}:{line}
{fixed_code}
```

##### 🧪 Verification Steps
```bash
# 1. {step description}
{command1}

# 2. {step description}
{command2}
# Expected result: {expected}
```

##### ✓ Success Metrics
- [ ] {metric 1}
- [ ] {metric 2}

---

### 🟠 Handle Short-Term

#### REC-002: {title}

{same format as above...}

---

### 🟡 Plan to Handle

#### REC-003: {title}

{same format as above...}

---

### 🟢 Handle When Convenient

#### REC-004: {title}

{same format as above...}

---

## 12. Appendix

### A. Complete Directory Structure

```
{detailed directory structure}
```

### B. Key File List

| File | Purpose | Importance |
|------|------|--------|
| `{file1}` | {purpose} | ⭐⭐⭐ |
| `{file2}` | {purpose} | ⭐⭐ |

### C. Glossary

| Term | Definition |
|------|------|
| {term1} | {definition} |
| {term2} | {definition} |

### D. Analysis Methodology

This report uses the following analysis frameworks:

- **Architecture documentation**: [arc42](https://arc42.org/) + [C4 Model](https://c4model.com/)
- **Technical debt**: [SQALE](https://www.sqale.org/) method
- **Security assessment**: [OWASP Top 10](https://owasp.org/www-project-top-ten/)
- **Quality assessment**: custom 8-dimension model

### E. Score Bar Generation Reference

```
█ = 10 points
░ = empty slot

100/100 = ██████████
90/100  = █████████░
80/100  = ████████░░
70/100  = ███████░░░
60/100  = ██████░░░░
50/100  = █████░░░░░
```

---

*This report was automatically generated by Claude Code analyze-repo Skill v3.0*
*Analysis date: {YYYY-MM-DD}*
```

## Mermaid Diagram Example Collection

### C4 Context Diagram Example

```mermaid
C4Context
    title System Context Diagram - E-Commerce Platform

    Person(customer, "Customer", "End user who purchases products")
    Person(admin, "Admin", "Platform administrator")

    System(ecommerce, "E-Commerce Platform", "Online shopping platform")

    System_Ext(payment, "Payment Gateway", "Third-party payment")
    System_Ext(shipping, "Shipping Service", "Logistics service")
    System_Ext(email, "Email Service", "Email notifications")

    Rel(customer, ecommerce, "Browses, purchases", "HTTPS")
    Rel(admin, ecommerce, "Manages", "HTTPS")
    Rel(ecommerce, payment, "Processes payments", "API")
    Rel(ecommerce, shipping, "Creates orders", "API")
    Rel(ecommerce, email, "Sends notifications", "SMTP")
```

### Quality Radar Chart Alternative

```mermaid
pie showData
    title Quality Assessment
    "Maintainability (85)" : 85
    "Testability (70)" : 70
    "Scalability (75)" : 75
    "Security (60)" : 60
    "Documentation (50)" : 50
    "Architecture (80)" : 80
    "Dependencies (65)" : 65
    "DX (72)" : 72
```

### Technical Debt Trend

```mermaid
xychart-beta
    title "Technical Debt Trend"
    x-axis ["Q1", "Q2", "Q3", "Q4"]
    y-axis "Debt (person-days)" 0 --> 100
    bar [30, 45, 60, 80]
    line [30, 45, 60, 80]
```

### Dependency Graph

```mermaid
flowchart TB
    subgraph Frontend
        UI[UI Components]
        State[State Management]
        Router[Router]
    end

    subgraph Backend
        API[API Layer]
        Service[Service Layer]
        Repository[Repository]
    end

    subgraph Infrastructure
        DB[(Database)]
        Cache[(Redis)]
        Queue[Message Queue]
    end

    UI --> State
    UI --> Router
    State --> API

    API --> Service
    Service --> Repository
    Service --> Cache
    Service --> Queue

    Repository --> DB

    classDef warning fill:#ff9800,color:#fff
    classDef danger fill:#f44336,color:#fff
```
