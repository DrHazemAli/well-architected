import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

const cli = resolve(import.meta.dirname, "..", "dist", "cli.js");
const examples = resolve(import.meta.dirname, "../../..", "skills/software-engineering/checked-plan/assets/examples");
const roots = [];

async function fixture(name = "valid") {
  const directory = await mkdtemp(join(tmpdir(), "wa-plan-test-"));
  roots.push(directory);
  await cp(join(examples, name), directory, { recursive: true });
  return directory;
}

after(async () => {
  await Promise.all(roots.map((directory) => rm(directory, { recursive: true, force: true })));
});

function runCli(args, options = {}) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [cli, ...args], {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.stdin.end(options.stdin ?? "");
    child.on("exit", (code) => resolvePromise({ code, stdout, stderr }));
  });
}

function hookPayload(event, cwd, extra = {}) {
  return JSON.stringify({
    hook_event_name: event,
    session_id: "session-plan",
    prompt_id: "prompt-plan",
    cwd,
    ...extra,
  });
}

async function rewritePlan(directory, mutate) {
  const path = join(directory, "plan.yaml");
  const plan = parseYaml(await readFile(path, "utf8"));
  mutate(plan);
  await writeFile(path, stringifyYaml(plan));
}

test("plan check and verify prove fresh evidence and catch scope and stale drift", async () => {
  const valid = await fixture();
  const clean = await runCli(["plan", "check", "plan.yaml", "--changed-file", "src/orders.py", "--json"], { cwd: valid });
  assert.equal(clean.code, 0, clean.stderr);
  assert.equal(JSON.parse(clean.stdout).ok, true);

  const undeclared = await runCli(["plan", "check", "plan.yaml", "--changed-file", "src/extra.py"], { cwd: valid });
  assert.equal(undeclared.code, 1);
  assert.match(undeclared.stdout, /undeclared-change.*src\/extra\.py/);

  const stale = await fixture("stale-evidence");
  const staleResult = await runCli(["plan", "check", "plan.yaml", "--json"], { cwd: stale });
  assert.equal(staleResult.code, 1);
  assert.ok(JSON.parse(staleResult.stdout).findings.some((f) => f.rule === "stale-evidence"));

  const pending = await fixture();
  await rewritePlan(pending, (plan) => {
    plan.status = "implementing";
    plan.proofs = [{ id: "P1", kind: "command", result: "pending" }];
  });
  const verified = await runCli(["plan", "verify", "plan.yaml", "--json"], { cwd: pending });
  assert.equal(verified.code, 0, verified.stderr);
  const verifyPayload = JSON.parse(verified.stdout);
  assert.equal(verifyPayload.ok, true);
  assert.equal(verifyPayload.verifications[0].passed, true);
  const proofPath = join(pending, ".well-architected/proofs/orders-idempotency/P1.json");
  const proof = JSON.parse(await readFile(proofPath, "utf8"));
  assert.equal(proof.result, "pass");
  assert.equal(proof.fingerprint, verifyPayload.fingerprint);
  const afterVerify = await runCli(["plan", "check", "plan.yaml", "--json"], { cwd: pending });
  assert.equal(afterVerify.code, 0, afterVerify.stderr);

  await writeFile(join(pending, "src/orders.py"), "\n# drift after verification\n", { flag: "a" });
  const drifted = await runCli(["plan", "check", "plan.yaml", "--json"], { cwd: pending });
  assert.equal(drifted.code, 1);
  assert.ok(JSON.parse(drifted.stdout).findings.some((f) => f.rule === "stale-evidence"));

  const failing = await fixture();
  await rewritePlan(failing, (plan) => {
    plan.status = "implementing";
    plan.proofs = [{ id: "P1", kind: "command", result: "pending" }];
    plan.verifications[0].command = ["python3", "-c", "import sys; sys.exit(1)"];
  });
  const failedVerify = await runCli(["plan", "verify", "plan.yaml"], { cwd: failing });
  assert.equal(failedVerify.code, 1);
  assert.match(failedVerify.stdout, /FAIL v1/);
  assert.match(failedVerify.stdout, /proof-failed/);
});

test("plan init, brief and plan guard hook enforce scope, completion and compaction", async () => {
  const fresh = await mkdtemp(join(tmpdir(), "wa-plan-init-"));
  roots.push(fresh);
  const init = await runCli(["plan", "init", "demo-task", "--objective", "Ship a safe change", "--json"], { cwd: fresh });
  assert.equal(init.code, 0, init.stderr);
  assert.ok((await stat(join(fresh, ".well-architected/plans/demo-task.yaml"))).isFile());
  assert.ok((await stat(join(fresh, ".well-architected/plan-guard.yaml"))).isFile());
  const brief = await runCli(["plan", "brief", "demo-task"], { cwd: fresh });
  assert.equal(brief.code, 0, brief.stderr);
  assert.match(brief.stdout, /Plan brief: demo-task/);
  assert.match(brief.stdout, /Hard constraints/);

  const app = await fixture();
  await rewritePlan(app, (plan) => {
    plan.status = "implementing";
    plan.proofs = [{ id: "P1", kind: "command", result: "pending" }];
  });
  const guard = (event, extra = {}) => runCli(
    ["plan", "guard", "--plan", "plan.yaml"],
    { cwd: app, stdin: hookPayload(event, app, extra) },
  );

  const allowed = await guard("PreToolUse", {
    tool_name: "Edit", tool_input: { file_path: join(app, "src/orders.py") },
  });
  assert.equal(allowed.code, 0);
  assert.equal(allowed.stdout, "");

  const denied = await guard("PreToolUse", {
    tool_name: "Edit", tool_input: { file_path: join(app, "src/other.py") },
  });
  assert.match(denied.stdout, /out-of-plan-file/);
  assert.match(denied.stdout, /permissionDecision.*deny/);

  const dependency = await guard("PreToolUse", {
    tool_name: "Bash", tool_input: { command: "npm install left-pad" },
  });
  assert.match(dependency.stdout, /dependency-change/);
  assert.match(dependency.stdout, /permissionDecision.*deny/);

  const context = await guard("UserPromptSubmit", { prompt: "continue" });
  assert.match(context.stdout, /orders-idempotency/);
  assert.match(context.stdout, /additionalContext/);

  const stop = await guard("Stop", { stop_hook_active: false, last_assistant_message: "Implemented and done." });
  assert.match(stop.stdout, /unverified-completion/);
  assert.match(stop.stdout, /"decision": "block"/);
  const loopGuard = await guard("Stop", { stop_hook_active: true, last_assistant_message: "Implemented and done." });
  assert.equal(loopGuard.stdout, "");

  const task = await guard("TaskCompleted", { task_id: "1", task_subject: "finish" });
  assert.match(task.stdout, /"decision": "block"/);
  assert.match(task.stdout, /unverified-task/);

  const compact = await guard("PreCompact", { trigger: "manual" });
  assert.equal(compact.code, 0);
  assert.match(compact.stdout, /Preserve this checked plan contract/);
  assert.match(compact.stdout, /orders-idempotency/);
});

test("configurable semantic judge runs at its cadence and can block drift", async () => {
  const app = await fixture();
  let calls = 0;
  let requestBody = null;
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      calls += 1;
      requestBody = JSON.parse(body);
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              status: "drifting",
              findings: [{ kind: "decision-violation", plan_ref: "hc-01", message: "Scope widened beyond the plan." }],
            }),
          },
        }],
      }));
    });
  });
  await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
  try {
    const port = server.address().port;
    await writeFile(join(app, ".well-architected/plan-guard.yaml"), stringifyYaml({
      schema_version: 1,
      plan: "plan.yaml",
      mode: "enforce",
      stop: { check: true, action: "block", require_verified: true, semantic: "every_turn", every_n_turns: 1 },
      semantic_judge: {
        enabled: true,
        provider: "openai-compatible",
        model: "judge-model",
        api_base: `http://127.0.0.1:${port}/v1`,
        timeout_seconds: 10,
        on_drift: "block",
        stop: "every_turn",
        every_n_turns: 1,
      },
    }));
    const result = await runCli(["plan", "guard"], {
      cwd: app,
      stdin: hookPayload("Stop", app, { stop_hook_active: false, last_assistant_message: "All done." }),
    });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(calls, 1);
    assert.match(requestBody.messages.at(-1).content, /orders-idempotency/);
    assert.match(result.stdout, /"decision": "block"/);
    assert.match(result.stdout, /semantic judge: drifting/);
  } finally {
    server.close();
  }
});

test("wa create wires the plan hook, gate check and starter guidance", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wa-plan-create-"));
  roots.push(directory);
  const result = await runCli(["create", "plan-app", "--yes", "--json"], { cwd: directory });
  assert.equal(result.code, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.ok(payload.answers.hooks.includes("plan"));
  const target = join(directory, "plan-app");
  assert.ok((await stat(join(target, ".claude/hooks/plan_guard.py"))).isFile());
  assert.match(await readFile(join(target, ".claude/settings.json"), "utf8"), /plan_guard\.py/);
  assert.match(await readFile(join(target, ".well-architected/gate.yaml"), "utf8"), /checked-plan/);
  assert.match(await readFile(join(target, "AGENTS.md"), "utf8"), /Plan contracts/);
  assert.match(await readFile(join(target, ".well-architected/policies.yaml"), "utf8"), /wa plan verify/);
});

