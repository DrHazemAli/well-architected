---
name: auto-dev-setup
description: Set up the Auto-Dev workflow to enable Human-in-the-Loop automated development
domain: tools-integrations
version: 1.0.0
tags: [github-actions, automation, workflow, ci-cd, human-in-the-loop]
triggers:
  keywords:
    primary: [auto-dev, automated development, human-in-the-loop, github actions workflow]
    secondary: [setup workflow, workflow automation, claude automation, agent workflow]
  context_boost: [github, ci, automation, workflow]
  context_penalty: [frontend, ui, design]
  priority: medium
---

# Auto-Dev Setup Skill

Set up a Human-in-the-Loop automated development flow for any project.

## When to Use

When the user says:
- "Help me set up auto-dev"
- "I want to use automated development in this project"
- "Set up a GitHub Actions automated development flow"

## Setup Flow

### Step 1: Confirm Requirements

Use AskUserQuestion to confirm:

```
1. Workflow source
   □ Use the Reusable Workflow (recommended, updates automatically)
   □ Copy the full Workflow (customizable)

2. Skills source
   □ Use a shared skills repository
   □ Use your own skills repo
   □ Don't use extra skills

3. Additional settings
   □ Need a task queue (scheduled processing)
   □ Need Feedback handling (keep iterating on the PR)
```

### Step 2: Create the Directory Structure

```bash
mkdir -p .github/workflows
mkdir -p .claude/memory/{learnings,failures,decisions,patterns,strategies}
mkdir -p .github/ISSUE_TEMPLATE
```

### Step 3: Create the Workflow (choose one)

#### Option A: Reusable Workflow (recommended)

```yaml
# .github/workflows/auto-dev.yml
name: 🤖 Auto-Dev

on:
  issues:
    types: [labeled]
  issue_comment:
    types: [created]
  workflow_dispatch:
    inputs:
      goal:
        description: 'Development goal'
        required: true

jobs:
  auto-dev:
    uses: {SKILLS_REPO}/.github/workflows/auto-dev-reusable.yml@main
    with:
      goal: ${{ github.event.inputs.goal || '' }}
    secrets:
      ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

Replace `{SKILLS_REPO}` with the actual repo path.

#### Option B: Full Workflow

Copy the workflow files from the workflow source you selected:
- `.github/workflows/auto-dev.yml`
- `.github/workflows/auto-dev-feedback.yml`
- `.github/workflows/auto-dev-queue.yml`

### Step 4: Create the Issue Template

```yaml
# .github/ISSUE_TEMPLATE/auto-dev.yml
name: 🤖 Auto-Dev Task
description: Create an automated development task
labels: ["auto-dev"]
body:
  - type: textarea
    id: goal
    attributes:
      label: Goal
      description: Describe the development goal
    validations:
      required: true
```

### Step 5: Initialize Memory

```markdown
# .claude/memory/index.md
# Project Memory Index

## Recent Learnings
<!-- LEARNINGS_START -->
<!-- LEARNINGS_END -->

## Failure Experiences
<!-- FAILURES_START -->
<!-- FAILURES_END -->
```

### Step 6: Remind the User to Set the Secret

Tell the user:
```
Go to Repository Settings → Secrets → Actions
Add ANTHROPIC_API_KEY
```

## Usage Quick Reference

| Action | How |
|------|------|
| Trigger automated development | Issue + `auto-dev` label |
| Trigger by command | Comment `/evolve [goal]` |
| Keep iterating | Comment `/evolve [adjustment]` on the PR |
| Manual trigger | Actions → Run workflow |

## Verify the Setup

After setup is complete, it is recommended to:

1. Create a test Issue
2. Add the `auto-dev` label
3. Confirm the Action is triggered correctly
4. Confirm the PR is created correctly

## Related Documentation

- [`skill-router`](../skill-router/SKILL.md) — route a development task to the right skill
