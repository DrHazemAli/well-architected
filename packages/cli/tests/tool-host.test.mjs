import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

import { toolHostCommand } from "../dist/app/ToolHostCommand.js";

async function rpc(command, requests, env = {}) {
  const child = spawn(command.command, [...command.args], { env: { ...process.env, ...(command.env ?? {}), ...env }, stdio: ["pipe", "pipe", "pipe"] });
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.setEncoding("utf8");
  let errors = "";
  child.stderr.on("data", (chunk) => { errors += chunk; });
  for (const request of requests) child.stdin.write(`${JSON.stringify(request)}\n`);
  child.stdin.end();
  const code = await new Promise((resolve) => child.on("exit", resolve));
  assert.equal(code, 0, errors);
  return output.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function moduleSource() {
  return `
    import { BoundedToolExecutor } from ${JSON.stringify(pathToFileURL(join(process.cwd(), "packages/cli/dist/domain/tools/ToolExecutor.js")).href)};
    import { ToolExecutionBudget } from ${JSON.stringify(pathToFileURL(join(process.cwd(), "packages/cli/dist/domain/tools/index.js")).href)};
    const tools = new Map();
    tools.set("echo_probe", {
      definition: { name: "echo_probe", description: "Echo", inputSchema: { type: "object", properties: { value: { type: "string" } }, required: ["value"], additionalProperties: false } },
      mutatesState: false,
      validateInput(value) {
        if (typeof value !== "object" || value === null || typeof value.value !== "string") throw new Error("value required");
        return value;
      },
      async execute(input) {
        if (input.value === "deny") throw new Error("denied by policy");
        return { content: String(input.value), structured: { value: input.value } };
      },
    });
    export function createToolHost() {
      return {
        name: "wa-probe",
        tools: { tools },
        authorizer: { authorize({ input }) { return { allowed: input.value !== "deny", reason: "value is denied" }; } },
        limits: { maxInputBytes: 1024, maxOutputBytes: 1024, timeoutMs: 1000, maxCalls: 5 },
        scope: {},
        maxCalls: 5,
      };
    }
  `;
}

test("tool host command serves tools through the shared bounded executor", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wa-tool-host-test-"));
  try {
    const moduleFile = join(dir, "tools.mjs");
    await writeFile(moduleFile, moduleSource());
    const command = toolHostCommand({ moduleUrl: pathToFileURL(moduleFile).href, exportName: "createToolHost", name: "wa-probe" });
    const responses = await rpc(command, [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "echo_probe", arguments: { value: "OK" } } },
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "echo_probe", arguments: { value: "deny" } } },
      { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "echo_probe", arguments: {} } },
    ]);
    assert.equal(responses[0].result.serverInfo.name, "wa-probe");
    assert.equal(responses[1].result.tools[0].name, "echo_probe");
    assert.deepEqual(responses[2].result.structuredContent, { value: "OK" });
    assert.equal(responses[2].result.isError, false);
    assert.equal(responses[3].result.isError, true);
    assert.match(responses[3].result.content[0].text, /denied/);
    assert.equal(responses[4].result.isError, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
