import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  buildClaudeAgentArgs,
  ClaudeProvider,
  parseClaudeResult,
} from "../dist/infrastructure/providers/AgentProviders.js";
import { ModelProviderFactory } from "../dist/infrastructure/providers/ModelProviderFactory.js";
import { NodeProcessRunner } from "../dist/infrastructure/process/NodeProcessRunner.js";
import { CLAUDE_BUILTIN_TOOLS } from "../dist/infrastructure/providers/AgentCliCommands.js";

const host = {
  name: "wa_probe",
  tools: [
    { name: "echo_probe", description: "Echo", inputSchema: { type: "object" } },
    { name: "deny_probe", description: "Deny", inputSchema: { type: "object" } },
  ],
  command: { command: "node", args: ["tool-host.mjs"], env: { PROBE_TOKEN: "secret" } },
};

function fakeRunner(handler) {
  return { run: async (request) => handler(request) };
}

function argValue(args, flag) {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
}

async function waitForFile(path, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { return await readFile(path, "utf8"); } catch { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${path}`);
}

test("Claude delegated arguments use strict isolation, explicit allow-list, and deny built-ins", () => {
  const args = buildClaudeAgentArgs({
    model: "claude-sonnet-4-5",
    host,
    configPath: "/tmp/mcp.json",
    prompt: "use tools",
  });
  assert.ok(args.includes("-p"));
  assert.equal(argValue(args, "--output-format"), "json");
  assert.equal(argValue(args, "--permission-mode"), "default");
  assert.equal(argValue(args, "--setting-sources"), "");
  assert.ok(args.includes("--strict-mcp-config"));
  assert.equal(argValue(args, "--mcp-config"), "/tmp/mcp.json");
  assert.equal(argValue(args, "--model"), "claude-sonnet-4-5");
  assert.equal(args.at(-1), "use tools");
  assert.equal(argValue(args, "--allowedTools"), "mcp__wa_probe__echo_probe,mcp__wa_probe__deny_probe");

  const denied = argValue(args, "--disallowedTools").split(",");
  for (const tool of ["Bash", "BashOutput", "KillShell", "PowerShell", "Read", "Edit", "Write", "MultiEdit", "NotebookEdit", "Glob", "Grep", "WebFetch", "WebSearch", "Task", "Agent", "TodoWrite", "AskUserQuestion", "Skill", "SlashCommand", "ExitPlanMode", "ListMcpResourcesTool", "ReadMcpResourceTool"]) {
    assert.ok(denied.includes(tool), `missing denied built-in ${tool}`);
  }
  assert.ok(!denied.includes("*"));
  assert.ok(!denied.includes("mcp__*"));
  assert.ok(denied.every((tool) => !tool.startsWith("mcp__wa_probe__")));
  assert.equal(denied.includes("mcp__wa_probe__echo_probe"), false);
  assert.ok(!args.includes("--dangerously-skip-permissions"));
  assert.ok(!args.includes("--allow-dangerously-skip-permissions"));
  assert.equal(args.includes("--permission-mode") && args.includes("bypassPermissions"), false);
  assert.equal(CLAUDE_BUILTIN_TOOLS.includes("Bash"), true);
});

test("Claude MCP tool names are sanitized consistently for allow rules", () => {
  const args = buildClaudeAgentArgs({
    model: "claude-default",
    host: {
      ...host,
      name: "wa.probe",
      tools: [{ name: "echo.tool", description: "Echo", inputSchema: { type: "object" } }],
    },
    configPath: "/tmp/mcp.json",
    prompt: "go",
  });
  assert.equal(argValue(args, "--allowedTools"), "mcp__wa_probe__echo_tool");
  assert.equal(args.includes("--model"), false);
});

test("Claude delegated run writes an ephemeral strict MCP config and parses structured usage", async () => {
  let captured;
  let configPathDuringRun;
  const runner = fakeRunner(async (request) => {
    captured = request;
    configPathDuringRun = argValue(request.args, "--mcp-config");
    const info = await stat(configPathDuringRun);
    assert.equal(info.mode & 0o777, 0o600);
    const config = JSON.parse(await readFile(configPathDuringRun, "utf8"));
    assert.deepEqual(Object.keys(config.mcpServers), ["wa_probe"]);
    assert.equal(config.mcpServers.wa_probe.command, "node");
    assert.deepEqual(config.mcpServers.wa_probe.args, ["tool-host.mjs"]);
    assert.deepEqual(config.mcpServers.wa_probe.env, { PROBE_TOKEN: "secret" });
    return {
      exitCode: 0,
      stderr: "",
      timedOut: false,
      stdout: JSON.stringify({
        type: "result",
        subtype: "success",
        is_error: false,
        result: "finished",
        total_cost_usd: 0.12,
        modelUsage: {
          "claude-sonnet-4-5": {
            inputTokens: 100,
            outputTokens: 20,
            cacheReadInputTokens: 5,
            cacheCreationInputTokens: 7,
            costUSD: 0.12,
          },
        },
      }),
    };
  });
  const provider = new ClaudeProvider(runner, "claude-sonnet-4-5");
  const result = await provider.runAgent({
    systemPrompt: "system",
    prompt: "user",
    toolHost: host,
    cwd: "/tmp/workspace",
  });
  assert.equal(result.text, "finished");
  assert.equal(result.provider, "claude");
  assert.equal(result.model, "claude-sonnet-4-5");
  assert.equal(result.usage.inputTokens, 100);
  assert.equal(result.usage.outputTokens, 20);
  assert.equal(result.usage.cacheReadTokens, 5);
  assert.equal(result.usage.cacheWriteTokens, 7);
  assert.equal(result.usage.providerCostUsd, 0.12);
  assert.equal(result.usage.actualModel, "claude-sonnet-4-5");
  assert.equal(result.usage.requests, 1);
  assert.equal(captured.command, "claude");
  assert.equal(captured.cwd, "/tmp/workspace");
  assert.equal(captured.isolateProcessGroup, true);
  assert.equal(captured.args.at(-1), "system\n\nuser");
  assert.equal(existsSync(configPathDuringRun), false);
});

test("Claude parsing surfaces structured errors and usage fallbacks", () => {
  const fallback = parseClaudeResult(JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    result: "ok",
    total_cost_usd: 0.01,
    usage: {
      input_tokens: 10,
      output_tokens: 2,
      cache_read_input_tokens: 3,
      cache_creation_input_tokens: 4,
    },
  }));
  assert.equal(fallback.text, "ok");
  assert.equal(fallback.usage.inputTokens, 10);
  assert.equal(fallback.usage.cacheReadTokens, 3);
  assert.equal(fallback.usage.cacheWriteTokens, 4);

  assert.throws(() => parseClaudeResult("not json"), /invalid JSON/);
  assert.throws(() => parseClaudeResult(JSON.stringify({ type: "assistant", result: "x" })), /unexpected output type/);
  assert.throws(() => parseClaudeResult(JSON.stringify({ type: "result", subtype: "error_during_execution" })), /error_during_execution/);
  assert.throws(() => parseClaudeResult(JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "denied" })), /denied/);
  assert.throws(() => parseClaudeResult(JSON.stringify({ type: "result", subtype: "success", is_error: false })), /result text is missing/);
});

test("Claude non-zero exit reports structured stdout errors", async () => {
  const provider = new ClaudeProvider(fakeRunner(async () => ({
    exitCode: 1,
    stdout: JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "tool denied by policy" }),
    stderr: "",
    timedOut: false,
  })));
  await assert.rejects(
    () => provider.runAgent({ prompt: "x", toolHost: host }),
    /claude failed with exit code 1: tool denied by policy/,
  );
});

test("Claude completion is non-interactive and isolated", async () => {
  let captured;
  const provider = new ClaudeProvider(fakeRunner(async (request) => {
    captured = request;
    return { exitCode: 0, stdout: "completed", stderr: "", timedOut: false };
  }));
  const result = await provider.complete({ prompt: "hello", system: "sys" });
  assert.equal(result.text, "completed");
  assert.ok(captured.args.includes("-p"));
  assert.equal(argValue(captured.args, "--output-format"), "text");
  assert.equal(argValue(captured.args, "--permission-mode"), "plan");
  assert.equal(argValue(captured.args, "--setting-sources"), "");
  assert.ok(captured.args.includes("--strict-mcp-config"));
  assert.ok(captured.args.includes("--disallowedTools"));
  assert.equal(captured.args.includes("--mcp-config"), false);
});

test("Claude probe requires the version-specific flags the adapter relies on", async () => {
  const env = { get: () => undefined, cwd: () => process.cwd(), home: () => process.cwd() };
  const fullHelp = "--print --output-format --mcp-config --strict-mcp-config --setting-sources --allowedTools --disallowedTools --permission-mode";
  const full = new ModelProviderFactory(
    env,
    fakeRunner(async (request) => ({ exitCode: 0, stdout: request.args.includes("--help") ? fullHelp : "{}", stderr: "", timedOut: false })),
  );
  const supported = await full.resolveCapabilities({ provider: "claude", model: "claude-sonnet" }, "delegated-agent");
  assert.equal(supported.features.agentExecution.status, "supported");
  const missing = new ModelProviderFactory(
    env,
    fakeRunner(async () => ({ exitCode: 0, stdout: "--mcp-config --strict-mcp-config --allowedTools --disallowedTools --output-format --print --permission-mode", stderr: "", timedOut: false })),
  );
  const unsupported = await missing.resolveCapabilities({ provider: "claude", model: "claude-sonnet" }, "delegated-agent");
  assert.equal(unsupported.features.agentExecution.status, "unsupported");
  assert.match(unsupported.features.agentExecution.reason, /setting-sources/);
});

test("Claude adapter arguments match the installed CLI help without assuming newer flags", (t) => {
  const args = buildClaudeAgentArgs({ model: "claude-sonnet", host, configPath: "/tmp/mcp.json", prompt: "x" });
  const composed = args
    .filter((arg) => arg.startsWith("--") && arg !== "--")
    .map((arg) => arg.split("=")[0]);
  const help = spawnSync("claude", ["--help"], { encoding: "utf8" });
  if (help.error?.code === "ENOENT") {
    t.skip("claude CLI is not installed");
    return;
  }
  assert.equal(help.status, 0, help.stderr);
  for (const flag of composed) assert.ok(help.stdout.includes(flag), `installed Claude help is missing ${flag}`);
  for (const newer of ["--tools", "--permission-prompts", "--json-schema", "--bare"]) {
    if (!help.stdout.includes(newer)) assert.equal(composed.includes(newer), false, `${newer} is not supported by this installed CLI`);
  }
});

test("Claude process-group cancellation terminates the CLI and descendants", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wa-claude-fake-"));
  const marker = join(dir, "child.pid");
  const executable = join(dir, "claude");
  await writeFile(executable, `#!/bin/sh\nsleep 30 &\necho $! > '${marker}'\nwait\n`);
  await chmod(executable, 0o755);
  const originalPath = process.env.PATH;
  process.env.PATH = `${dir}:${originalPath ?? ""}`;
  try {
    const provider = new ClaudeProvider(new NodeProcessRunner(), "claude-default");
    const controller = new AbortController();
    const pending = provider.runAgent({ prompt: "x", toolHost: host }, controller.signal);
    await waitForFile(marker);
    const pid = Number(await readFile(marker, "utf8"));
    controller.abort();
    await assert.rejects(() => pending, /interrupted|abort/i);
    await new Promise((resolve) => setTimeout(resolve, 200));
    let alive = true;
    try { process.kill(pid, 0); } catch { alive = false; }
    assert.equal(alive, false, `descendant process ${pid} survived Claude cancellation`);
  } finally {
    if (originalPath === undefined) delete process.env.PATH;
    else process.env.PATH = originalPath;
    await rm(dir, { recursive: true, force: true });
  }
});
