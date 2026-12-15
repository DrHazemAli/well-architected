import assert from "node:assert/strict";
import { test } from "node:test";

import {
  EXPLICIT_ARCHITECTURE_REASON,
  recommendArchitecture,
} from "../dist/domain/create/architecture.js";
import { mergeSettings, buildGeneratedHookSettings, parseSettingsObject } from "../dist/domain/create/hooks.js";
import { isSafeRelativePath, parseProjectManifest } from "../dist/domain/create/templates.js";
import { validateRenderedGate, validateRenderedLeakManifest } from "../dist/domain/create/validate.js";

const NO_FIT = { services: false, events: false, isolation: false, ops: false };
const ALL_FIT = { services: true, events: true, isolation: true, ops: true };

test("architecture fit truth table follows exact first-match precedence", () => {
  const allTrue = recommendArchitecture(8, ALL_FIT);
  assert.equal(allTrue.architecture, "microservices");
  assert.match(allTrue.reason, /at least 8/);
  assert.match(allTrue.reason, /operational maturity/);

  assert.equal(recommendArchitecture(7, { ...NO_FIT, services: true, ops: true }).architecture, "modular-monolith");
  assert.equal(recommendArchitecture(8, { ...NO_FIT, services: true, ops: true }).architecture, "microservices");
  assert.equal(recommendArchitecture(8, { ...NO_FIT, isolation: true, ops: true }).architecture, "microservices");
  assert.equal(recommendArchitecture(3, { ...NO_FIT, services: true, ops: true }).architecture, "modular-monolith");
  assert.equal(recommendArchitecture(7, { ...NO_FIT, services: true, ops: true }).architecture, "modular-monolith");
  assert.equal(recommendArchitecture(2, { ...NO_FIT, services: true, ops: true }).architecture, "modular-monolith");

  const eventOps = recommendArchitecture(3, { ...NO_FIT, events: true, ops: true });
  assert.equal(eventOps.architecture, "event-driven");
  assert.match(eventOps.reason, /event-driven core plus operational maturity/);

  const eventsOnly = recommendArchitecture(3, { ...NO_FIT, events: true });
  assert.equal(eventsOnly.architecture, "web-queue-worker");
  assert.match(eventsOnly.reason, /queue and workers/);
  assert.match(eventsOnly.reason, /without operational maturity/);

  const isolation = recommendArchitecture(9, { ...NO_FIT, isolation: true });
  assert.equal(isolation.architecture, "modular-monolith");
  assert.match(isolation.reason, /module and data boundaries/);
  assert.equal(recommendArchitecture(4, { ...NO_FIT, isolation: true, ops: true }).architecture, "modular-monolith");

  const small = recommendArchitecture(5, NO_FIT);
  assert.equal(small.architecture, "layered");
  assert.match(small.reason, /small team/);
  assert.equal(recommendArchitecture(6, NO_FIT).architecture, "modular-monolith");
  assert.match(recommendArchitecture(6, NO_FIT).reason, /multiple capabilities fit one deployable/);

  assert.equal(EXPLICIT_ARCHITECTURE_REASON, "Selected by the user.");
});

test("template manifest and path safety reject malformed or escaping assets", () => {
  assert.equal(isSafeRelativePath("documents/README.md.tmpl"), true);
  assert.equal(isSafeRelativePath("../escape"), false);
  assert.equal(isSafeRelativePath("/etc/passwd"), false);
  assert.equal(isSafeRelativePath("a/./b"), false);
  assert.throws(() => parseProjectManifest({ schema_version: 2, documents: {}, fragments: {}, architecture_roots: {}, framework_roots: {} }), /schema_version/);
  assert.throws(() => parseProjectManifest({ schema_version: 1, documents: { readme: "../x" }, fragments: {}, architecture_roots: {}, framework_roots: {} }), /safe relative path/);
  assert.throws(() => parseProjectManifest({ schema_version: 1, documents: {}, fragments: {}, architecture_roots: {}, framework_roots: {} }), /missing document/);
});

test("rendered gate and leak manifest validators reject invalid content", () => {
  assert.throws(() => validateRenderedGate("version: 2\nchecks:\n  - skill: x\n"), /version/);
  assert.throws(() => validateRenderedLeakManifest("version: 1\nkeys: []\n"), /at least one rule/);
  assert.throws(() => validateRenderedLeakManifest("version: 1\nvalues: [\"abc\"]\n"), /at least 4/);
  assert.throws(() => validateRenderedLeakManifest("version: 1\nkeys: [_debug]\nunknown: 1\n"), /unknown keys/);
  assert.doesNotThrow(() => validateRenderedLeakManifest("version: 1\nkeys: [_debug]\nvalues: [\"internal-value\"]\nallow:\n  - path: \".well-architected/internal-leaks.yaml\"\n    reason: \"manifest literals\"\n"));
});

test("settings merge preserves unknown keys and does not duplicate commands", () => {
  const guardrails = {
    hooks: {
      PreToolUse: [
        { matcher: "Write|Edit|MultiEdit", hooks: [{ type: "command", command: "python3 \"${CLAUDE_PLUGIN_ROOT}/hooks/scripts/secret_scan.py\"", timeout: 15 }] },
        { matcher: "Bash", hooks: [{ type: "command", command: "python3 \"${CLAUDE_PLUGIN_ROOT}/hooks/scripts/block_risky_commands.py\"", timeout: 15 }] },
      ],
    },
  };
  const leaks = {
    hooks: {
      PreToolUse: [
        { matcher: "Write|Edit|MultiEdit", hooks: [{ type: "command", command: "python3 \"${CLAUDE_PLUGIN_ROOT}/hooks/scripts/internal_leak_guard.py\"", timeout: 15 }] },
      ],
    },
  };
  const generated = buildGeneratedHookSettings({ guardrails, "internal-leaks": leaks }, ["secret", "leak"]);
  assert.equal(generated.PreToolUse.length, 1);
  assert.equal(generated.PreToolUse[0].hooks.length, 2);
  assert.ok(String(generated.PreToolUse[0].hooks[0].command).includes("$CLAUDE_PROJECT_DIR/.claude/hooks/secret_scan.py"));
  assert.equal(generated.PreToolUse[0].hooks[1].timeout, 15);
  assert.equal(generated.Bash, undefined);

  const existing = JSON.stringify({
    theme: "dark",
    hooks: {
      PreToolUse: [
        { matcher: "Write|Edit|MultiEdit", hooks: [
          { type: "command", command: "python3 \"$CLAUDE_PROJECT_DIR/.claude/hooks/secret_scan.py\"", timeout: 15 },
          { type: "command", command: "echo keep" },
        ] },
      ],
    },
  });
  const merged = mergeSettings(existing, generated);
  assert.equal(merged.changed, true);
  const parsed = JSON.parse(merged.text);
  assert.equal(parsed.theme, "dark");
  assert.equal(parsed.hooks.PreToolUse.length, 1);
  const commands = parsed.hooks.PreToolUse[0].hooks.map((entry) => entry.command);
  assert.ok(commands.includes("echo keep"));
  assert.equal(commands.filter((command) => command.includes("secret_scan.py")).length, 1);
  assert.ok(commands.some((command) => command.includes("internal_leak_guard.py")));

  const unchanged = mergeSettings(merged.text, generated);
  assert.equal(unchanged.changed, false);
  assert.equal(unchanged.text, merged.text);
  assert.throws(() => parseSettingsObject("{bad"), /not valid JSON/);
  assert.throws(() => parseSettingsObject("{\"hooks\":[]}"), /settings\.hooks must be an object/);
  assert.throws(() => mergeSettings("[]", generated), /JSON object/);
});
