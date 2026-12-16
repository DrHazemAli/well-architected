import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix, relative, sep, win32 } from "node:path";
import { test } from "node:test";

import * as core from "@well-architected/core";
import * as coreNode from "@well-architected/core/node";

function env(values = {}) {
  return {
    get: (name) => values[name],
    cwd: () => values.cwd ?? process.cwd(),
    home: () => values.home ?? tmpdir(),
  };
}

test("Core root exposes contracts and modules without Node runtime infrastructure", () => {
  for (const name of [
    "ConfigService",
    "ModelConfigService",
    "modelConfigSections",
    "parseModelSettings",
    "calculateUsageCost",
    "UsageAccountingService",
    "BoundedToolExecutor",
    "BundledSkillRepository",
    "SkillRouter",
    "MemoryService",
    "parseGateConfig",
    "buildSkillBrief",
    "Delegator",
    "ClaudeLifecycle",
    "HandoffCapturer",
    "GuardEvaluator",
    "GuardRunner",
    "GateRunner",
    "resolveSkillCheck",
    "runSkillCheckScript",
    "parseGateConfigYaml",
    "parseThresholdsYaml",
    "parseTraceEventsJsonl",
    "setConfigPath",
    "parsePlan",
    "readPlanFile",
  ]) {
    assert.notEqual(core[name], undefined, `Core root must export ${name}`);
  }
  for (const name of [
    "NodeFileStore",
    "ProcessEnvironment",
    "YamlConfigRepository",
    "ModelProviderFactory",
    "NodeProcessRunner",
    "WorkerTaskRunner",
    "AssetLocator",
    "FoundationRoot",
    "McpServer",
    "JsonlUsageLedgerRepository",
    "ApplicationRoot",
  ]) {
    assert.equal(core[name], undefined, `Core root must not expose Node runtime adapter ${name}`);
    assert.notEqual(coreNode[name], undefined, `Core node entry must expose ${name}`);
  }
});


test("Core pure path, hash, UUID and UTF-8 helpers preserve Node behavior", () => {
  for (const [from, target] of [
    ["/tmp/project", "/tmp/project"],
    ["/tmp/project", "/tmp/project/packages/web"],
    ["/tmp/project/packages/web", "/tmp/project/src"],
    ["/tmp/project", "/tmp/project/../outside"],
  ]) {
    const expected = relative(from, target) === "" ? "." : relative(from, target).split(sep).join("/");
    assert.equal(core.toPosixRelative(from, target), expected);
  }
  assert.equal(core.repoRelative("/tmp/project", "/tmp/project/src/index.ts"), "src/index.ts");
  assert.equal(core.repoRelative("/tmp/project", "/tmp/project/../outside.ts"), null);
  assert.equal(core.repoRelative("/tmp/project", "/tmp/project"), null);

  const joinCases = [
    [["/a/", "b/"], posix], [["/a", "b/", ""], posix], [["a/", ".."], posix],
    [["/a", "/b"], posix], [["/", "a/"], posix], [["C:\\a", "b"], win32],
    [["C:\\a\\", "..\\b"], win32], [["C:\\", "a"], win32],
  ];
  for (const [parts, impl] of joinCases) {
    assert.equal(core.joinPath(...parts), impl.join(...parts), `joinPath(${JSON.stringify(parts)})`);
  }
  for (const [value, impl] of [
    ["/a/b", posix], ["/", posix], ["a/b/", posix], ["//a", posix],
    ["C:\\a\\b", win32], ["C:\\", win32], ["\\\\server\\share\\x", win32], ["a\\b", win32],
  ]) {
    assert.equal(core.dirnamePath(value), impl.dirname(value), `dirnamePath(${value})`);
    assert.equal(core.basenamePath(value), impl.basename(value), `basenamePath(${value})`);
  }
  for (const [from, to, impl] of [
    ["/a/b", "/a/c", posix], ["/a/b", "/a/b/c", posix], ["/a", "/b", posix],
    ["C:\\a\\b", "C:\\a\\c", win32], ["C:\\a\\b", "C:\\a", win32],
    ["C:\\a", "D:\\b", win32],
  ]) {
    assert.equal(core.relativePath(from, to), impl.relative(from, to), `relativePath(${from}, ${to})`);
    assert.equal(core.relativePosixPath(from, to), impl.relative(from, to).replaceAll("\\", "/"), `relativePosixPath(${from}, ${to})`);
  }
  for (const [from, to, impl] of [
    ["/a", "/b/c", posix], ["/a/b", "../c", posix], ["C:\\a", "..\\b", win32],
    ["C:\\a", "D:\\b", win32], ["C:\\", "a", win32],
  ]) {
    assert.equal(core.resolvePath(from, to), impl.resolve(from, to), `resolvePath(${from}, ${to})`);
  }
  for (const value of ["", "abc", "a".repeat(55), "a".repeat(56), "a".repeat(64), "a".repeat(65), "héllo 😀".repeat(30)]) {
    assert.equal(core.sha256Hex(value), createHash("sha256").update(value, "utf8").digest("hex"), `sha256Hex length ${value.length}`);
  }

  const record = core.auditRecord({
    action: { tool: "Write", input: { file: "a.txt", lines: [1, 2] } },
    decision: { verdict: "allow", category: "none", reason: "ok", source: "deterministic" },
    enforce: true,
    timestamp: "2026-01-01T00:00:00.000Z",
  });
  const expectedHash = createHash("sha256")
    .update(`Write\u0000${JSON.stringify({ file: "a.txt", lines: [1, 2] }, null, 2)}`)
    .digest("hex");
  assert.equal(record.action_hash, expectedHash);
  assert.match(record.action_hash, /^[0-9a-f]{64}$/);

  const text = "a\u00e9\ud83d\ude00z";
  assert.equal(core.utf8ByteLength(text), Buffer.byteLength(text, "utf8"));
  const truncated = core.truncateBytes(text, 3);
  assert.equal(truncated.truncated, true);
  assert.ok(Buffer.byteLength(truncated.text, "utf8") <= 3);
  assert.equal(Buffer.from(truncated.text, "utf8").toString("utf8"), truncated.text);
});

test("Core can be consumed programmatically without the CLI package", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wa-core-consumption-"));
  try {
    const files = new coreNode.NodeFileStore();
    const clock = new coreNode.SystemClock();
    const fakeEnv = env({ home: dir, XDG_CONFIG_HOME: join(dir, "config"), XDG_STATE_HOME: join(dir, "state"), cwd: dir });
    const repository = new coreNode.YamlConfigRepository(files, fakeEnv, clock);
    const config = new core.ConfigService(repository, core.modelConfigSections());
    await config.saveUser({
      version: 1,
      models: { provider: "openai", model: "core-model" },
      pricing: { openai: { "core-model": { input: 1, output: 2 } } },
    });
    const modelConfig = new core.ModelConfigService(config);
    const selection = await modelConfig.resolve(undefined, fakeEnv, dir);
    assert.equal(selection.provider, "openai");
    assert.equal(selection.model, "core-model");
    assert.deepEqual(config.parseValue("provider: openai\nmodel: value"), { provider: "openai", model: "value" });
    assert.match(config.formatValue({ provider: "openai" }), /provider: openai/);

    const ledger = new coreNode.JsonlUsageLedgerRepository(files, fakeEnv, clock);
    const accounting = new core.UsageAccountingService(ledger, (cwd) => modelConfig.pricing(cwd), clock);
    const entry = await accounting.record("openai", "core-model", {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      requests: 1,
    }, dir);
    assert.equal(entry.cost_usd, 3);
    assert.match(entry.entry_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    const executor = new core.BoundedToolExecutor({
      scheduler: new coreNode.SystemScheduler(),
      isolation: new coreNode.WorkerTaskRunner(),
    });
    const tools = new Map([["echo", {
      definition: { name: "echo", description: "Echo", inputSchema: { type: "object" } },
      mutatesState: false,
      validateInput: (value) => value,
      execute: async (input) => ({ content: String(input.value ?? ""), structured: { value: input.value } }),
    }]]);
    const host = {
      name: "probe",
      tools: { tools },
      authorizer: { authorize: () => ({ allowed: true }) },
      limits: { maxInputBytes: 1024, maxOutputBytes: 1024, timeoutMs: 1000, maxCalls: 2 },
      scope: {},
    };
    const mcp = new coreNode.BoundedMcpToolset(host, executor, clock);
    const result = await mcp.callTool("echo", { value: "core" });
    assert.equal(result.isError, false);
    assert.deepEqual(result.structuredContent, { value: "core" });

    const assets = new coreNode.AssetLocator();
    assert.equal(existsSync(join(assets.skillRoot(), "index.json")), true);
    assert.equal(existsSync(join(await assets.projectRoot(files), "manifest.json")), true);
    assert.equal(existsSync(join(await assets.hooksRoot(files), "guardrails.json")), true);
    const skills = await new core.BundledSkillRepository(files, assets).load();
    assert.ok(skills.skills.length > 100);
    assert.match(assets.skillRoot(), /packages\/core\/dist\/skills$/);

    const gateConfig = core.parseGateConfig({
      version: 1,
      checks: [{ skill: "checked-plan", check: "plan-contract" }],
    });
    assert.equal(gateConfig.checks.length, 1);
    const parsedGate = core.parseGateConfigYaml("version: 1\nchecks:\n  - skill: checked-plan\n    check: plan-contract\n");
    assert.equal(parsedGate.checks[0].skill, "checked-plan");
    assert.deepEqual(core.parseThresholdsYaml("thresholds:\n  latency:\n    max: 5\n"), [{ metric: "latency", required: true, max: 5 }]);
    assert.equal(core.parseTraceEventsJsonl('{"event":"tool_call","run_id":"r","call_id":"c","tool":"t"}\n').length, 1);

    const recovery = new coreNode.RecoveryStore(files, join(dir, "recovery"));
    const checkpoint = await recovery.createDirectory("test", "session");
    assert.match(checkpoint, /recovery/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
