# analyze-repo Skill v3.0

> Enterprise-grade in-depth project analysis tool — complete insight from code to business value

## Problems Solved

### Have you ever run into these dilemmas?

| Role | Pain Point |
|------|------|
| **New Engineer** | Takes over a project without knowing where to start; docs are outdated or don't exist at all |
| **Tech Lead** | Needs to quickly assess technical debt and risk, but has no objective metrics |
| **Architect** | Wants to understand the whole system, but can only manually read tens of thousands of lines of code |
| **Investor/PM** | Needs to assess project value, but the technical details are too complex |
| **Interviewer** | Wants to evaluate a candidate's Side Project, but time is limited |

### Problems with the Traditional Approach

- **Time-consuming**: manually analyzing a mid-sized project takes days or even weeks
- **Subjective**: assessment criteria vary from person to person, making comparison hard
- **Incomplete**: important aspects such as security and dependency health are easily missed
- **Lacks a business perspective**: technical reports can't be turned into business decisions

## Goals and Value

### Core Goal

**Produce a professional-grade project analysis report within 10 minutes**

This report enables:
- Engineers to get up to speed on the project quickly
- Managers to make technical decisions
- Investors to assess technical value
- Teams to identify risks and directions for improvement

### Value Provided

| Value | Description |
|------|------|
| **Saves Time** | Compresses days of manual analysis into 10 minutes |
| **Objective Assessment** | 8-dimension quantitative metrics that eliminate subjective bias |
| **Comprehensive Coverage** | From code quality to market value, all in one go |
| **Actionable Recommendations** | Not only points out problems, but also provides solutions and priorities |
| **Suits Multiple Roles** | One report, read from different perspectives |

## Core Features

| Feature | Description |
|------|------|
| **arc42 + C4 Architecture** | Industry-standard software architecture documentation + four-level visualization |
| **8-Dimension Quality Assessment** | Maintainability, testability, scalability, security, documentation, architecture, dependencies, DX |
| **Technical Debt Quantification** | SQALE model + remediation time estimates + priority matrix |
| **Security Assessment** | OWASP Top 10 + dependency vulnerability scanning + sensitive information detection |
| **Market Value Analysis** | TAM/SAM/SOM + technology trend alignment + SWOT + investment recommendation |
| **Multi-Perspective Reports** | Executive / Architect / Developer / Investor |

## Who Should Use It?

| Role | Usage Scenario | Recommended Perspective |
|------|----------|----------|
| **Executive** | Quickly understand project status, risks and investment value | `--perspective=executive` |
| **Architect** | In-depth analysis of architecture design, technical debt, improvement roadmap | `--perspective=architect` |
| **Developer** | Get up to speed on the project quickly, understand code structure and development workflow | `--perspective=developer` |
| **Investor** | Due Diligence, technical asset valuation, competitive analysis | `--perspective=investor` |

## Usage

```bash
# Analyze the current directory
/analyze-repo .

# Analyze a GitHub project
/analyze-repo https://github.com/owner/repo

# Analyze a local path
/analyze-repo /path/to/project

# Specify a perspective
/analyze-repo . --perspective=executive    # Executive summary
/analyze-repo . --perspective=architect    # In-depth architecture analysis
/analyze-repo . --perspective=developer    # Developer onboarding guide
/analyze-repo . --perspective=investor     # Due Diligence report
/analyze-repo . --perspective=full         # Full report (default)
```

## Report Structure

The full report contains 11 main sections:

```
1. Executive Summary
   └── One-line positioning + health score + key findings + immediate actions

2. Project Overview
   └── Basic information + tech stack + lifecycle stage

3. Architecture Analysis (C4 Model)
   ├── Level 1: System Context
   ├── Level 2: Container
   ├── Level 3: Component
   └── Level 4: Code (optional)

4. Quality Assessment (8 dimensions)
   ├── Maintainability / Testability / Scalability / Security
   └── Documentation Completeness / Architecture Health / Dependency Health / DX

5. Technical Debt Report
   └── SQALE classification + quantitative estimates + priority matrix

6. Dependency Analysis
   └── Dependency graph + health check + circular dependencies + license compliance

7. Security Assessment
   └── Vulnerability scanning + OWASP Top 10 + sensitive information

8. Value & Competitive Analysis
   └── UVP + irreplaceability + competitive comparison + adoption recommendation

9. Market Future Value Analysis
   └── Technology trend alignment + TAM/SAM/SOM + SWOT + investment recommendation

10. Strategic Recommendations
    └── Priority matrix + timeline roadmap + detailed recommendations

11. Appendix
    └── Directory structure + key files + glossary + methodology
```

## Assessment Framework

### 8-Dimension Quality Assessment (1-100 points)

| Dimension | Weight | Question Answered | Assessment Criteria |
|------|------|------------|----------|
| Maintainability | 15% | Is the code easy to change? | Complexity, naming, modularity, Maintainability Index |
| Testability | 12% | Is test coverage sufficient? | Coverage, test quality, Mock usage |
| Scalability | 12% | Can it handle 10x traffic? | Architectural flexibility, horizontal scaling, design patterns |
| Security | 15% | Are there security vulnerabilities? | Dependency vulnerabilities, sensitive information, OWASP |
| Documentation Completeness | 10% | Can newcomers understand it? | README, API docs, comments |
| Architecture Health | 15% | Are there design problems? | SOLID, separation of concerns, dependency direction |
| Dependency Health | 11% | Are dependencies stable? | Count, versions, circular dependencies |
| Developer Experience | 10% | Is development smooth? | Onboarding difficulty, tooling setup, error messages |

### Technical Debt Classification (SQALE Model)

| Category | Detection Indicators |
|------|----------|
| Reliability Debt | Unhandled exceptions, null pointers, resource leaks |
| Security Debt | Known vulnerabilities, hardcoded secrets, injection risks |
| Maintainability Debt | Duplicate code, overly long functions, excessive nesting |
| Performance Debt | N+1 queries, no caching, synchronous blocking |
| Test Debt | Low coverage, no integration tests, fragile tests |

### Recommendation Priority Framework

**Importance** (long-term impact on the project):

| Importance | Description |
|--------|------|
| ⭐⭐⭐ Core/Essential | Not doing it leads to project failure or serious risk |
| ⭐⭐ Important/Recommended | Significantly improves quality or reduces risk |
| ⭐ Optional/Enhancement | Nice to have, improves the experience |

**Priority** (when to do it):

| Priority | Timeline |
|--------|--------|
| 🔴 Critical | Immediately (within this week) |
| 🟠 High | Short-term (1-3 months) |
| 🟡 Medium | Mid-term (3-6 months) |
| 🟢 Low | Long-term (6-12 months) |

## File Structure

```
analyze-repo/
├── SKILL.md              # Core Skill definition
├── README.md             # This document
└── extended/
    └── output-template.md  # Full output template
```

## v2.0 Changelog

| Item | v1.0 | v2.0 |
|------|------|------|
| Architecture Standard | Custom | arc42 + C4 Model |
| Quality Dimensions | 5 dimensions | 8 dimensions |
| Technical Debt | Simple list | SQALE quantification |
| Security Assessment | Basic checks | OWASP Top 10 |
| Market Analysis | Competitive comparison | TAM/SAM/SOM + SWOT |
| Recommendation System | Priority | Importance + priority + roadmap |
| Output Format | 6 sections | 11 sections |

## Industry Standards Adopted

| Standard | Purpose |
|------|------|
| [arc42](https://arc42.org/overview) | Software architecture documentation standard |
| [C4 Model](https://c4model.com/) | Architecture visualization method |
| [SQALE](https://www.sqale.org/) | Technical debt quantification |
| [OWASP Top 10](https://owasp.org/www-project-top-ten/) | Web security risks |

## Related Skills

- [`skill-router`](../skill-router/SKILL.md) — choose the right skill for the task
- [`git-workflows`](../git-workflows/SKILL.md) — branching, commits and pull-request flow
- [`code-quality`](../../software-engineering/code-quality/SKILL.md) — code review and maintainability

## Installation

### Option 1: Claude Code Plugin Marketplace (Recommended)

Install the `tools-integrations` plugin from this repository's marketplace. The
[installation section](../../../README.md#add-the-skills-to-your-agent) lists the commands.

### Option 2: Manual Installation

```bash
cp -r tools-integrations/analyze-repo ~/.claude/skills/
```

## License

MIT License
