import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { CodexProvider, parseCodexJsonl } from "../dist/infrastructure/providers/AgentProviders.js";
import {
  buildOpenCodeConfig,
  buildOpenCodeIsolatedEnv,
  parseOpenCodeModelRef,
} from "../dist/infrastructure/providers/OpenCodeProvider.js";
import { TOOL_HOST_READY_FILE_ENV } from "../dist/infrastructure/mcp/contracts.js";

const host = {
  name: "wa_probe",
  tools: [
    { name: "echo_probe", description: "Echo", inputSchema: { type: "object" } },
    { name: "deny_probe", description: "Deny", inputSchema: { type: "object" } },
  ],
  command: { command: "node", args: ["host.mjs"], env: { PROBE_TOKEN: "secret" } },
};

test("OpenCode config restricts built-ins and exposes only the bound tool host", () => {
  const config = buildOpenCodeConfig(host, { readinessFile: "/tmp/ready" });
  assert.deepEqual(config.mcp.servers.wa_probe.command, ["node", "host.mjs"]);
  assert.equal(config.mcp.servers.wa_probe.codemode, false);
  assert.equal(config.mcp.servers.wa_probe.protocol, "legacy");
  assert.deepEqual(config.mcp.servers.wa_probe.environment, {
    PROBE_TOKEN: "secret",
    [TOOL_HOST_READY_FILE_ENV]: "/tmp/ready",
  });
  assert.deepEqual(config.permissions, [
    { action: "*", resource: "*", effect: "deny" },
    { action: "wa_probe_echo_probe", resource: "*", effect: "allow" },
    { action: "wa_probe_deny_probe", resource: "*", effect: "allow" },
  ]);

  const env = buildOpenCodeIsolatedEnv("/tmp/iso", "/tmp/work", config);
  assert.equal(env.PWD, "/tmp/work");
  assert.equal(env.OPENCODE_TEST_HOME, "/tmp/iso/home");
  assert.equal(env.OPENCODE_CONFIG_DIR, "/tmp/iso/config");
  assert.equal(env.OPENCODE_CONFIG_PROJECT_DISABLE, "1");
  assert.equal(env.OPENCODE_DISABLE_PROJECT_CONFIG, "1");
  assert.deepEqual(JSON.parse(env.OPENCODE_CONFIG_CONTENT), config);
});

test("OpenCode model references parse provider/model and variants", () => {
  assert.equal(parseOpenCodeModelRef("opencode-default"), undefined);
  assert.deepEqual(
    parseOpenCodeModelRef("fireworks-ai/accounts/fireworks/models/deepseek-v4p1-flash"),
    { providerID: "fireworks-ai", id: "accounts/fireworks/models/deepseek-v4p1-flash" },
  );
  assert.deepEqual(parseOpenCodeModelRef("opencode-go/deepseek-v4.1-flash#high"), {
    providerID: "opencode-go",
    id: "deepseek-v4.1-flash",
    variant: "high",
  });
  assert.throws(() => parseOpenCodeModelRef("missing-provider"), /provider\/model/);
});

test("Codex delegated execution isolates CODEX_HOME, copies only auth as 0600, and forces tool approval mode", async () => {
  const home = await mkdtemp(join(tmpdir(), "wa-codex-home-"));
  const workspace = await mkdtemp(join(tmpdir(), "wa-codex-work-"));
  const userCodexHome = join(home, ".codex");
  await mkdir(userCodexHome, { recursive: true });
  const userAuth = join(userCodexHome, "auth.json");
  await writeFile(userAuth, '{"auth_mode":"test"}');
  await writeFile(join(userCodexHome, "config.toml"), '[mcp_servers.user_only]\ncommand = "false"\n');
  try {
    let captured;
    let isolatedHome;
    const runner = {
      run: async (request) => {
        captured = request;
        isolatedHome = request.envOverrides.CODEX_HOME;
        assert.notEqual(isolatedHome, userCodexHome);
        assert.equal(existsSync(join(isolatedHome, "config.toml")), false);
        assert.equal(await readFile(join(isolatedHome, "auth.json"), "utf8"), '{"auth_mode":"test"}');
        assert.equal((await stat(join(isolatedHome, "auth.json"))).mode & 0o777, 0o600);
        assert.equal(request.cwd, workspace);
        assert.equal(request.isolateProcessGroup, true);
        return {
          exitCode: 0,
          stderr: "",
          timedOut: false,
          stdout: [
            JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "done" } }),
            JSON.stringify({ type: "turn.completed", usage: { input_tokens: 12, output_tokens: 3, cached_input_tokens: 2 } }),
          ].join("\n"),
        };
      },
    };
    const provider = new CodexProvider(runner, "gpt-test", { get: () => undefined, cwd: () => workspace, home: () => home });
    const result = await provider.runAgent({ prompt: "go", toolHost: host, cwd: workspace });
    assert.equal(result.text, "done");
    assert.equal(result.usage.inputTokens, 10);
    assert.equal(result.usage.outputTokens, 3);
    assert.equal(result.usage.cacheReadTokens, 2);
    assert.equal(captured.command, "codex");
    for (const flag of ["exec", "--ignore-user-config", "--strict-config", "--sandbox", "read-only", "--ephemeral", "--skip-git-repo-check", "--json"]) {
      assert.ok(captured.args.includes(flag), `missing codex arg ${flag}`);
    }
    assert.equal(captured.args[captured.args.indexOf("--model") + 1], "gpt-test");
    assert.ok(captured.args.includes('mcp_servers.wa_probe.default_tools_approval_mode="approve"'));
    assert.ok(captured.args.includes('mcp_servers.wa_probe.enabled_tools=["echo_probe","deny_probe"]'));
    assert.ok(captured.args.includes('mcp_servers.wa_probe.env.PROBE_TOKEN="secret"'));
    assert.equal(await readFile(userAuth, "utf8"), '{"auth_mode":"test"}');
    assert.equal(existsSync(isolatedHome), false, "temporary CODEX_HOME was not cleaned up");
  } finally {
    await rm(home, { recursive: true, force: true });
    await rm(workspace, { recursive: true, force: true });
  }
});

test("Codex JSONL parsing reports structured failures and usage", () => {
  assert.throws(
    () => parseCodexJsonl(JSON.stringify({ type: "turn.failed", error: { message: "approval policy is never" } })),
    /approval policy is never/,
  );
  assert.throws(
    () => parseCodexJsonl(JSON.stringify({ type: "error", message: "network down" })),
    /network down/,
  );
  const parsed = parseCodexJsonl(JSON.stringify({
    type: "turn.completed",
    usage: { input_tokens: 4, output_tokens: 1 },
  }));
  assert.equal(parsed.usage.inputTokens, 4);
  assert.equal(parsed.usage.outputTokens, 1);
  assert.equal(parsed.usage.requests, 1);
});
