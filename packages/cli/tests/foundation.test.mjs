import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { CompositionRoot } from "../dist/app/CompositionRoot.js";
import { ConfigService } from "../dist/domain/config/ConfigService.js";
import { modelConfigSections } from "../dist/domain/config/ModelConfigService.js";
import { parseModelSettings, parsePricingTable } from "../dist/domain/modelConfig.js";
import { calculateUsageCost } from "../dist/domain/usage/pricing.js";
import { summarizeUsage, UsageAccountingService } from "../dist/domain/usage/accounting.js";
import { UsageAccountingProviderRegistry } from "../dist/domain/usage/UsageAccountingRegistry.js";
import { BoundedToolExecutor } from "../dist/domain/tools/ToolExecutor.js";
import { BoundedMcpToolset } from "../dist/infrastructure/mcp/BoundedMcpToolset.js";
import { WorkerTaskRunner } from "../dist/infrastructure/tools/WorkerTaskRunner.js";
import { JsonlUsageLedgerRepository } from "../dist/infrastructure/usage/JsonlUsageLedgerRepository.js";
import { YamlConfigRepository } from "../dist/infrastructure/config/YamlConfigRepository.js";
import { NodeFileStore } from "../dist/infrastructure/files/NodeFileStore.js";

const cli = resolve(import.meta.dirname, "..", "dist", "cli.js");

function memoryEnv(values = {}) {
  return {
    get: (name) => values[name],
    cwd: () => values.cwd ?? process.cwd(),
    home: () => values.home ?? "/tmp/wa-foundation-home",
  };
}

function runCli(args, options = {}) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [cli, ...args], {
      cwd: options.cwd,
      env: { ...process.env, ...(options.env ?? {}) },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.stdin.end();
    child.on("exit", (code) => resolvePromise({ code, stdout, stderr }));
  });
}

async function gitRepo(dir) {
  const repo = join(dir, "repo");
  await mkdir(repo, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: repo });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repo });
  execFileSync("git", ["config", "user.name", "Tester"], { cwd: repo });
  await writeFile(join(repo, "README.md"), "# Test\n");
  execFileSync("git", ["add", "README.md"], { cwd: repo });
  execFileSync("git", ["commit", "-qm", "Initial commit"], { cwd: repo });
  return repo;
}

test("pricing calculation handles configured rates, cache fallbacks, actual-model lookup, provider cost, and unpriced usage", () => {
  const pricing = {
    openai: {
      "model-a": { input: 2, output: 4, cache_read: 1, cache_write: 3 },
      "model-alt": { input: 1, output: 2 },
    },
  };
  const full = calculateUsageCost("openai", "model-a", {
    inputTokens: 1_000_000,
    outputTokens: 500_000,
    cacheReadTokens: 100_000,
    cacheWriteTokens: 200_000,
    requests: 1,
  }, pricing);
  assert.equal(full.source, "config");
  assert.equal(full.matchedModel, "model-a");
  assert.ok(Math.abs(full.costUsd - 4.7) < 1e-12);

  const fallbackRates = calculateUsageCost("openai", "model-alt", {
    inputTokens: 1_000_000,
    outputTokens: 0,
    cacheReadTokens: 500_000,
    cacheWriteTokens: 500_000,
    requests: 1,
  }, pricing);
  assert.ok(Math.abs(fallbackRates.costUsd - 2) < 1e-12);

  const actualModel = calculateUsageCost("openai", "alias", {
    inputTokens: 1_000_000,
    outputTokens: 0,
    requests: 1,
    actualModel: "model-alt",
  }, pricing);
  assert.equal(actualModel.matchedModel, "model-alt");
  assert.equal(actualModel.costUsd, 1);

  const reported = calculateUsageCost("anthropic", "unknown", {
    inputTokens: 10,
    outputTokens: 5,
    requests: 1,
    providerCostUsd: 0.25,
  }, pricing);
  assert.equal(reported.source, "provider");
  assert.equal(reported.costUsd, 0.25);

  const unpriced = calculateUsageCost("anthropic", "unknown", { inputTokens: 10, outputTokens: 5, requests: 1 }, pricing);
  assert.equal(unpriced.source, "unpriced");
  assert.equal(unpriced.costUsd, null);
});

test("central usage accounting records priced entries and summarizes totals", async () => {
  const entries = [];
  const repository = {
    async append(entry) { entries.push(entry); },
    async list() { return [...entries]; },
  };
  const accounting = new UsageAccountingService(
    repository,
    async () => ({ openai: { "model-a": { input: 1, output: 2 } } }),
    { now: () => new Date("2026-01-02T03:04:05.000Z") },
  );
  const recorded = await accounting.record("openai", "model-a", {
    inputTokens: 1_000_000,
    outputTokens: 1_000_000,
    requests: 2,
  }, undefined, { idempotencyKey: "request-1" });
  assert.equal(recorded.timestamp, "2026-01-02T03:04:05.000Z");
  assert.equal(typeof recorded.entry_id, "string");
  assert.equal(recorded.idempotency_key, "request-1");
  assert.equal(recorded.requests, 2);
  assert.equal(recorded.cost_usd, 3);
  assert.equal(recorded.pricing_source, "config");
  await accounting.record("anthropic", "unpriced", { inputTokens: 5, outputTokens: 1, requests: 1 });
  const summary = await accounting.summary();
  assert.equal(summary.entries, 2);
  assert.equal(summary.requests, 3);
  assert.equal(summary.costUsd, 3);
  assert.equal(summary.unpricedEntries, 1);
  assert.equal(summary.byProvider.anthropic.unpricedEntries, 1);
  assert.equal(summarizeUsage(await accounting.entries()).inputTokens, 1_000_005);
});

test("JSONL usage ledger appends, validates, lists, and rejects malformed records", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wa-usage-ledger-"));
  try {
    const files = new NodeFileStore();
    const env = memoryEnv({ home: dir, XDG_STATE_HOME: join(dir, "state") });
    const repository = new JsonlUsageLedgerRepository(files, env);
    const entry = {
      schema_version: 1,
      entry_id: "entry-1",
      timestamp: "2026-01-01T00:00:00.000Z",
      provider: "openai",
      model: "m",
      requests: 1,
      input_tokens: 10,
      output_tokens: 2,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      cost_usd: 0.001,
      pricing_source: "config",
      priced_model: "m",
      idempotency_key: "same-request",
    };
    await Promise.all([repository.append(entry), repository.append(entry)]);
    assert.equal((await repository.list()).length, 1);

    await repository.append({ ...entry, entry_id: "entry-2", idempotency_key: "second-request" });
    assert.equal((await repository.list()).length, 2);

    const active = await readFile(repository.path(), "utf8");
    await writeFile(repository.path(), `${active}{"schema_version":1,"partial"`);
    assert.equal((await repository.list()).length, 2);
    await repository.append({ ...entry, entry_id: "entry-3", idempotency_key: "third-request" });
    assert.equal((await repository.list()).length, 3);
    await writeFile(repository.path(), `{"schema_version":1,"partial"`);
    await repository.append({ ...entry, entry_id: "entry-4", idempotency_key: "fourth-request" });
    assert.equal((await repository.list()).filter((item) => item.entry_id === "entry-4").length, 1);

    const rotatingEnv = memoryEnv({ home: dir, XDG_STATE_HOME: join(dir, "rotated") });
    const rotating = new JsonlUsageLedgerRepository(files, rotatingEnv, undefined, { maxBytes: 200 });
    await rotating.append({ ...entry, entry_id: "rot-1", idempotency_key: "rot-1" });
    await rotating.append({ ...entry, entry_id: "rot-2", idempotency_key: "rot-2" });
    assert.equal(existsSync(`${rotating.path()}.1`), true);
    assert.equal((await rotating.list()).length, 2);

    await writeFile(repository.path(), "not-json\n");
    await assert.rejects(() => repository.list(), /not valid JSON/);
    await writeFile(repository.path(), `${JSON.stringify({ schema_version: 2 })}\n`);
    await assert.rejects(() => repository.list(), /schema version 1/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("accounting provider registry wraps complete, turn, and delegated execution without swallowing failures", async () => {
  const recorded = [];
  const accounting = { async record(...args) { recorded.push(args); } };
  const innerProvider = {
    id: "fake",
    model: "model-1",
    async complete() {
      return { text: "ok", provider: "fake", model: "model-1", usage: { inputTokens: 4, outputTokens: 2, requests: 1 } };
    },
    async turn() {
      return { text: "turn", toolCalls: [], stopReason: "end_turn", provider: "fake", model: "model-1", usage: { inputTokens: 5, outputTokens: 1, requests: 1 } };
    },
    async runAgent() {
      return { text: "agent", provider: "fake", model: "model-1", usage: { inputTokens: 6, outputTokens: 1, requests: 1 } };
    },
  };
  const inner = {
    create: () => innerProvider,
    catalog: () => [{ id: "fake" }],
    resolveCapabilities: async () => ({ provider: "fake", model: "model-1", endpointId: "x", mode: "completion", features: {} }),
  };
  const registry = new UsageAccountingProviderRegistry(inner, accounting, () => "/tmp/project");
  const provider = registry.create({ provider: "fake", model: "model-1" });
  await provider.complete({ prompt: "x" });
  await provider.turn({ messages: [] });
  await provider.runAgent({ prompt: "x", toolHost: { name: "h", tools: [], command: { command: "node", args: [] } } });
  assert.equal(recorded.length, 3);
  assert.equal(recorded[0][0], "fake");
  assert.equal(recorded[0][1], "model-1");
  assert.equal(recorded[0][2].inputTokens, 4);
  assert.equal(recorded[0][3], "/tmp/project");
  assert.equal(registry.catalog()[0].id, "fake");
  assert.equal((await registry.resolveCapabilities({ provider: "fake" }, "completion")).provider, "fake");

  const failing = {
    id: "fake",
    model: "model-1",
    async complete() { throw new Error("request failed"); },
  };
  const failingRegistry = new UsageAccountingProviderRegistry({ ...inner, create: () => failing }, accounting, () => "/tmp/project");
  await assert.rejects(() => failingRegistry.create({ provider: "fake" }).complete({ prompt: "x" }), /request failed/);
  assert.equal(recorded.length, 3);

  const accountingFailures = [];
  const brokenAccounting = { async record() { throw new Error("disk full"); } };
  const reportingRegistry = new UsageAccountingProviderRegistry(
    inner,
    brokenAccounting,
    () => "/tmp/project",
    { onAccountingError: (error, context) => accountingFailures.push({ error, context }) },
  );
  const reported = await reportingRegistry.create({ provider: "fake", model: "model-1" }).complete({ prompt: "x" });
  assert.equal(reported.text, "ok");
  assert.equal(accountingFailures.length, 1);
  assert.equal(accountingFailures[0].context.provider, "fake");
  assert.match(accountingFailures[0].error.message, /disk full/);

  const strictRegistry = new UsageAccountingProviderRegistry(inner, brokenAccounting, () => "/tmp/project");
  await assert.rejects(() => strictRegistry.create({ provider: "fake" }).complete({ prompt: "x" }), /disk full/);
});

test("CompositionRoot constructs shared tool executor, isolation runner, config, and usage accounting", () => {
  const root = new CompositionRoot();
  assert.ok(root.toolExecutor instanceof BoundedToolExecutor);
  assert.ok(root.isolationRunner instanceof WorkerTaskRunner);
  assert.ok(root.usageAccounting instanceof UsageAccountingService);
  assert.ok(root.providers instanceof UsageAccountingProviderRegistry);
  assert.ok(root.configService instanceof ConfigService);
  assert.ok(root.configRepository instanceof YamlConfigRepository);
  const host = {
    name: "probe",
    tools: { tools: new Map() },
    authorizer: { authorize: () => ({ allowed: true }) },
    limits: { maxInputBytes: 10, maxOutputBytes: 10, timeoutMs: 10, maxCalls: 1 },
    scope: {},
  };
  assert.ok(root.createBoundedMcpToolset(host) instanceof BoundedMcpToolset);
});

test("Config CLI commands support generic set/show/validate, project scope, agent defaults, and pricing management", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wa-config-cli-"));
  try {
    const project = join(dir, "project");
    await mkdir(project, { recursive: true });
    const env = {
      HOME: dir,
      XDG_CONFIG_HOME: join(dir, "config"),
      XDG_STATE_HOME: join(dir, "state"),
    };
    const initial = await runCli(["config", "show", "--json"], { cwd: project, env });
    assert.equal(initial.code, 0);
    assert.deepEqual(JSON.parse(initial.stdout).config, { version: 1 });

    const setProvider = await runCli(["config", "set", "models.provider", "openai", "--scope", "user", "--json"], { cwd: project, env });
    assert.equal(setProvider.code, 0, setProvider.stderr);
    const setAgent = await runCli(["config", "agent", "--model", "user-model", "--scope", "user", "--json"], { cwd: project, env });
    assert.equal(setAgent.code, 0, setAgent.stderr);
    const setProject = await runCli(["config", "set", "models.model", "project-model", "--scope", "project", "--json"], { cwd: project, env });
    assert.equal(setProject.code, 0, setProject.stderr);

    assert.match(await readFile(join(dir, "config", "wa", "config.yaml"), "utf8"), /provider: openai/);
    assert.match(await readFile(join(project, ".well-architected", "config.yaml"), "utf8"), /model: project-model/);

    const effective = await runCli(["config", "show", "--json"], { cwd: project, env });
    assert.equal(effective.code, 0, effective.stderr);
    assert.deepEqual(JSON.parse(effective.stdout).config.models, { provider: "openai", model: "project-model" });

    const nested = join(project, "packages", "web");
    await mkdir(nested, { recursive: true });
    const nestedShow = await runCli(["config", "show", "--json"], { cwd: nested, env });
    assert.equal(nestedShow.code, 0, nestedShow.stderr);
    assert.deepEqual(JSON.parse(nestedShow.stdout).config.models, { provider: "openai", model: "project-model" });

    const agent = await runCli(["config", "agent", "--json"], { project, cwd: project, env });
    assert.equal(agent.code, 0, agent.stderr);
    assert.equal(JSON.parse(agent.stdout).selection.provider, "openai");
    assert.equal(JSON.parse(agent.stdout).selection.model, "project-model");

    const valid = await runCli(["config", "validate", "--json"], { cwd: project, env });
    assert.equal(valid.code, 0, valid.stderr);
    assert.equal(JSON.parse(valid.stdout).valid, true);

    const unknownSection = await runCli(["config", "set", "wiki.enabled", "true", "--scope", "project"], { cwd: project, env });
    assert.equal(unknownSection.code, 2);
    assert.match(unknownSection.stderr, /unknown config key wiki/);

    const secret = await runCli(["config", "set", "models.credentialEnv", "sk-123456789012345678901234567890", "--scope", "user"], { cwd: project, env });
    assert.equal(secret.code, 2);
    assert.match(secret.stderr, /literal credential|environment variable name/);

    const pricingSet = await runCli([
      "config", "pricing", "set", "gpt-test",
      "--input", "2", "--output", "4", "--cache-read", "1", "--cache-write", "3",
      "--scope", "project", "--json",
    ], { cwd: project, env });
    assert.equal(pricingSet.code, 0, pricingSet.stderr);
    const pricingShow = await runCli(["config", "pricing", "--json"], { cwd: project, env });
    assert.equal(pricingShow.code, 0, pricingShow.stderr);
    assert.deepEqual(JSON.parse(pricingShow.stdout).pricing.openai["gpt-test"], { input: 2, output: 4, cache_read: 1, cache_write: 3 });

    const negativeRate = await runCli([
      "config", "pricing", "set", "bad", "--provider", "openai", "--input=-1", "--output", "2", "--scope", "project",
    ], { cwd: project, env });
    assert.equal(negativeRate.code, 2);
    assert.match(negativeRate.stderr, />= 0/);

    const pricingRemove = await runCli(["config", "pricing", "remove", "gpt-test", "--scope", "project", "--json"], { cwd: project, env });
    assert.equal(pricingRemove.code, 0, pricingRemove.stderr);
    const emptyPricing = await runCli(["config", "pricing", "--json"], { cwd: project, env });
    assert.deepEqual(JSON.parse(emptyPricing.stdout).pricing, {});

    await writeFile(join(project, ".well-architected", "config.yaml"), "version: [\n");
    const invalid = await runCli(["config", "validate", "--json"], { cwd: project, env });
    assert.equal(invalid.code, 1);
    assert.equal(JSON.parse(invalid.stdout).valid, false);
    const invalidShow = await runCli(["config", "show", "--json"], { cwd: project, env });
    assert.equal(invalidShow.code, 2);
    assert.match(invalidShow.stderr, /not valid YAML|invalid-config/i);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI model execution records project-priced usage and failed calls do not append entries", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wa-usage-cli-"));
  let fail = false;
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      if (fail) {
        response.statusCode = 500;
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ error: { message: "upstream failure" } }));
        return;
      }
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({
        choices: [{ message: { content: "# Summary\nRecorded usage." } }],
        usage: { prompt_tokens: 1_000_000, completion_tokens: 500_000 },
      }));
    });
  });
  await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
  const port = server.address().port;
  try {
    const repo = await gitRepo(dir);
    const caller = join(dir, "caller");
    await mkdir(caller, { recursive: true });
    const env = {
      HOME: dir,
      XDG_CONFIG_HOME: join(dir, "config"),
      XDG_STATE_HOME: join(dir, "state"),
      TEST_KEY: "test-secret",
    };
    const runServer = (args, cwd = caller) => runCli(args, { cwd, env });

    assert.equal((await runServer(["config", "pricing", "set", "usage-model", "--provider", "openai-compatible", "--input", "100", "--output", "100", "--scope", "user", "--json"])).code, 0);
    assert.equal((await runServer(["config", "pricing", "set", "usage-model", "--provider", "openai-compatible", "--input", "2", "--output", "4", "--scope", "project", "--json"], repo)).code, 0);

    const handoff = await runServer([
      "handoff", "--repo", repo, "--backend", "openai-compatible", "--model", "usage-model",
      "--api-base", `http://127.0.0.1:${port}/v1`, "--key-env", "TEST_KEY", "--json",
    ]);
    assert.equal(handoff.code, 0, handoff.stderr);
    assert.match(JSON.parse(handoff.stdout).markdown, /Recorded usage/);

    const ledgerPath = join(dir, "state", "wa", "usage", "ledger.jsonl");
    assert.equal(existsSync(ledgerPath), true);
    const before = (await readFile(ledgerPath, "utf8")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
    assert.equal(before.length, 1);
    assert.equal(before[0].provider, "openai-compatible");
    assert.equal(before[0].model, "usage-model");
    assert.equal(before[0].requests, 1);
    assert.equal(before[0].input_tokens, 1_000_000);
    assert.equal(before[0].output_tokens, 500_000);
    assert.equal(before[0].pricing_source, "config");
    assert.equal(before[0].priced_model, "usage-model");
    assert.ok(Math.abs(before[0].cost_usd - 4) < 1e-12);

    fail = true;
    const failed = await runServer([
      "handoff", "--repo", repo, "--backend", "openai-compatible", "--model", "usage-model",
      "--api-base", `http://127.0.0.1:${port}/v1`, "--key-env", "TEST_KEY", "--json",
    ]);
    assert.notEqual(failed.code, 0);
    const after = (await readFile(ledgerPath, "utf8")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
    assert.equal(after.length, 1);
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("model and pricing section validators reject invalid types and empty names", () => {
  const issues = [];
  parseModelSettings({ provider: "unknown" }, "models", issues);
  assert.ok(issues.some((issue) => /unknown provider/.test(issue.message)));
  const pricingIssues = [];
  parsePricingTable({ "": { m: { input: 1, output: 2 } }, openai: { "": { input: 1, output: 2 } } }, "pricing", pricingIssues);
  assert.ok(pricingIssues.some((issue) => /provider names must be non-empty/.test(issue.message)));
  assert.ok(pricingIssues.some((issue) => /model names must be non-empty/.test(issue.message)));
});
