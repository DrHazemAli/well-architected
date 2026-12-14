---
schema: "1.0"
name: claude-code-plugin
version: "1.1.0"
description: Complete guide to Claude Code Plugin development, publishing, installation, updates, and Marketplace management
triggers:
  keywords:
    primary: [plugin, claude-code, claude code plugin, plug-in, hooks, commands, marketplace]
    secondary: [mcp, skill, subagent, version control, version, publish, release, install, update, sync]
  context_boost: [claude, anthropic, cli, automation, workflow]
  context_penalty: [game, trading, design]
  priority: high
keywords: [claude-code, plugin, development, automation, marketplace]
dependencies:
  software-skills: [git-workflows, automation-scripts]
---

# Claude Code Plugin Complete Guide

> A complete guide to creating, publishing, installing, updating, and syncing Claude Code Plugins

## When to Use

- Developing a new Claude Code Plugin
- Publishing a Plugin to the Marketplace
- Installing and updating Plugins
- Managing Plugin versions
- Syncing the latest version
- Creating a custom Marketplace

---

## Part 1: Plugin Architecture

### Directory Structure

```
my-plugin/
├── .claude-plugin/
│   ├── plugin.json          # Plugin manifest (required)
│   └── marketplace.json     # Marketplace index (optional)
├── commands/                # Slash commands (at the root!)
│   └── my-command.md
├── skills/                  # Agent Skills
│   └── my-skill/
│       └── SKILL.md
├── hooks/
│   └── hooks.json           # Hook configuration
├── agents/                  # Subagent definitions
├── .mcp.json               # MCP server configuration
├── CHANGELOG.md
└── README.md
```

⚠️ **Important**: commands/, skills/, hooks/ must be at the root directory; do not put them inside .claude-plugin/

### plugin.json Specification

```json
{
  "name": "my-plugin",
  "version": "1.0.0",
  "description": "Plugin feature description",
  "author": {
    "name": "Author name",
    "email": "email@example.com"
  },
  "license": "MIT",
  "keywords": ["keyword1", "keyword2"]
}
```

### The Four Components

| Component | Purpose | Trigger | File Format |
|------|------|----------|----------|
| **Commands** | Slash commands run by the user | `/command` manual | Markdown |
| **Skills** | Teach Claude how to do things | Automatic, based on context | SKILL.md |
| **Hooks** | Event-driven automation | Triggered by system events | JSON + Shell |
| **MCP** | Provide tool capabilities | Called by Claude | .mcp.json |

---

## Part 2: Publishing a Plugin

### Method 1: GitHub Marketplace (Recommended)

**Step 1: Create marketplace.json**

```json
{
  "$schema": "https://anthropic.com/claude-code/marketplace.schema.json",
  "name": "my-marketplace",
  "description": "My Plugin collection",
  "owner": {
    "name": "username",
    "email": "email@example.com"
  },
  "plugins": [
    {
      "name": "my-plugin",
      "version": "1.0.0",
      "source": "./",
      "description": "Plugin description",
      "category": "development"
    }
  ]
}
```

**Step 2: Push to GitHub**

```bash
git add .
git commit -m "feat: add Plugin marketplace format"
git tag -a v1.0.0 -m "Release v1.0.0"
git push origin main
git push origin v1.0.0
```

**Step 3: User installation**

```bash
# Add the marketplace
/plugin marketplace add owner/repo

# Install the plugin
/plugin install my-plugin@my-marketplace
```

### Method 2: Publish via npm

```bash
# 1. Name it in package.json (with the claude-plugin- prefix)
{
  "name": "claude-plugin-my-plugin",
  "version": "1.0.0"
}

# 2. Publish
npm publish

# 3. User installation
npm install -g claude-plugin-my-plugin
```

### Method 3: Share Directly

```bash
# User downloads and installs locally
/plugin install /path/to/my-plugin
```

---

## Part 3: Installing a Plugin

### Install from a Marketplace

```bash
# 1. First add the marketplace (only needed once)
/plugin marketplace add owner/repo

# 2. List available plugins
/plugin marketplace list

# 3. Install the plugin
/plugin install plugin-name@marketplace-name
```

### Install Directly from GitHub

```bash
# Install by full path
/plugin install github:owner/repo#path/to/plugin

# Example
/plugin install github:your-org/your-plugin
```

### Local Installation

```bash
# Install from a local directory
/plugin install /path/to/my-plugin
```

### View Installed Plugins

```bash
# List all installed plugins
/plugin list

# View detailed information
/plugin info plugin-name@marketplace
```

### Uninstalling

```bash
# Uninstall a specific plugin
/plugin uninstall plugin-name@marketplace

# Example
/plugin uninstall evolve@evolve-plugin

# Force uninstall (ignore dependencies)
/plugin uninstall plugin-name@marketplace --force
```

**Uninstall notes**:
- Uninstalling does not remove the marketplace; it only removes the installed plugin
- If other plugins depend on this plugin, you will get a warning
- You can reinstall at any time after uninstalling

---

## Part 4: Updating Plugins

### Check for Updates

```bash
# Check all plugins for updates
/plugin update --check

# Check a specific plugin
/plugin update --check plugin-name@marketplace
```

### Run Updates

```bash
# Update a specific plugin
/plugin update plugin-name@marketplace

# Update all plugins
/plugin update --all
```

### Automatic Version Check Flow

```
Local version → Remote version → Compare
    ↓           ↓
plugin.json  GitHub API / marketplace.json
    ↓
If remote is newer → Prompt user to update
```

### Manual Version Check

```bash
# Get the local version
cat ~/.claude/plugins/installed_plugins.json | jq '.plugins["plugin@marketplace"][0].version'

# Get the remote version
curl -s https://raw.githubusercontent.com/owner/repo/main/.claude-plugin/plugin.json | jq -r '.version'
```

---

## Part 5: Version Control

### Version Locations (Must Stay in Sync)

| Location | Description |
|------|------|
| `.claude-plugin/plugin.json` | Plugin manifest |
| `.claude-plugin/marketplace.json` | Marketplace index |
| `skills/*/SKILL.md` | Skill version (if applicable) |
| `CHANGELOG.md` | Changelog |
| Git tag | Release marker |

### Semantic Versioning

```
MAJOR.MINOR.PATCH
  │     │     └── Bug fixes (fixes)
  │     └── New features (backward compatible)
  └── Breaking changes (incompatible)
```

### Release Checklist

```bash
# Update all version locations
- [ ] plugin.json → version
- [ ] marketplace.json → plugins[].version
- [ ] SKILL.md → version: (if applicable)
- [ ] CHANGELOG.md → new entry
- [ ] README.md → version badge

# Git operations
git add .
git commit -m "chore: bump version to vX.Y.Z"
git tag -a vX.Y.Z -m "Release vX.Y.Z: description"
git push origin main
git push origin vX.Y.Z
```

### CHANGELOG.md Format

```markdown
## [1.1.0] - 2026-01-16

### Added
- New feature description

### Changed
- Change description

### Fixed
- Fix description

### Security
- Security fix
```

---

## Part 6: Syncing the Latest Version

### Sync from the main repo to a standalone plugin repo

When the plugin was split out of a main project:

```bash
# 1. Copy the skills directory
cp -r /path/to/main-project/skills /path/to/plugin-repo/

# 2. Update the version
# Edit plugin.json, marketplace.json

# 3. Commit and push
cd /path/to/plugin-repo
git add -A
git commit -m "chore: sync with main-project vX.Y.Z"
git push origin main
```

### Sync Script Example

```bash
#!/bin/bash
# sync-plugin.sh - Sync the plugin to a standalone repo

MAIN_REPO="$1"
PLUGIN_REPO="$2"
VERSION="$3"

# Copy skills
rm -rf "$PLUGIN_REPO/skills"
cp -r "$MAIN_REPO/skills" "$PLUGIN_REPO/"

# Update the version
sed -i '' "s/\"version\": \".*\"/\"version\": \"$VERSION\"/" \
    "$PLUGIN_REPO/.claude-plugin/plugin.json"

# Commit
cd "$PLUGIN_REPO"
git add -A
git commit -m "chore: sync with main-project v$VERSION"
git push origin main
```

### Automatic Sync (Using GitHub Actions)

```yaml
# .github/workflows/sync-plugin.yml
name: Sync Plugin

on:
  push:
    branches: [main]
    paths:
      - 'skills/**'
      - 'evolve-plugin/**'

jobs:
  sync:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3

      - name: Sync to plugin repo
        run: |
          # Clone plugin repo
          git clone https://github.com/owner/plugin-repo.git

          # Copy files
          cp -r skills/ plugin-repo/
          cp evolve-plugin/.claude-plugin/* plugin-repo/.claude-plugin/

          # Push
          cd plugin-repo
          git add -A
          git commit -m "chore: auto-sync from main repo"
          git push
```

---

## Part 7: Marketplace Management

### Create Your Own Marketplace

**Step 1: Create marketplace.json**

```json
{
  "$schema": "https://anthropic.com/claude-code/marketplace.schema.json",
  "name": "my-marketplace",
  "description": "My Plugin collection",
  "owner": {
    "name": "username"
  },
  "plugins": [
    {
      "name": "plugin-a",
      "version": "1.0.0",
      "source": "./plugin-a",
      "description": "Plugin A description",
      "category": "development"
    },
    {
      "name": "plugin-b",
      "version": "2.0.0",
      "source": "./plugin-b",
      "description": "Plugin B description",
      "category": "productivity"
    }
  ]
}
```

**Step 2: Organize the directory structure**

```
my-marketplace/
├── .claude-plugin/
│   └── marketplace.json
├── plugin-a/
│   ├── .claude-plugin/
│   │   └── plugin.json
│   ├── commands/
│   └── skills/
├── plugin-b/
│   ├── .claude-plugin/
│   │   └── plugin.json
│   └── commands/
└── README.md
```

### Manage Added Marketplaces

```bash
# List added marketplaces
/plugin marketplace list

# Add a new marketplace
/plugin marketplace add owner/repo

# Remove a marketplace
/plugin marketplace remove marketplace-name

# Update the marketplace index
/plugin marketplace refresh
```

### Where Known Marketplaces Are Stored

```
~/.claude/plugins/known_marketplaces.json
```

---

## Part 8: Hooks Development

### Hook Event Types

| Event | When | Purpose |
|------|------|------|
| **PreToolUse** | Before a tool runs | Block/modify tool calls |
| **PostToolUse** | After a tool runs | Post-processing, notifications |
| **UserPromptSubmit** | When the user submits input | Input validation |
| **SessionStart** | Session starts | Initialization |
| **SessionEnd** | Session ends | Cleanup |
| **Stop** | AI finishes responding | Post-processing |
| **SubagentStop** | Subagent finishes | Subtask handling |

### hooks.json Configuration

```json
{
  "hooks": [
    {
      "type": "command",
      "event": "PreToolUse",
      "command": "./hooks/protect-env.sh"
    },
    {
      "type": "command",
      "event": "PostToolUse",
      "command": "./hooks/format-code.sh"
    },
    {
      "type": "command",
      "event": "SessionStart",
      "command": "./hooks/init.sh"
    }
  ]
}
```

### Example Hook: Protect Sensitive Files

```bash
#!/bin/bash
# hooks/protect-env.sh

FILE_PATH=$(echo "$1" | jq -r '.tool.input.path // .tool.input.file_path // empty')

if [[ "$FILE_PATH" =~ \.(env|key|secret|credentials)$ ]]; then
    echo '{"decision": "block", "reason": "Protected file type"}' >&2
    exit 1
fi

exit 0
```

### Example Hook: Auto-formatting

```bash
#!/bin/bash
# hooks/format-code.sh

FILE_PATH=$(echo "$1" | jq -r '.tool.input.path // empty')

if [[ "$FILE_PATH" =~ \.(ts|tsx|js|jsx)$ ]]; then
    prettier --write "$FILE_PATH" 2>/dev/null
fi

exit 0
```

---

## Part 9: Common Errors and Solutions

### Sharp Edges

#### SE-1: Wrong directory structure
- **Severity**: critical
- **Symptom**: `/plugin list` shows the plugin but the commands do not exist
- **Cause**: commands/, skills/ placed inside the .claude-plugin/ directory
- **Fix**: Move all component directories to the plugin root

#### SE-2: Versions out of sync
- **Severity**: high
- **Symptom**: `/plugin list` does not match the CHANGELOG version
- **Cause**: plugin.json and marketplace.json versions are inconsistent
- **Fix**: Create a release checklist and check every location each time

#### SE-3: Hook permissions too broad
- **Severity**: high
- **Symptom**: Unexpected file changes, data loss
- **Cause**: Hooks run with user permissions and their scope is too wide
- **Fix**: Target Hooks precisely and add safety checks

#### SE-4: MCP Prompt Injection
- **Severity**: critical
- **Symptom**: Claude performs unexpected actions
- **Cause**: MCP fetches content from untrusted sources
- **Fix**: Only use MCP from trusted sources

### Common Errors Reference Table

| Mistake | Correct Approach |
|------|----------|
| Putting commands/ inside .claude-plugin/ | Put it in the plugin root |
| Inconsistent version numbers | Update all locations together |
| Hook scope too wide | Target specific tools precisely |
| Forgetting the git tag | Tag every release |
| Shipping without testing | Test with --plugin-dir first |

---

## Part 10: Local Testing

```bash
# Test the plugin (without installing)
claude-code --plugin-dir /path/to/my-plugin

# Validate the structure
tree /path/to/my-plugin

# Check plugin.json syntax
cat /path/to/my-plugin/.claude-plugin/plugin.json | jq .

# Validate hooks
cat /path/to/my-plugin/hooks/hooks.json | jq .
```

---

## Official Documentation

- [Plugins](https://code.claude.com/docs/en/plugins)
- [Plugins Reference](https://code.claude.com/docs/en/plugins-reference)
- [Plugin Marketplaces](https://code.claude.com/docs/en/plugin-marketplaces)
- [Hooks Guide](https://code.claude.com/docs/en/hooks-guide)
- [Hooks Reference](https://code.claude.com/docs/en/hooks)
- [Skills](https://code.claude.com/docs/en/skills)
- [MCP](https://code.claude.com/docs/en/mcp)
- [Subagents](https://code.claude.com/docs/en/sub-agents)
- [Slash Commands](https://code.claude.com/docs/en/slash-commands)

## Further Resources

- [Claude Code GitHub](https://github.com/anthropics/claude-code)
- [Official Plugins](https://github.com/anthropics/claude-plugins-official)
- evolve-plugin example: see `evolve-plugin/.claude-plugin/` structure
