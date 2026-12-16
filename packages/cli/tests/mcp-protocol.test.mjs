import assert from "node:assert/strict";
import { Readable, Writable } from "node:stream";
import { test } from "node:test";

import { McpServer } from "../dist/mcp/McpServer.js";
import { MemoryMcpToolset } from "../dist/mcp/memory/MemoryMcpToolset.js";
import { StdioMcpServer } from "../dist/infrastructure/mcp/StdioMcpServer.js";

class Collector extends Writable {
  chunks = [];
  _write(chunk, _encoding, callback) { this.chunks.push(chunk.toString()); callback(); }
  lines() { return this.chunks.join("").split("\n").filter(Boolean).map((line) => JSON.parse(line)); }
}

function memoryFixture() {
  return {
    async search() {
      return [{ record: { id: "m1", kind: "decision", title: "Auth rollout", body: "Keep old path", source: null, revision: null, createdAt: "2026-01-01T00:00:00Z" }, score: 1, excerpt: "Keep old path" }];
    },
    async get(_repo, id) { return id === "m1" ? { id: "m1", kind: "decision", title: "Auth rollout" } : null; },
  };
}

test("memory MCP protocol stays compatible through the generic transport", async () => {
  const requests = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "ping" },
    { jsonrpc: "2.0", id: 3, method: "tools/list" },
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "memory_search", arguments: { query: "auth" } } },
    { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "memory_search", arguments: { query: "" } } },
    { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "memory_get", arguments: { id: "missing" } } },
    { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "unknown", arguments: {} } },
    { jsonrpc: "2.0", id: 8, method: "unknown/method" },
    { jsonrpc: "2.0", id: 9, method: "tools/call", params: { arguments: {} } },
  ];
  const input = Readable.from(requests.map((request) => `${JSON.stringify(request)}\n`));
  const output = new Collector();
  const server = new McpServer({ repo: "/tmp/repo", memory: memoryFixture(), version: "1.0.2", input, output });
  await server.run();
  const byId = new Map(output.lines().map((response) => [response.id, response]));
  assert.equal(output.lines().length, 9);
  assert.equal(byId.get(1).result.protocolVersion, "2025-06-18");
  assert.equal(byId.get(1).result.serverInfo.name, "wa-memory");
  assert.match(byId.get(1).result.instructions, /Read-only project memory/);
  assert.deepEqual(byId.get(2).result, {});
  assert.deepEqual(byId.get(3).result.tools.map((tool) => tool.name), ["memory_search", "memory_get"]);
  assert.equal(byId.get(4).result.structuredContent.count, 1);
  assert.equal(byId.get(4).result.structuredContent.semantic, false);
  assert.equal(byId.get(5).error.code, -32602);
  assert.match(byId.get(5).error.message, /non-empty query/);
  assert.equal(byId.get(6).result.isError, true);
  assert.match(byId.get(6).result.content[0].text, /No memory record missing/);
  assert.equal(byId.get(7).error.code, -32602);
  assert.equal(byId.get(8).error.code, -32601);
  assert.equal(byId.get(9).error.code, -32602);
  const malformed = new Collector();
  await new StdioMcpServer({
    descriptor: { name: "test", version: "1", instructions: "" },
    tools: new MemoryMcpToolset({ repo: "/tmp/repo", memory: memoryFixture() }),
    input: Readable.from(["{not-json\n"]),
    output: malformed,
  }).run();
  assert.equal(malformed.lines()[0].error.code, -32700);
});
