import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";

import { parse as parseYaml } from "yaml";
import { parseGateConfig } from "../dist/domain/gate/index.js";

const cli = resolve(import.meta.dirname, "..", "dist", "cli.js");
const roots = [];

async function fixture(prefix = "wa-create-test-") {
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
    if (!options.keepStdinOpen) {
      if (options.stdin !== undefined) child.stdin.end(options.stdin);
      else child.stdin.end();
    }
    child.on("exit", (code) => {
      if (options.keepStdinOpen) child.stdin.end();
      resolvePromise({ code, stdout, stderr });
    });
  });
}

function runPython(script, args, options = {}) {
  return new Promise((resolvePromise) => {
    const child = spawn(options.python ?? "python3", [script, ...args], {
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

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function report(result) {
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function actions(payload) {
  return Object.fromEntries(payload.files.map((file) => [file.path, file.action]));
}

test("noninteractive create writes templates, hooks, settings, gate and leak config", async () => {
  const directory = await fixture();
  const result = await runCli([
    "create", "my-app", "--yes", "--json",
    "--description", "Billing API",
    "--team-size", "4",
    "--language", "typescript",
    "--framework", "next",
    "--architecture", "modular-monolith",
    "--compliance", "regulated",
    "--hooks", "secret,risky,format,leak,gate",
  ], { cwd: directory });
  const payload = report(result);
  assert.equal(payload.schema_version, 1);
  assert.equal(payload.tool, "create");
  assert.equal(payload.ok, true);
  assert.equal(payload.name, "my-app");
  assert.equal(payload.dir, "my-app");
  assert.equal(payload.answers.description, "Billing API");
  assert.equal(payload.answers.team_size, 4);
  assert.equal(payload.answers.language, "typescript");
  assert.equal(payload.answers.framework, "next");
  assert.equal(payload.answers.framework_source, "flag");
  assert.equal(payload.answers.detected, false);
  assert.equal(payload.answers.architecture, "modular-monolith");
  assert.equal(payload.answers.architecture_reason, "Selected by the user.");
  assert.equal(payload.answers.compliance, "regulated");
  assert.deepEqual(payload.answers.hooks, ["secret", "risky", "format", "leak", "gate"]);
  assert.deepEqual(payload.answers.detection_evidence, []);
  assert.ok(payload.next_steps.includes("git config core.hooksPath .githooks"));

  const target = join(directory, "my-app");
  const map = actions(payload);
  for (const expected of [
    "README.md", "AGENTS.md", "docs/cookbook.md", "docs/adr/0001-architecture-choice.md",
    ".gitignore", ".well-architected/project.yaml", ".well-architected/policies.yaml",
    ".well-architected/gate.yaml", ".well-architected/internal-leaks.yaml",
    ".claude/settings.json", ".githooks/pre-commit", "app/page.tsx",
    "src/modules/README.md", "bootstrap/README.md",
  ]) {
    assert.equal(map[expected], "created", expected);
  }
  assert.ok(payload.files.every((file) => !file.path.startsWith("/") && !file.path.includes("\\")));
  const readme = await readFile(join(target, "README.md"), "utf8");
  assert.match(readme, /Billing API/);
  assert.match(readme, /Modular monolith/);
  assert.match(readme, /Next\.js/);

  const settings = JSON.parse(await readFile(join(target, ".claude", "settings.json"), "utf8"));
  const commands = settings.hooks.PreToolUse.flatMap((group) => group.hooks.map((hook) => hook.command));
  assert.ok(commands.some((command) => command.includes("$CLAUDE_PROJECT_DIR/.claude/hooks/secret_scan.py")));
  assert.ok(commands.some((command) => command.includes("$CLAUDE_PROJECT_DIR/.claude/hooks/internal_leak_guard.py")));
  assert.ok(settings.hooks.PreToolUse.some((group) => group.matcher === "Bash" && group.hooks[0].timeout === 15));
  assert.equal(settings.hooks.PostToolUse[0].hooks[0].timeout, 60);
  assert.equal(map[".claude/hooks/internal_leak_scan.py"], "created");

  const gateText = await readFile(join(target, ".well-architected", "gate.yaml"), "utf8");
  const gate = parseGateConfig(parseYaml(gateText));
  assert.equal(gate.checks[0].skill, "injection-defense");
  assert.ok(gate.checks[0].paths.includes("**/*.ts"));
  const leakCheck = gate.checks.find((check) => check.check === "internal-leak-scan");
  assert.ok(leakCheck);
  assert.deepEqual(leakCheck.paths, ["dist/**", "build/**"]);
  assert.deepEqual(leakCheck.args, ["scan", "--manifest", ".well-architected/internal-leaks.yaml"]);
  assert.equal(leakCheck.files, true);
  assert.deepEqual(leakCheck.modes, ["branch", "scope"]);

  const precommit = join(target, ".githooks", "pre-commit");
  assert.equal((await stat(precommit)).mode & 0o777, 0o755);
  assert.match(await readFile(precommit, "utf8"), /wa gate check --mode commit/);

  const scan = await runCli([
    "leaks", "scan", ".", "--manifest", ".well-architected/internal-leaks.yaml", "--json",
  ], { cwd: target });
  assert.equal(scan.code, 0, scan.stderr);
  assert.equal(JSON.parse(scan.stdout).ok, true);

  const hook = await runPython(join(target, ".claude", "hooks", "internal_leak_guard.py"), [], {
    cwd: target,
    stdin: JSON.stringify({ tool_name: "Write", tool_input: { file_path: "app.py", content: "payload = {\"_debug\": True}" } }),
  });
  assert.equal(hook.code, 2);
  assert.match(hook.stderr, /internal-key/);
});

test("detection identifies Next TS, Vite JS, FastAPI, ASP.NET, extension fallback and ignores build dirs", async () => {
  const directory = await fixture();
  const cases = [
    {
      name: "next-ts",
      files: {
        "package.json": JSON.stringify({ name: "shop-web", dependencies: { next: "15.0.0" }, devDependencies: { typescript: "5.0.0" } }),
        "tsconfig.json": "{}",
        "src/page.tsx": "export default function Page() { return null; }\n",
      },
      nameExpected: "shop-web",
      language: "typescript",
      framework: "next",
      evidence: ["package.json", "next", "tsconfig.json"],
    },
    {
      name: "vite-js",
      files: {
        "package.json": JSON.stringify({ name: "spa", devDependencies: { vite: "6.0.0" } }),
        "src/main.js": "console.log('x');\n",
      },
      nameExpected: "spa",
      language: "javascript",
      framework: "vite",
      evidence: ["package.json", "vite", "src/main.js"],
    },
    {
      name: "fastapi-py",
      files: {
        "pyproject.toml": "[project]\nname = \"orders-api\"\ndependencies = [\"fastapi>=0.100\"]\n",
        "app/main.py": "from fastapi import FastAPI\napp = FastAPI()\n",
      },
      nameExpected: "orders-api",
      language: "python",
      framework: "fastapi",
      evidence: ["pyproject.toml", "fastapi", "Python source"],
    },
    {
      name: "aspnet-cs",
      files: {
        "Billing.csproj": "<Project Sdk=\"Microsoft.NET.Sdk.Web\"><PropertyGroup><AssemblyName>BillingApi</AssemblyName></PropertyGroup></Project>\n",
      },
      nameExpected: "BillingApi",
      language: "dotnet",
      framework: "aspnet-core",
      evidence: ["Billing.csproj", "Microsoft.NET.Sdk.Web"],
    },
    {
      name: "ext-go",
      files: { "cmd/main.go": "package main\nfunc main() {}\n" },
      nameExpected: "ext-go",
      language: "go",
      framework: "standard",
      evidence: ["Go source"],
    },
  ];
  for (const entry of cases) {
    const project = join(directory, entry.name);
    for (const [path, content] of Object.entries(entry.files)) {
      await mkdir(join(project, dirname(path)), { recursive: true });
      await writeFile(join(project, path), content);
    }
    const result = await runCli(["create", "--dir", project, "--yes", "--json", "--hooks", "none"], { cwd: directory });
    const payload = report(result);
    assert.equal(payload.answers.detected, true, entry.name);
    assert.equal(payload.answers.framework_source, "detected", entry.name);
    assert.equal(payload.answers.language, entry.language, entry.name);
    assert.equal(payload.answers.framework, entry.framework, entry.name);
    assert.equal(payload.name, entry.nameExpected, entry.name);
    for (const needle of entry.evidence) {
      assert.ok(payload.answers.detection_evidence.some((item) => item.includes(needle)), `${entry.name}: ${needle}`);
    }
    assert.equal(payload.files.some((file) => file.path.endsWith("main.go") || file.path.endsWith("page.tsx") || file.path.endsWith("src/index.ts")), false);
  }

  const ignored = join(directory, "ignored");
  await mkdir(join(ignored, "dist"), { recursive: true });
  await mkdir(join(ignored, "node_modules", "x"), { recursive: true });
  await writeFile(join(ignored, "dist", "bundle.ts"), "export const x = 1;\n");
  await writeFile(join(ignored, "node_modules", "x", "index.ts"), "export const y = 1;\n");
  const fallback = report(await runCli(["create", "--dir", ignored, "--yes", "--json", "--hooks", "none"], { cwd: directory }));
  assert.equal(fallback.answers.detected, false);
  assert.equal(fallback.answers.framework_source, "default");
  assert.equal(fallback.answers.language, "typescript");
  assert.equal(fallback.answers.framework, "plain");
  assert.equal(fallback.answers.detection_evidence.length, 0);
});

test("existing detected project preserves source and files; collisions skip unless --force", async () => {
  const directory = await fixture();
  const target = join(directory, "app");
  await mkdir(join(target, "src"), { recursive: true });
  await writeFile(join(target, "package.json"), JSON.stringify({ name: "shop-web", dependencies: { next: "15.0.0", react: "19.0.0" } }));
  await writeFile(join(target, "tsconfig.json"), "{\"compilerOptions\":{\"strict\":true}}\n");
  await writeFile(join(target, "src", "page.tsx"), "export default function Page() { return <main>shop</main>; }\n");
  await writeFile(join(target, "README.md"), "# Custom readme\n");
  await writeFile(join(target, "AGENTS.md"), "# Existing agents\nkeep me\n");

  const first = report(await runCli(["create", "--dir", target, "--yes", "--json", "--hooks", "none"], { cwd: directory }));
  assert.equal(first.name, "shop-web");
  assert.equal(first.answers.framework, "next");
  assert.equal(first.answers.framework_source, "detected");
  assert.equal(first.answers.detected, true);
  assert.equal(first.answers.agents_md, "append");
  const map = actions(first);
  assert.equal(map["README.md"], "skipped");
  assert.equal(map["AGENTS.md"], "appended");
  assert.equal(map["src/page.tsx"], undefined);
  assert.equal(map["app/page.tsx"], undefined);
  assert.equal(map["src/modules/README.md"], undefined);
  assert.equal(await readFile(join(target, "README.md"), "utf8"), "# Custom readme\n");
  assert.equal(await readFile(join(target, "src", "page.tsx"), "utf8"), "export default function Page() { return <main>shop</main>; }\n");
  const agents = await readFile(join(target, "AGENTS.md"), "utf8");
  assert.match(agents, /keep me/);
  assert.match(agents, /<!-- wa:create:agents:start -->/);

  const second = report(await runCli(["create", "--dir", target, "--yes", "--json", "--hooks", "none"], { cwd: directory }));
  assert.equal(actions(second)["AGENTS.md"], "skipped");
  assert.equal(await readFile(join(target, "AGENTS.md"), "utf8"), agents);

  const forced = report(await runCli(["create", "--dir", target, "--yes", "--json", "--force", "--hooks", "none"], { cwd: directory }));
  assert.equal(actions(forced)["README.md"], "updated");
  assert.match(await readFile(join(target, "README.md"), "utf8"), /shop-web/);
  assert.equal(await readFile(join(target, "src", "page.tsx"), "utf8"), "export default function Page() { return <main>shop</main>; }\n");
});

test("new and existing ordinary collisions skip without --force and update with --force", async () => {
  const directory = await fixture();
  const target = join(directory, "fresh");
  await mkdir(target, { recursive: true });
  await writeFile(join(target, "README.md"), "# Keep\n");
  const skipped = report(await runCli(["create", "--dir", target, "--yes", "--json", "--hooks", "none"], { cwd: directory }));
  assert.equal(actions(skipped)["README.md"], "skipped");
  assert.equal(await readFile(join(target, "README.md"), "utf8"), "# Keep\n");
  const updated = report(await runCli(["create", "--dir", target, "--force", "--yes", "--json", "--hooks", "none"], { cwd: directory }));
  assert.equal(actions(updated)["README.md"], "updated");
  assert.match(await readFile(join(target, "README.md"), "utf8"), /fresh/);
});

test("AGENTS create conflict fails before writes; append is idempotent; none skips", async () => {
  const directory = await fixture();
  const conflict = join(directory, "conflict");
  await mkdir(conflict, { recursive: true });
  await writeFile(join(conflict, "AGENTS.md"), "# Keep\n");
  const failed = await runCli(["create", "--dir", conflict, "--yes", "--json", "--agents-md", "create"], { cwd: directory });
  assert.equal(failed.code, 2);
  assert.match(failed.stderr, /AGENTS\.md/);
  assert.equal(await readFile(join(conflict, "AGENTS.md"), "utf8"), "# Keep\n");
  assert.equal(await exists(join(conflict, "README.md")), false);
  assert.equal(await exists(join(conflict, ".claude")), false);

  const noneDir = join(directory, "none");
  await mkdir(noneDir, { recursive: true });
  await writeFile(join(noneDir, "AGENTS.md"), "# Untouched\n");
  const none = report(await runCli(["create", "--dir", noneDir, "--yes", "--json", "--agents-md", "none", "--hooks", "none"], { cwd: directory }));
  assert.equal(actions(none)["AGENTS.md"], "skipped");
  assert.equal(await readFile(join(noneDir, "AGENTS.md"), "utf8"), "# Untouched\n");

  const newDir = join(directory, "new-none");
  await mkdir(newDir, { recursive: true });
  const createdNone = report(await runCli(["create", "--dir", newDir, "--yes", "--json", "--agents-md", "none", "--hooks", "none"], { cwd: directory }));
  assert.equal(actions(createdNone)["AGENTS.md"], "skipped");
  assert.equal(await exists(join(newDir, "AGENTS.md")), false);
});

test("settings merge preserves entries, dedupes commands, copies selected hooks and rejects malformed JSON", async () => {
  const directory = await fixture();
  const target = join(directory, "merge");
  await mkdir(join(target, ".claude"), { recursive: true });
  const existing = {
    theme: "dark",
    hooks: {
      PreToolUse: [
        {
          matcher: "Write|Edit|MultiEdit",
          hooks: [
            { type: "command", command: "python3 \"$CLAUDE_PROJECT_DIR/.claude/hooks/secret_scan.py\"", timeout: 15 },
            { type: "command", command: "echo custom", timeout: 5 },
          ],
        },
      ],
    },
  };
  await writeFile(join(target, ".claude", "settings.json"), `${JSON.stringify(existing, null, 2)}\n`);
  const result = report(await runCli([
    "create", "--dir", target, "--yes", "--json", "--hooks", "secret,leak",
  ], { cwd: directory }));
  const map = actions(result);
  assert.equal(map[".claude/settings.json"], "updated");
  assert.equal(map[".claude/hooks/secret_scan.py"], "created");
  assert.equal(map[".claude/hooks/internal_leak_guard.py"], "created");
  assert.equal(map[".claude/hooks/internal_leak_scan.py"], "created");
  assert.equal(map[".claude/hooks/block_risky_commands.py"], undefined);
  assert.equal(map[".claude/hooks/format_on_edit.py"], undefined);
  assert.equal(map[".well-architected/gate.yaml"], undefined);
  assert.equal(map[".githooks/pre-commit"], undefined);
  const merged = JSON.parse(await readFile(join(target, ".claude", "settings.json"), "utf8"));
  assert.equal(merged.theme, "dark");
  const writeGroups = merged.hooks.PreToolUse.filter((group) => group.matcher === "Write|Edit|MultiEdit");
  assert.equal(writeGroups.length, 1);
  const writeCommands = writeGroups[0].hooks.map((entry) => entry.command);
  assert.equal(writeCommands.filter((command) => command.includes("secret_scan.py")).length, 1);
  assert.ok(writeCommands.includes("echo custom"));
  assert.ok(writeCommands.some((command) => command.includes("internal_leak_guard.py")));

  const again = report(await runCli(["create", "--dir", target, "--yes", "--json", "--hooks", "secret,leak"], { cwd: directory }));
  assert.equal(actions(again)[".claude/settings.json"], "skipped");

  const bad = join(directory, "bad-settings");
  await mkdir(join(bad, ".claude"), { recursive: true });
  await writeFile(join(bad, ".claude", "settings.json"), "{not json");
  const malformed = await runCli(["create", "--dir", bad, "--yes", "--json", "--hooks", "secret"], { cwd: directory });
  assert.equal(malformed.code, 2);
  assert.match(malformed.stderr, /settings/);
  assert.equal(await exists(join(bad, "README.md")), false);
  assert.equal(await exists(join(bad, ".claude", "hooks")), false);

  const none = join(directory, "no-hooks");
  await mkdir(none, { recursive: true });
  const noHooks = report(await runCli(["create", "--dir", none, "--yes", "--json", "--hooks", "none"], { cwd: directory }));
  const noMap = actions(noHooks);
  assert.equal(noMap[".claude/settings.json"], undefined);
  assert.equal(noMap[".well-architected/gate.yaml"], undefined);
  assert.equal(noMap[".well-architected/internal-leaks.yaml"], undefined);
  assert.equal(await exists(join(none, ".claude")), false);
  assert.equal(await exists(join(none, ".githooks")), false);
});

test("non-TTY without --yes/--json uses defaults and does not wait for stdin", async () => {
  const directory = await fixture();
  const result = await runCli(["create", "closed-stdin"], { cwd: directory });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Created closed-stdin/);
  assert.equal(await exists(join(directory, "closed-stdin", "README.md")), true);

  const jsonDir = await fixture();
  const jsonResult = await runCli(["create", "open-stdin", "--json"], {
    cwd: jsonDir,
    keepStdinOpen: true,
  });
  assert.equal(jsonResult.code, 0, jsonResult.stderr);
  const payload = JSON.parse(jsonResult.stdout);
  assert.equal(payload.answers.framework_source, "default");
  assert.equal(payload.answers.architecture, "layered");
  assert.equal(await exists(join(jsonDir, "open-stdin", ".well-architected", "gate.yaml")), true);
});

test("config file precedence and unknown keys", async () => {
  const directory = await fixture();
  await writeFile(join(directory, "wa.yaml"), [
    "description: Config description",
    "team_size: 8",
    "language: python",
    "framework: fastapi",
    "architecture: auto",
    "events: true",
    "ops: true",
    "hooks: [secret, gate]",
    "agents_md: none",
  ].join("\n"));
  const fromConfig = report(await runCli(["create", "cfg-app", "--config", "wa.yaml", "--yes", "--json"], { cwd: directory }));
  assert.equal(fromConfig.answers.description, "Config description");
  assert.equal(fromConfig.answers.language, "python");
  assert.equal(fromConfig.answers.framework, "fastapi");
  assert.equal(fromConfig.answers.architecture, "event-driven");
  assert.match(fromConfig.answers.architecture_reason, /event-driven core plus operational maturity/);
  assert.deepEqual(fromConfig.answers.hooks, ["secret", "gate"]);
  assert.equal(fromConfig.answers.agents_md, "none");

  const flags = report(await runCli([
    "create", "flag-app", "--config", "wa.yaml", "--language", "typescript", "--framework", "next",
    "--architecture", "layered", "--yes", "--json",
  ], { cwd: directory }));
  assert.equal(flags.answers.language, "typescript");
  assert.equal(flags.answers.framework, "next");
  assert.equal(flags.answers.architecture, "layered");
  assert.equal(flags.answers.architecture_reason, "Selected by the user.");

  await writeFile(join(directory, "bad.yaml"), "unknown_key: true\n");
  const bad = await runCli(["create", "bad-app", "--config", "bad.yaml", "--yes", "--json"], { cwd: directory });
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /unknown config key/);
  assert.equal(await exists(join(directory, "bad-app")), false);
});

test("preflight validation failures exit 2 and leave zero writes", async () => {
  const directory = await fixture();
  const cases = [
    ["create", "bad-fw", "--yes", "--language", "python", "--framework", "next", "--json"],
    ["create", "bad-hook", "--yes", "--hooks", "nope", "--json"],
    ["create", "bad-hooks", "--yes", "--hooks", "none,secret", "--json"],
    ["create", "bad name", "--yes", "--json"],
    ["create", "../escape", "--yes", "--json"],
  ];
  for (const args of cases) {
    const result = await runCli(args, { cwd: directory });
    assert.equal(result.code, 2, `${args.join(" ")}: ${result.stderr}`);
  }
  const entries = await readdirNames(directory);
  assert.equal(entries.length, 0, `unexpected files: ${entries.join(", ")}`);
});

async function readdirNames(path) {
  const { readdir } = await import("node:fs/promises");
  return readdir(path);
}

test("explicit false fit flags override true config booleans", async () => {
  const directory = await fixture();
  await writeFile(join(directory, "override.yaml"), [
    "team_size: 8",
    "language: typescript",
    "framework: next",
    "architecture: auto",
    "services: true",
    "ops: true",
  ].join("\n"));
  const result = report(await runCli([
    "create", "override-app", "--config", "override.yaml",
    "--services=false", "--ops=false", "--yes", "--json",
  ], { cwd: directory }));
  assert.equal(result.answers.architecture, "modular-monolith");
  assert.match(result.answers.architecture_reason, /multiple capabilities fit one deployable/);
  assert.equal(result.answers.architecture_reason === "Selected by the user.", false);
});
