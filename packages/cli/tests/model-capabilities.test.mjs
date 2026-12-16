import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";

import { ModelProviderFactory } from "../dist/infrastructure/providers/ModelProviderFactory.js";

const env = (values = {}) => ({
  get: (name) => values[name],
  cwd: () => process.cwd(),
  home: () => process.cwd(),
});

function fakeRunner(handler) {
  return { run: async (request) => handler(request) };
}

function fakeCli(help) {
  return fakeRunner(async (request) => ({ exitCode: 0, stdout: request.args.includes("--help") ? help : '{"result":"ok"}', stderr: "", timedOut: false }));
}

test("capabilities resolve by provider, model, endpoint, mode and config override", async () => {
  const factory = new ModelProviderFactory(env(), fakeRunner(async () => ({ exitCode: 1, stdout: "", stderr: "", timedOut: false })));
  const defaultProfile = await factory.resolveCapabilities({ provider: "openai", model: "gpt-4o-mini" }, "completion");
  assert.equal(defaultProfile.features.completion.status, "supported");
  assert.equal(defaultProfile.features.toolCalling.status, "supported");

  const unknownModel = await factory.resolveCapabilities({ provider: "openai", model: "unlisted-model" }, "tool-calling");
  assert.equal(unknownModel.features.toolCalling.status, "unknown");

  const customEndpoint = await factory.resolveCapabilities(
    { provider: "openai", model: "gpt-4o-mini", apiBase: "https://proxy.example/v1" },
    "tool-calling",
  );
  assert.equal(customEndpoint.features.toolCalling.status, "unknown");

  const overridden = await factory.resolveCapabilities(
    { provider: "openai", model: "unlisted-model", capabilityOverrides: { toolCalling: "supported" } },
    "tool-calling",
  );
  assert.equal(overridden.features.toolCalling.status, "supported");
  assert.equal(overridden.features.toolCalling.source, "config-override");

  const hardUnsupported = await factory.resolveCapabilities(
    { provider: "openai", model: "gpt-4o-mini", capabilityOverrides: { agentExecution: "supported" } },
    "delegated-agent",
  );
  assert.equal(hardUnsupported.features.agentExecution.status, "unsupported");

  const claudeFactory = new ModelProviderFactory(env(), fakeCli("--print --output-format --mcp-config --strict-mcp-config --setting-sources --allowedTools --disallowedTools --permission-mode"));
  const claude = await claudeFactory.resolveCapabilities({ provider: "claude", model: "claude-sonnet" }, "delegated-agent");
  assert.equal(claude.features.agentExecution.status, "supported");
  const codex = await claudeFactory.resolveCapabilities({ provider: "codex", model: "gpt-6" }, "delegated-agent");
  assert.equal(codex.features.agentExecution.status, "unsupported");
});

test("turn-based tool calling normalizes OpenAI payload and usage", async () => {
  let seenBody;
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      seenBody = JSON.parse(body);
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({
        choices: [{
          message: { content: "", tool_calls: [{ id: "call-1", function: { name: "read_file", arguments: "{\"path\":\"a.ts\"}" } }] },
          finish_reason: "tool_calls",
        }],
        usage: { prompt_tokens: 10, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 2 } },
      }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    const factory = new ModelProviderFactory(env(), fakeRunner(async () => ({ exitCode: 0, stdout: "", stderr: "", timedOut: false })));
    const provider = factory.create({ provider: "openai-compatible", model: "local", apiBase: `http://127.0.0.1:${port}/v1` });
    const result = await provider.turn({
      messages: [{ role: "user", content: "read" }],
      tools: [{ name: "read_file", description: "Read", inputSchema: { type: "object" } }],
    });
    assert.equal(seenBody.tools[0].function.name, "read_file");
    assert.equal(result.toolCalls[0].name, "read_file");
    assert.deepEqual(result.toolCalls[0].arguments, { path: "a.ts" });
    assert.equal(result.stopReason, "tool_use");
    assert.equal(result.usage.inputTokens, 8);
    assert.equal(result.usage.cacheReadTokens, 2);
  } finally {
    server.close();
  }
});

test("prompt caching capability is model/endpoint aware and rejects fall back once", async () => {
  const bodies = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      bodies.push(JSON.parse(body));
      response.setHeader("content-type", "application/json");
      if (bodies.length === 1) {
        response.statusCode = 422;
        response.end(JSON.stringify({ error: { message: "cache_control unsupported" } }));
      } else {
        response.end(JSON.stringify({ content: [{ type: "text", text: "ok" }] }));
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    const values = { TEST_ANTHROPIC: "secret" };
    const factory = new ModelProviderFactory(env(values), fakeRunner(async () => ({ exitCode: 0, stdout: "", stderr: "", timedOut: false })));
    const provider = factory.create({ provider: "anthropic", model: "claude-sonnet-4-20250514", apiBase: `http://127.0.0.1:${port}/v1`, keyEnv: "TEST_ANTHROPIC" });
    const result = await provider.complete({ prompt: "hello", system: "sys", promptCache: "auto" });
    assert.equal(result.text, "ok");
    assert.deepEqual(bodies[0].system, [{ type: "text", text: "sys", cache_control: { type: "ephemeral" } }]);
    assert.equal(bodies[1].system, "sys");
    const supported = await factory.resolveCapabilities({ provider: "anthropic", model: "claude-sonnet-4-20250514" }, "completion");
    assert.equal(supported.features.promptCaching.status, "supported");
    const unknown = await factory.resolveCapabilities({ provider: "anthropic", model: "custom-model" }, "completion");
    assert.equal(unknown.features.promptCaching.status, "unknown");
  } finally {
    server.close();
  }
});
