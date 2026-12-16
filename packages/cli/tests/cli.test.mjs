import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";

import { parseOptions } from "../dist/core/options.js";
import { evaluateDeterministic } from "../dist/domain/guardrails/index.js";
import { buildSkillBrief } from "../dist/domain/skills/brief.js";
import { BundledSkillRepository, SkillRouter } from "../dist/domain/skills/index.js";
import { NodeFileStore } from "../dist/infrastructure/files/NodeFileStore.js";
import { ModelProviderFactory } from "../dist/infrastructure/providers/ModelProviderFactory.js";
import { NodeProcessRunner } from "../dist/infrastructure/process/NodeProcessRunner.js";
import { AssetLocator } from "../dist/runtime/assets.js";

const cli = resolve(import.meta.dirname, "..", "dist", "cli.js");
const roots = [];

async function fixture(prefix = "wa-test-") {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  roots.push(directory);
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
    if (options.stdin !== undefined) child.stdin.end(options.stdin);
    else child.stdin.end();
    child.on("exit", (code) => resolvePromise({ code, stdout, stderr }));
  });
}

test("option parser accepts short flags and rejects unknown flags", () => {
  const spec = {
    flags: [
      { name: "output", short: "o", type: "string", description: "" },
      { name: "force", type: "boolean", description: "" },
    ],
  };
  const parsed = parseOptions(["-o", "HANDOFF.md", "--force"], spec);
  assert.equal(parsed.string("output"), "HANDOFF.md");
  assert.equal(parsed.boolean("force"), true);
  assert.throws(() => parseOptions(["--nope"], spec), /Unknown option/);
});

test("skill router selects api-design for an OpenAPI task", async () => {
  const files = new NodeFileStore();
  const repository = new BundledSkillRepository(files, new AssetLocator());
  const catalog = await repository.load();
  const result = new SkillRouter().route("Design an OpenAPI REST contract", catalog, 5);
  assert.equal(result.status, "matched");
  assert.equal(result.recommended?.skill.name, "api-design");
});

test("deterministic guard denies credentials and prohibited operations", () => {
  const policy = { deniedTools: ["WebFetch*"] };
  const credential = evaluateDeterministic(
    { tool: "Write", input: { content: "sk-proj-abcdefghijklmnopqrstuvwxyz123456" } },
    policy,
  );
  assert.equal(credential?.verdict, "deny");
  assert.equal(credential?.category, "credential");
  const prohibited = evaluateDeterministic(
    { tool: "Bash", input: { command: "rm -rf /" } },
    policy,
  );
  assert.equal(prohibited?.category, "prohibited-operation");
  const denied = evaluateDeterministic({ tool: "WebFetch", input: {} }, policy);
  assert.equal(denied?.category, "policy");
});

test("model provider builds OpenAI, Anthropic, and Azure requests without exposing keys", async () => {
  const seen = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      seen.push({
        url: request.url,
        headers: request.headers,
        body: JSON.parse(body),
      });
      response.setHeader("content-type", "application/json");
      response.end(
        request.url.includes("/messages")
          ? JSON.stringify({ content: [{ type: "text", text: "ok" }] })
          : JSON.stringify({ choices: [{ message: { content: "ok" } }] }),
      );
    });
  });
  await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
  const port = server.address().port;
  const values = { TEST_ANTHROPIC: "secret-anthropic", TEST_AZURE: "secret-azure" };
  const env = {
    get: (name) => values[name],
    cwd: () => process.cwd(),
    home: () => process.cwd(),
  };
  const factory = new ModelProviderFactory(env, new NodeProcessRunner());
  try {
    await factory
      .create({ provider: "openai-compatible", model: "local", apiBase: `http://127.0.0.1:${port}/v1` })
      .complete({ prompt: "hello", system: "sys", maxTokens: 7, temperature: 0 });
    await factory
      .create({ provider: "anthropic", model: "claude-test", apiBase: `http://127.0.0.1:${port}/v1`, keyEnv: "TEST_ANTHROPIC" })
      .complete({ prompt: "hello", system: "sys" });
    await factory
      .create({ provider: "azure", model: "deployment-1", apiBase: `http://127.0.0.1:${port}`, keyEnv: "TEST_AZURE" })
      .complete({ prompt: "hello" });
  } finally {
    server.close();
  }
  assert.equal(seen[0].url, "/v1/chat/completions");
  assert.equal(seen[0].body.model, "local");
  assert.equal(seen[0].body.max_tokens, 7);
  assert.equal(seen[0].headers.authorization, undefined);
  assert.equal(seen[1].url, "/v1/messages");
  assert.equal(seen[1].headers["x-api-key"], "secret-anthropic");
  assert.match(seen[2].url, /^\/openai\/deployments\/deployment-1\/chat\/completions\?api-version=/);
  assert.equal(seen[2].headers["api-key"], "secret-azure");
  assert.ok(!JSON.stringify(seen.map((entry) => entry.body)).includes("secret-anthropic"));
});

test("CLI version, routing JSON, and invalid-command exit code", async () => {
  const version = await runCli(["--version"]);
  assert.equal(version.code, 0);
  assert.equal(version.stdout.trim(), "1.0.2");

  const route = await runCli(["skills", "route", "Design an OpenAPI REST contract", "--json"]);
  assert.equal(route.code, 0);
  const payload = JSON.parse(route.stdout);
  assert.equal(payload.status, "matched");
  assert.equal(payload.recommended.name, "api-design");

  const unknown = await runCli(["not-a-command"]);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /Unknown command/);
});

test("exit command returns zero and appears in help", async () => {
  const exit = await runCli(["exit"]);
  assert.equal(exit.code, 0);
  assert.equal(exit.stderr, "");

  const help = await runCli(["--help"]);
  assert.match(help.stdout, /^\s+exit\s+/m);
});

test("skills brief stays within budget and keeps the decision sections", async () => {
  const brief = await runCli(["skills", "brief", "resilience-patterns", "--budget", "900"]);
  assert.equal(brief.code, 0);
  assert.match(brief.stdout, /^<!-- wa skills brief: resilience-patterns/);
  assert.match(brief.stdout, /^## When to use$/m);
  assert.match(brief.stdout, /^## Checklist$/m);
  assert.ok(!/^## Examples$/m.test(brief.stdout));

  const json = await runCli(["skills", "brief", "resilience-patterns", "--json"]);
  assert.equal(json.code, 0);
  const payload = JSON.parse(json.stdout);
  assert.equal(payload.skill, "resilience-patterns");
  assert.equal(payload.schema_version, 1);
  assert.ok(payload.tokens < payload.full_tokens);
  assert.ok(payload.sections.some((section) => section.heading === "Decision guide"));
  assert.ok(payload.omitted_sections.includes("Examples"));
  assert.match(payload.markdown, /^<!-- wa skills brief/);
  assert.match(payload.markdown, /\n# Resilience Patterns/);

  const missing = await runCli(["skills", "brief", "not-a-skill"]);
  assert.equal(missing.code, 2);
});

test("skill brief ignores headings inside fenced examples", () => {
  const markdown = [
    "---",
    "name: sample",
    "---",
    "# Sample",
    "## When to use",
    "- A task.",
    "## Examples",
    "```markdown",
    "## Status",
    "## Context",
    "```",
    "## Checklist",
    "- [ ] Done.",
  ].join("\n");
  const brief = buildSkillBrief({
    name: "sample",
    description: "A sample.",
    markdown,
    source: "/tmp/SKILL.md",
    budget: 5000,
  });
  assert.deepEqual(brief.sections.map((section) => section.heading), ["When to use", "Checklist"]);
  assert.equal(brief.mode, "template");
  assert.equal(brief.sectionCount, 3);
  assert.ok(!brief.sections.some((section) => section.heading === "Status"));
});

test("check plan routes a task to runnable commands", async () => {  const plan = await runCli(["check", "plan", "retry storms between services"]);
  assert.equal(plan.code, 0);
  assert.match(plan.stdout, /resilience-patterns/);
  assert.match(plan.stdout, /wa check run resilience-patterns retry-budget/);

  const json = await runCli(["check", "plan", "retry storms between services", "--json"]);
  const payload = JSON.parse(json.stdout);
  assert.equal(payload.schema_version, 1);
  assert.ok(payload.commands.some((command) => command.startsWith("wa check run resilience-patterns")));
});

test("handoff reports a Git checkout and refuses to overwrite output", async () => {
  const directory = await fixture();
  const repo = join(directory, "repo");
  await mkdir(repo);
  execFileSync("git", ["init", "-q"], { cwd: repo });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repo });
  execFileSync("git", ["config", "user.name", "Tester"], { cwd: repo });
  await writeFile(join(repo, "README.md"), "# Test\n");
  execFileSync("git", ["add", "README.md"], { cwd: repo });
  execFileSync("git", ["commit", "-qm", "Initial commit"], { cwd: repo });
  await writeFile(join(repo, "README.md"), "# Test\nchanged\n");

  const result = await runCli(["handoff", "--note", "Check rollback", "--json"], { cwd: repo });
  assert.equal(result.code, 0);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.backend, "offline");
  assert.match(payload.markdown, /Check rollback/);
  assert.match(payload.markdown, /changed/);

  await writeFile(join(repo, "HANDOFF.md"), "keep\n");
  const refused = await runCli(["handoff", "-o", "HANDOFF.md"], { cwd: repo });
  assert.equal(refused.code, 2);
  assert.equal(await readFile(join(repo, "HANDOFF.md"), "utf8"), "keep\n");
});

test("memory is opt-in, stores records, and releases its lock", async () => {
  const directory = await fixture();
  const repo = join(directory, "repo");
  const state = join(directory, "state");
  await mkdir(repo);
  execFileSync("git", ["init", "-q"], { cwd: repo });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repo });
  execFileSync("git", ["config", "user.name", "Tester"], { cwd: repo });
  await writeFile(join(repo, "a.txt"), "a\n");
  execFileSync("git", ["add", "a.txt"], { cwd: repo });
  execFileSync("git", ["commit", "-qm", "init"], { cwd: repo });
  const env = { XDG_STATE_HOME: state };

  const beforeInit = await runCli(["memory", "search", "auth", "--json"], { cwd: repo, env });
  assert.equal(beforeInit.code, 2);
  assert.match(beforeInit.stderr, /not initialized/);

  const init = await runCli(["memory", "init", "--json"], { cwd: repo, env });
  assert.equal(init.code, 0);

  const added = await runCli(
    ["memory", "add", "Auth rollout", "--kind", "decision", "--body", "Keep the old auth path.", "--json"],
    { cwd: repo, env },
  );
  assert.equal(added.code, 0);
  const id = JSON.parse(added.stdout).record.id;

  const search = await runCli(["memory", "search", "auth", "--json"], { cwd: repo, env });
  assert.equal(search.code, 0);
  assert.equal(JSON.parse(search.stdout).count, 1);

  const forgotten = await runCli(["memory", "forget", id, "--json"], { cwd: repo, env });
  assert.equal(forgotten.code, 0);
  const missing = await runCli(["memory", "get", id, "--json"], { cwd: repo, env });
  assert.equal(missing.code, 2);
});

test("project memory is isolated per Git checkout", async () => {
  const directory = await fixture();
  const state = join(directory, "state");
  const repos = [];
  for (const name of ["one", "two"]) {
    const repo = join(directory, name);
    await mkdir(repo);
    execFileSync("git", ["init", "-q"], { cwd: repo });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repo });
    execFileSync("git", ["config", "user.name", "Tester"], { cwd: repo });
    await writeFile(join(repo, "a.txt"), `${name}\n`);
    execFileSync("git", ["add", "a.txt"], { cwd: repo });
    execFileSync("git", ["commit", "-qm", "init"], { cwd: repo });
    repos.push(repo);
  }
  const env = { XDG_STATE_HOME: state };
  for (const [index, repo] of repos.entries()) {
    const init = await runCli(["memory", "init"], { cwd: repo, env });
    assert.equal(init.code, 0);
    const add = await runCli(
      ["memory", "add", `Project ${index}`, "--body", "Shared term deployment.", "--kind", "note"],
      { cwd: repo, env },
    );
    assert.equal(add.code, 0);
  }
  for (const [index, repo] of repos.entries()) {
    const search = await runCli(["memory", "search", "deployment", "--json"], { cwd: repo, env });
    const payload = JSON.parse(search.stdout);
    assert.equal(payload.count, 1);
    assert.equal(payload.hits[0].title, `Project ${index}`);
  }
});

test("MCP server lists tools and answers a memory search", async () => {
  const directory = await fixture();
  const repo = join(directory, "repo");
  const state = join(directory, "state");
  await mkdir(repo);
  execFileSync("git", ["init", "-q"], { cwd: repo });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repo });
  execFileSync("git", ["config", "user.name", "Tester"], { cwd: repo });
  await writeFile(join(repo, "a.txt"), "a\n");
  execFileSync("git", ["add", "a.txt"], { cwd: repo });
  execFileSync("git", ["commit", "-qm", "init"], { cwd: repo });
  const env = { ...process.env, XDG_STATE_HOME: state };
  await runCli(["memory", "init"], { cwd: repo, env });
  await runCli(
    ["memory", "add", "Auth rollout", "--body", "Keep the old auth path.", "--kind", "decision"],
    { cwd: repo, env },
  );

  const child = spawn(process.execPath, [cli, "mcp", "--repo", repo], {
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let buffer = "";
  const responses = [];
  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString();
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (line.trim() !== "") responses.push(JSON.parse(line));
    }
  });
  const send = (value) => child.stdin.write(`${JSON.stringify(value)}\n`);
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "memory_search", arguments: { query: "auth" } } });
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 2_500));
  child.stdin.end();
  const exitCode = await new Promise((resolvePromise) => child.on("exit", resolvePromise));
  assert.equal(exitCode, 0);
  const byId = new Map(responses.map((response) => [response.id, response]));
  assert.equal(byId.get(2).result.tools.length, 2);
  assert.equal(byId.get(3).result.structuredContent.count, 1);
});

test("gate init and scope mode run a deterministic check with findings", async () => {
  const directory = await fixture();
  const repo = join(directory, "repo");
  await mkdir(repo);
  execFileSync("git", ["init", "-q"], { cwd: repo });
  const init = await runCli(["gate", "init", "--mode", "scope"], { cwd: repo });
  assert.equal(init.code, 0);
  assert.match(init.stdout, /gate\.yaml/);
  await writeFile(
    join(repo, "app.py"),
    "def bad(cursor, user_id):\n    cursor.execute(f\"SELECT * FROM users WHERE id = {user_id}\")\n",
  );
  const check = await runCli(["gate", "check", "--mode", "scope", "--path", "app.py", "--json"], { cwd: repo });
  assert.equal(check.code, 1);
  const payload = JSON.parse(check.stdout);
  assert.equal(payload.tool, "gate");
  assert.equal(payload.ok, false);
  assert.deepEqual(payload.files, ["app.py"]);
  assert.equal(payload.checks.length, 1);
  assert.equal(payload.checks[0].status, "fail");
  assert.ok(payload.checks[0].findings.some((finding) => finding.rule === "sql-injection"));
  assert.ok(payload.checks[0].findings.some((finding) => finding.locator === "app.py:2"));
});

test("gate commit and branch modes scope to Git changes", async () => {
  const directory = await fixture();
  const repo = join(directory, "repo");
  await mkdir(repo);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repo });
  execFileSync("git", ["config", "user.name", "Tester"], { cwd: repo });
  await runCli(["gate", "init", "--mode", "scope"], { cwd: repo });
  await writeFile(join(repo, "app.py"), "def ok():\n    return 1\n");
  execFileSync("git", ["add", "app.py", ".well-architected/gate.yaml"], { cwd: repo });
  execFileSync("git", ["commit", "-qm", "init"], { cwd: repo });

  const clean = await runCli(["gate", "check", "--mode", "commit", "--json"], { cwd: repo });
  assert.equal(clean.code, 0);
  assert.deepEqual(JSON.parse(clean.stdout).files, []);

  execFileSync("git", ["checkout", "-qb", "feature"], { cwd: repo });
  await writeFile(
    join(repo, "app.py"),
    "def bad(cursor, user_id):\n    cursor.execute(f\"SELECT * FROM users WHERE id = {user_id}\")\n",
  );
  execFileSync("git", ["add", "app.py"], { cwd: repo });
  execFileSync("git", ["commit", "-qm", "bad"], { cwd: repo });

  const branch = await runCli(["gate", "check", "--mode", "branch", "--base", "main", "--json"], { cwd: repo });
  assert.equal(branch.code, 1);
  const payload = JSON.parse(branch.stdout);
  assert.equal(payload.mode, "branch");
  assert.ok(payload.files.includes("app.py"));
  assert.equal(payload.checks[0].status, "fail");
});

test("gate reports invalid config as exit 2 and runs configured smoke entries", async () => {
  const directory = await fixture();
  const repo = join(directory, "repo");
  await mkdir(repo);
  execFileSync("git", ["init", "-q"], { cwd: repo });
  const missing = await runCli(["gate", "check"], { cwd: repo });
  assert.equal(missing.code, 2);

  await mkdir(join(repo, ".well-architected"), { recursive: true });
  await writeFile(join(repo, ".well-architected", "gate.yaml"), "version: 1\nchecks:\n  - skill: x\n");
  const invalid = await runCli(["gate", "check"], { cwd: repo });
  assert.equal(invalid.code, 2);
  assert.match(invalid.stderr, /invalid-gate-config|must be a non-empty string/);

  await writeFile(
    join(repo, ".well-architected", "gate.yaml"),
    "version: 1\nmode: scope\nchecks:\n  - skill: injection-defense\n    check: injection-scan\n    paths: [\"**/*.py\"]\n    files: true\nsmoke:\n  - id: node-smoke\n    command: [\"node\", \"-e\", \"console.log('smoke-ok')\"]\n    expect_stdout: [\"smoke-ok\"]\n",
  );
  await writeFile(join(repo, "clean.py"), "value = 1\n");
  const ok = await runCli(["gate", "check", "--mode", "scope", "--path", "clean.py", "--json"], { cwd: repo });
  assert.equal(ok.code, 0);
  const payload = JSON.parse(ok.stdout);
  assert.equal(payload.smoke.length, 1);
  assert.equal(payload.smoke[0].status, "pass");
});

test("leaks init and scan find project-scoped internal material", async () => {
  const directory = await fixture();
  const repo = join(directory, "repo");
  await mkdir(repo);
  execFileSync("git", ["init", "-q"], { cwd: repo });
  const init = await runCli(["leaks", "init"], { cwd: repo });
  assert.equal(init.code, 0);
  assert.match(init.stdout, /internal-leaks\.yaml/);

  await writeFile(
    join(repo, "response.json"),
    JSON.stringify({ order: { id: "o1", internal_cost: 4, callback: "payments.internal" } }),
  );
  const leaky = await runCli(["leaks", "scan", "response.json", "--json"], { cwd: repo });
  assert.equal(leaky.code, 1);
  const payload = JSON.parse(leaky.stdout);
  assert.equal(payload.tool, "internal-leak-scan");
  assert.equal(payload.ok, false);
  assert.ok(payload.findings.some((finding) => finding.rule === "internal-key"));
  assert.ok(payload.findings.some((finding) => finding.locator === "response.json:$.order.internal_cost"));

  await writeFile(join(repo, "clean.json"), JSON.stringify({ order: { id: "o1", status: "paid" } }));
  const clean = await runCli(["leaks", "scan", "clean.json"], { cwd: repo });
  assert.equal(clean.code, 0);
  assert.match(clean.stdout, /PASS: 0 internal leak findings/);
});

test("leaks scan requires a manifest and reports the missing path", async () => {
  const directory = await fixture();
  const repo = join(directory, "repo");
  await mkdir(repo);
  execFileSync("git", ["init", "-q"], { cwd: repo });
  const missing = await runCli(["leaks", "scan", "response.json"], { cwd: repo });
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /leaks-manifest-missing|No internal-leak manifest/);
});
