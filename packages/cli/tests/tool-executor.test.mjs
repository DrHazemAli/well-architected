import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

import { BoundedToolExecutor } from "../dist/domain/tools/ToolExecutor.js";
import { ToolExecutionBudget, ToolExecutionError } from "../dist/domain/tools/index.js";
import { WorkerTaskRunner } from "../dist/infrastructure/tools/WorkerTaskRunner.js";

const clock = { nowMs: () => 0 };

function manualScheduler() {
  let now = 0;
  const entries = [];
  return {
    schedule(delayMs, callback) {
      const entry = { at: now + delayMs, callback, cancelled: false };
      entries.push(entry);
      return { cancel: () => { entry.cancelled = true; } };
    },
    advance(ms) {
      now += ms;
      for (const entry of entries.splice(0)) {
        if (!entry.cancelled && entry.at <= now) entry.callback();
      }
    },
  };
}

const limits = { maxInputBytes: 4096, maxOutputBytes: 4096, timeoutMs: 1000, maxCalls: 2 };
const tools = new Map();
const tool = (name, handler) => tools.set(name, { definition: { name, description: name, inputSchema: {} }, ...handler });

test("tool executor enforces lookup, validation, authorization, budget and limits", async () => {
  const scheduler = manualScheduler();
  const executor = new BoundedToolExecutor({ scheduler, isolation: new WorkerTaskRunner(), clock });
  let calls = 0;
  tool("echo", { mutatesState: false, validateInput: (v) => v, execute: async (v) => { calls += 1; return { content: String(v.text) }; } });
  const authorizer = { authorize: async ({ input }) => ({ allowed: input.text !== "deny", reason: "denied by test" }) };
  const budget = new ToolExecutionBudget(2);
  const ok = await executor.execute({ call: { id: "1", name: "echo", arguments: { text: "ok" } }, tools: { tools }, authorizer, limits, scope: {} }, budget);
  assert.equal(ok.result.content, "ok");
  assert.equal(calls, 1);

  await assert.rejects(() => executor.execute({ call: { id: "2", name: "missing", arguments: {} }, tools: { tools }, authorizer, limits, scope: {} }, budget), (error) => error instanceof ToolExecutionError && error.code === "unknown_tool");
  await assert.rejects(() => executor.execute({ call: { id: "3", name: "echo", arguments: { text: "deny" } }, tools: { tools }, authorizer, limits, scope: {} }, budget), (error) => error.code === "denied");
  await assert.rejects(() => executor.execute({ call: { id: "4", name: "echo", arguments: { big: "x".repeat(5000) } }, tools: { tools }, authorizer, limits, scope: {} }, budget), (error) => error.code === "limit");
  await assert.rejects(() => executor.execute({ call: { id: "5", name: "echo", arguments: { text: "ok" } }, tools: { tools }, authorizer, limits, scope: {} }, budget), (error) => error.code === "limit");
});

test("read-only cooperative cancellation returns cancelled and discards late result", async () => {
  const scheduler = manualScheduler();
  const executor = new BoundedToolExecutor({ scheduler, isolation: new WorkerTaskRunner(), clock });
  let release;
  tool("wait", { mutatesState: false, validateInput: (v) => v, execute: (v) => new Promise((resolve) => { release = () => resolve({ content: "late" }); }) });
  const controller = new AbortController();
  const pending = executor.execute({ call: { id: "1", name: "wait", arguments: {} }, tools: { tools }, authorizer: { authorize: () => ({ allowed: true }) }, limits, scope: {}, signal: controller.signal }, new ToolExecutionBudget(1));
  await Promise.resolve();
  controller.abort();
  await assert.rejects(() => pending, (error) => error.code === "cancelled");
  release();
});

test("isolated mutation cannot commit after timeout or cancellation", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wa-tool-test-"));
  try {
    const moduleFile = join(dir, "prep.mjs");
    await writeFile(moduleFile, `
      export async function prepare(input) { return { value: input.value }; }
      export async function forever() { while (true) {} }
    `);
    const moduleUrl = pathToFileURL(moduleFile).href;
    let committed = 0;
    tool("mutate", {
      mutatesState: true,
      validateInput: (v) => v,
      prepare: { moduleUrl, exportName: "prepare" },
      commit: async () => { committed += 1; return { content: "committed" }; },
    });
    tool("hang", {
      mutatesState: true,
      validateInput: (v) => v,
      prepare: { moduleUrl, exportName: "forever" },
      commit: async () => { committed += 100; return { content: "should not commit" }; },
    });
    const authorizer = { authorize: () => ({ allowed: true }) };
    const scheduler = manualScheduler();
    const executor = new BoundedToolExecutor({ scheduler, isolation: new WorkerTaskRunner(), clock });
    const result = await executor.execute({ call: { id: "1", name: "mutate", arguments: { value: 7 } }, tools: { tools }, authorizer, limits, scope: {} }, new ToolExecutionBudget(2));
    assert.equal(result.committed, true);
    assert.equal(committed, 1);

    const hanging = executor.execute({ call: { id: "2", name: "hang", arguments: {} }, tools: { tools }, authorizer, limits, scope: {} }, new ToolExecutionBudget(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    scheduler.advance(1000);
    await assert.rejects(() => hanging, (error) => error.code === "timeout");
    assert.equal(committed, 1);

    const controller = new AbortController();
    controller.abort();
    await assert.rejects(() => executor.execute({ call: { id: "3", name: "mutate", arguments: { value: 1 } }, tools: { tools }, authorizer, limits, scope: {}, signal: controller.signal }, new ToolExecutionBudget(2)), (error) => error.code === "cancelled");
    assert.equal(committed, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
