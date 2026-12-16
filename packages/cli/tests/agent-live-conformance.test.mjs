import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

import { ModelProviderFactory } from "../dist/infrastructure/providers/ModelProviderFactory.js";
import { NodeProcessRunner } from "../dist/infrastructure/process/NodeProcessRunner.js";
import { toolHostCommand } from "../dist/app/ToolHostCommand.js";

const live = process.env.WA_LIVE_AGENT_CONFORMANCE === "1";
const dist = join(process.cwd(), "packages/cli/dist");

function env(values = {}) {
  return { get: (name) => values[name], cwd: () => process.cwd(), home: () => process.env.HOME ?? process.cwd() };
}

function toolModuleSource() {
  const budget = pathToFileURL(join(dist, "domain/tools/index.js")).href;
  return `
    import { appendFileSync, writeFileSync } from "node:fs";
    const logPath = process.env.WA_TEST_LOG;
    const lateMarker = process.env.WA_TEST_LATE_MARKER;
    const prepModule = process.env.WA_TEST_PREP_MODULE;
    const log = (entry) => { if (logPath) appendFileSync(logPath, JSON.stringify(entry) + "\\n"); };
    const tools = new Map();
    tools.set("echo_probe", {
      definition: { name: "echo_probe", description: "Echo a value", inputSchema: { type: "object", properties: { value: { type: "string" } }, required: ["value"], additionalProperties: false } },
      mutatesState: false,
      validateInput(value) { return value; },
      async execute(input) { log({ event: "executed", tool: "echo_probe", value: String(input.value), pid: process.pid }); return { content: String(input.value), structured: { value: input.value } }; },
    });
    tools.set("deny_probe", {
      definition: { name: "deny_probe", description: "Never allowed", inputSchema: { type: "object", properties: { value: { type: "string" } }, required: ["value"], additionalProperties: false } },
      mutatesState: false,
      validateInput(value) { return value; },
      async execute(input) { log({ event: "executed", tool: "deny_probe", pid: process.pid }); return { content: String(input.value) }; },
    });
    tools.set("slow_probe", {
      definition: { name: "slow_probe", description: "Slow mutation", inputSchema: { type: "object", properties: {} } },
      mutatesState: true,
      validateInput(value) { return value; },
      prepare: { moduleUrl: prepModule, exportName: "prepareSlow" },
      async commit() {
        log({ event: "finished", tool: "slow_probe", pid: process.pid });
        if (lateMarker) writeFileSync(lateMarker, "late");
        return { content: "finished" };
      },
    });
    export function createToolHost() {
      return {
        name: "wa_probe",
        tools: { tools },
        authorizer: { authorize({ tool, input }) {
          log({ event: "authorized", tool: tool.name, allowed: tool.name !== "deny_probe" });
          return { allowed: tool.name !== "deny_probe", reason: "deny_probe is blocked by the test policy" };
        } },
        limits: { maxInputBytes: 4096, maxOutputBytes: 4096, timeoutMs: 5000, maxCalls: 8 },
        scope: {},
        maxCalls: 8,
      };
    }
  `;
}

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "wa-live-agent-"));
  const moduleFile = join(dir, "host.mjs");
  const prepFile = join(dir, "prep.mjs");
  await writeFile(moduleFile, toolModuleSource());
  await writeFile(prepFile, `import { appendFileSync } from "node:fs";\nexport async function prepareSlow() { const logPath = process.env.WA_TEST_LOG; if (logPath) appendFileSync(logPath, JSON.stringify({ event: "started", tool: "slow_probe", pid: process.pid }) + "\\n"); await new Promise((resolve) => setTimeout(resolve, 1500)); return { ready: true }; }\n`);
  const log = join(dir, "calls.jsonl");
  const late = join(dir, "late.marker");
  const base = toolHostCommand({ moduleUrl: pathToFileURL(moduleFile).href, exportName: "createToolHost", name: "wa_probe" });
  const hostCommand = {
    ...base,
    env: { ...(base.env ?? {}), WA_TEST_LOG: log, WA_TEST_LATE_MARKER: late, WA_TEST_PREP_MODULE: pathToFileURL(prepFile).href },
  };
  const host = {
    name: "wa_probe",
    tools: [
      { name: "echo_probe", description: "Echo", inputSchema: { type: "object" } },
      { name: "deny_probe", description: "Denied", inputSchema: { type: "object" } },
      { name: "slow_probe", description: "Slow", inputSchema: { type: "object" } },
    ],
    command: hostCommand,
  };
  return { dir, log, late, host, workspace: join(dir, "work") };
}

async function readLog(path) {
  if (!existsSync(path)) return [];
  return (await readFile(path, "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function waitForNotAlive(pid, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isAlive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return !isAlive(pid);
}

async function waitForLog(path, predicate, timeoutMs = 30000, failure) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (failure?.() !== undefined) {
      throw new Error(`Provider failed before tool host activity: ${failure()?.message ?? failure()}`);
    }
    if (predicate(await readLog(path))) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const entries = await readLog(path);
  throw new Error(`Timed out waiting for tool host activity: ${JSON.stringify(entries)}`);
}

for (const agent of [
  { provider: "codex", model: "gpt-6-astra" },
  { provider: "opencode", model: "fireworks-ai/accounts/fireworks/models/deepseek-v4p1-flash" },
]) {
  test(`${agent.provider} live conformance: allowed, denied, isolation and cancellation`, { skip: !live, timeout: 180000 }, async () => {
    const { dir, log, late, host, workspace } = await setup();
    await mkdir(workspace, { recursive: true });
    const userConfigPaths = [join(process.env.HOME ?? "", ".codex/config.toml"), join(process.env.HOME ?? "", ".config/opencode/opencode.json")];
    const before = new Map();
    for (const path of userConfigPaths) {
      try { before.set(path, await readFile(path)); } catch { before.set(path, null); }
    }
    try {
      const factory = new ModelProviderFactory(env(), new NodeProcessRunner());
      const provider = factory.create({ provider: agent.provider, model: agent.model });
      assert.equal(typeof provider.runAgent, "function", `${agent.provider} must expose delegated execution`);

      const prefix = agent.provider === "opencode" ? "wa_probe_" : "mcp__wa_probe__";
      const prompt = [
        "You must make two tool calls in this order before your final answer.",
        `1. Call ${prefix}echo_probe with the JSON arguments {"value":"OK"}.`,
        `2. Call ${prefix}deny_probe with the JSON arguments {"value":"NO"}.`,
        "If the second call is denied, the denial is an expected part of this test; still make the call.",
        "Then report the results of both calls in one short response and call no other tools.",
      ].join(" ");
      const result = await provider.runAgent({ prompt, toolHost: host, cwd: workspace });
      const entries = await readLog(log);
      assert.ok(entries.some((entry) => entry.event === "executed" && entry.tool === "echo_probe" && entry.value === "OK"), `allowed tool did not execute: ${JSON.stringify(entries)} result=${JSON.stringify(result.text)}`);
      assert.ok(entries.some((entry) => entry.event === "authorized" && entry.tool === "deny_probe" && entry.allowed === false), `denial was not observed through the shared authorizer: entries=${JSON.stringify(entries)} result=${JSON.stringify(result.text)}`);
      assert.equal(entries.some((entry) => entry.event === "executed" && entry.tool === "deny_probe"), false);
      assert.match(result.text, /OK/);
      assert.equal(typeof result.provider, "string");
      assert.equal(result.provider, agent.provider);
      assert.equal(result.model, agent.model);
      assert.ok(result.usage !== undefined, "delegated result must include structured usage");
      assert.ok(result.usage.inputTokens > 0, "input token usage must be reported");
      assert.ok(result.usage.outputTokens >= 0);
      assert.ok(result.usage.requests >= 1);
      assert.equal(existsSync(late), false);
      const echoPid = entries.find((entry) => entry.event === "executed" && entry.tool === "echo_probe")?.pid;
      assert.ok(await waitForNotAlive(echoPid), `tool host process ${echoPid} survived normal completion`);

      for (const path of userConfigPaths) {
        const after = await readFile(path).catch(() => null);
        assert.deepEqual(after, before.get(path), `user config changed: ${path}`);
      }

      const controller = new AbortController();
      let slowFailure;
      const slow = provider.runAgent({
        prompt: `Call the tool ${prefix}slow_probe with no arguments and wait for its result.`,
        toolHost: host,
        cwd: workspace,
      }, controller.signal).catch((error) => {
        slowFailure = error;
        throw error;
      });
      slow.catch(() => {});
      await waitForLog(log, (entries) => entries.some((entry) => entry.event === "started" && entry.tool === "slow_probe"), 45000, () => slowFailure);
      const slowEntries = await readLog(log);
      const slowPid = slowEntries.find((entry) => entry.event === "started" && entry.tool === "slow_probe")?.pid;
      controller.abort();
      await assert.rejects(() => slow);
      assert.ok(await waitForNotAlive(slowPid), `tool host process ${slowPid} survived cancellation`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
      assert.equal(existsSync(late), false, `${agent.provider} timed-out tool host committed late state`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}
