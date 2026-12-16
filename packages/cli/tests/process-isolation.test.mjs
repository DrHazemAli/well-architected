import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { NodeProcessRunner } from "../dist/infrastructure/process/NodeProcessRunner.js";

async function waitForFile(path, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { return await readFile(path, "utf8"); } catch { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${path}`);
}

test("isolated process-group cancellation terminates descendants", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wa-process-test-"));
  try {
    const pidFile = join(dir, "child.pid");
    const script = `
      const { spawn } = require("node:child_process");
      const { writeFileSync } = require("node:fs");
      const child = spawn("sleep", ["30"], { stdio: "ignore" });
      writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));
      setTimeout(() => {}, 30000);
    `;
    const runner = new NodeProcessRunner();
    const controller = new AbortController();
    const pending = runner.run({
      command: process.execPath,
      args: ["-e", script],
      isolateProcessGroup: true,
      signal: controller.signal,
    });
    await waitForFile(pidFile);
    const pid = Number(await waitForFile(pidFile));
    controller.abort();
    await assert.rejects(() => pending, /interrupted|abort/i);
    await new Promise((resolve) => setTimeout(resolve, 150));
    let alive = true;
    try { process.kill(pid, 0); } catch { alive = false; }
    assert.equal(alive, false, `descendant process ${pid} survived cancellation`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
