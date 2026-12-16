import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";

const cli = resolve(import.meta.dirname, "..", "dist", "cli.js");
const roots = [];
const hasGit = (() => {
  try { execFileSync("git", ["--version"], { stdio: "ignore" }); return true; } catch { return false; }
})();

after(async () => {
  await Promise.all(roots.map((directory) => rm(directory, { recursive: true, force: true })));
});

async function fixture(prefix = "wa-wiki-cli-") {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  roots.push(directory);
  return realpathSync(directory);
}

function isolatedEnv(root) {
  return {
    ...process.env,
    HOME: join(root, "home"),
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_STATE_HOME: join(root, "state"),
  };
}

function runCli(args, options = {}) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [cli, ...args], {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.stdin.end(options.stdin ?? "");
    child.on("exit", (code) => resolvePromise({ code, stdout, stderr }));
  });
}

async function smallRepo(root) {
  const repo = join(root, "repo");
  await mkdir(join(repo, "src"), { recursive: true });
  await writeFile(join(repo, "src/math.ts"), "export function add(a: number, b: number): number { return helper(a) + b; }\nexport function helper(x: number): number { return x; }\n");
  await writeFile(join(repo, "src/greet.ts"), 'import { add } from "./math.js";\nexport function greet(name: string): string { return name + add(1, 2); }\n');
  return repo;
}

async function multiRepo(root) {
  const repo = join(root, "repo");
  for (const dir of ["a", "b"]) {
    for (const name of ["one", "two"]) {
      await mkdir(join(repo, "src", dir), { recursive: true });
      await writeFile(
        join(repo, "src", dir, `${name}.ts`),
        `export function ${name}One(x: number): number { return ${name}Two(x) + 1; }\nexport function ${name}Two(x: number): number { return x + 2; }\nexport class ${name}Service {\n  run(v: number): number { return ${name}One(v); }\n}\n// ${"x".repeat(1500)}\n`,
      );
    }
  }
  return repo;
}

async function collectMarkdown(dir, prefix = "") {
  const { readdir } = await import("node:fs/promises");
  const entries = await readdir(dir, { withFileTypes: true });
  const out = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory()) {
      if (entry.name === "temp") continue;
      out.push(...await collectMarkdown(join(dir, entry.name), `${prefix}${entry.name}/`));
    } else if (entry.name.endsWith(".md")) out.push(`${prefix}${entry.name}`);
  }
  return out;
}

test("wiki help lists all Wiki subcommands and flags", async () => {
  const root = await fixture();
  const env = isolatedEnv(root);
  const wiki = await runCli(["wiki", "--help"], { env });
  assert.equal(wiki.code, 0);
  for (const name of ["analyze", "generate", "mcp", "techdocs"]) assert.ok(wiki.stdout.includes(`wiki ${name}`), name);
  const generate = await runCli(["wiki", "generate", "--help"], { env });
  assert.equal(generate.code, 0);
  for (const flag of ["--update", "--layout", "--language", "--include", "--exclude", "--no-gitignore", "--artifacts", "--with-prose", "--github-pages", "--techdocs", "--update-rung", "--cluster-model", "--no-ownership-closure", "--json"]) {
    assert.ok(generate.stdout.includes(flag), flag);
  }
  const help = await runCli(["--help"], { env });
  assert.ok(help.stdout.includes("wiki generate"));
  const bad = await runCli(["wiki", "generate", "--nope"], { env });
  assert.notEqual(bad.code, 0);
});

test("wiki analyze inspects a repository and reports changes against previous docs", async () => {
  const root = await fixture();
  const env = isolatedEnv(root);
  const repo = await multiRepo(root);
  if (hasGit) {
    execFileSync("git", ["init", "-q"], { cwd: repo });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repo });
    execFileSync("git", ["config", "user.name", "Tester"], { cwd: repo });
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-qm", "initial"], { cwd: repo });
  }
  const out = join(root, "docs");
  const generated = await runCli(["wiki", "generate", "--output", out, "--min-token-per-module", "10", "--max-token-per-module", "100", "--max-token-per-leaf-module", "50", "--json"], { cwd: repo, env });
  assert.equal(generated.code, 0, generated.stderr);
  const genPayload = JSON.parse(generated.stdout);
  assert.ok(genPayload.module_count >= 2);
  assert.ok(genPayload.files_generated.includes("overview.md"));

  const analyzed = await runCli(["wiki", "analyze", "--output", out, "--json"], { cwd: repo, env });
  assert.equal(analyzed.code, 0, analyzed.stderr);
  const payload = JSON.parse(analyzed.stdout);
  assert.equal(payload.tool, "wiki-analyze");
  assert.equal(payload.repo_root, repo);
  assert.equal(payload.output_dir, out);
  assert.equal(payload.components, genPayload.components);
  assert.ok(payload.leaf_nodes >= 2);
  assert.ok(payload.relationships >= 1);
  assert.ok(payload.artifact_index);
  assert.equal(payload.changes.has_previous, true);
  assert.equal(payload.changes.no_changes, true);

  await writeFile(join(repo, "src/a/one.ts"), `export function oneOne(x: number): number { return oneTwo(x) + 5; }\nexport function oneTwo(x: number): number { return x + 2; }\nexport class oneService {\n  run(v: number): number { return oneOne(v); }\n}\n// ${"x".repeat(1500)}\n`);
  const changed = await runCli(["wiki", "analyze", "--output", out, "--json"], { cwd: repo, env });
  assert.equal(changed.code, 0, changed.stderr);
  const changedPayload = JSON.parse(changed.stdout);
  assert.equal(changedPayload.changes.has_previous, true);
  assert.equal(changedPayload.changes.no_changes, false);
  assert.ok(changedPayload.changes.changed_files.includes("src/a/one.ts"));
  assert.ok(changedPayload.changes.affected_modules.includes("src_a_one.ts"), JSON.stringify(changedPayload.changes));
  assert.ok(changedPayload.changes.cascade_modules.includes("overview"));
  assert.match(changedPayload.changes.hint, /module\(s\) need updating/);

  const human = await runCli(["wiki", "analyze", "--output", out], { cwd: repo, env });
  assert.equal(human.code, 0);
  assert.match(human.stdout, /Analyzed .*components/);
  assert.match(human.stdout, /Changes:/);

  const noArtifacts = await runCli(["wiki", "analyze", "--no-artifacts", "--json"], { cwd: repo, env });
  assert.equal(noArtifacts.code, 0);
  assert.equal(JSON.parse(noArtifacts.stdout).artifact_index, null);
});

test("wiki generate produces whole-repo and clustered documentation with metadata and layout", async () => {
  const root = await fixture();
  const env = isolatedEnv(root);
  const repo = await smallRepo(root);
  const out = join(root, "docs");
  const generated = await runCli(["wiki", "generate", "--output", out, "--language", "ja", "--layout", "flat", "--json"], { cwd: repo, env });
  assert.equal(generated.code, 0, generated.stderr);
  const payload = JSON.parse(generated.stdout);
  assert.equal(payload.tool, "wiki-generate");
  assert.equal(payload.output_dir, out);
  assert.equal(payload.module_count, 0);
  assert.ok(payload.components >= 3);
  assert.ok(payload.files_generated.includes("overview.md"));
  assert.ok(payload.files_generated.includes("module_tree.json"));
  assert.ok(payload.files_generated.includes("first_module_tree.json"));
  assert.ok(payload.files_generated.includes("metadata.json"));
  assert.equal(payload.metadata.generation_info.provider, "offline");
  assert.equal(payload.metadata.generation_info.main_model, "deterministic");
  assert.equal(payload.metadata.generation_info.language, "Japanese");
  assert.equal(payload.metadata.generation_info.layout, "flat");
  assert.equal(payload.metadata.generation_info.repo_path, repo);
  assert.ok(payload.usage.totals);
  assert.deepEqual(JSON.parse(await readFile(join(out, "module_tree.json"), "utf8")), {});
  const overview = await readFile(join(out, "overview.md"), "utf8");
  assert.ok(overview.includes("# repo"));
  assert.ok(overview.includes("```mermaid"));
  assert.ok(overview.includes("add"));
  assert.ok(overview.includes("greet"));
  assert.equal((await readFile(join(out, "metadata.json"), "utf8")).includes('"Japanese"'), true);

  const human = await runCli(["wiki", "generate", "--output", join(root, "human-docs")], { cwd: repo, env });
  assert.equal(human.code, 0);
  assert.match(human.stdout, /Wiki generated in/);
  assert.match(human.stdout, /module\(s\), .* component\(s\), .* leaf node\(s\)/);

  // Clustered multi-module output, flat layout.
  const multi = await multiRepo(join(root, "multi"));
  const multiOut = join(root, "multi-out");
  const clustered = await runCli([
    "wiki", "generate", "--output", multiOut, "--layout", "flat",
    "--min-token-per-module", "10", "--max-token-per-module", "100", "--max-token-per-leaf-module", "50", "--json",
  ], { cwd: multi, env });
  assert.equal(clustered.code, 0, clustered.stderr);
  const clusteredPayload = JSON.parse(clustered.stdout);
  assert.equal(clusteredPayload.module_count, 4);
  assert.equal(clusteredPayload.components, 16);
  assert.equal(clusteredPayload.leaf_nodes, 12);
  const tree = JSON.parse(await readFile(join(multiOut, "module_tree.json"), "utf8"));
  assert.deepEqual(Object.keys(tree).sort(), ["src_a_one.ts", "src_a_two.ts", "src_b_one.ts", "src_b_two.ts"]);
  assert.equal(JSON.parse(await readFile(join(multiOut, "first_module_tree.json"), "utf8"))["src_a_one.ts"].components.length, 3);
  const pages = await collectMarkdown(multiOut);
  for (const page of ["overview.md", "src_a_one.ts.md", "src_a_two.ts.md", "src_b_one.ts.md", "src_b_two.ts.md"]) assert.ok(pages.includes(page), page);
  assert.ok(clusteredPayload.files_generated.includes("src_a_one.ts.md"));
  const page = await readFile(join(multiOut, "src_a_one.ts.md"), "utf8");
  assert.ok(page.includes("# src_a_one.ts"));
  assert.ok(page.includes("```mermaid"));
  assert.ok(page.includes("oneOne"));
  const multiOverview = await readFile(join(multiOut, "overview.md"), "utf8");
  assert.ok(multiOverview.includes("[src_a_one.ts](src_a_one.ts.md)"));
  assert.equal(clusteredPayload.metadata.generation_info.layout, "flat");
});

test("wiki generate respects project wiki configuration and explicit CLI overrides", async () => {
  const root = await fixture();
  const env = isolatedEnv(root);
  const repo = await smallRepo(root);
  await writeFile(join(repo, "Dockerfile"), "FROM scratch\n");
  await mkdir(join(repo, ".well-architected"), { recursive: true });
  await writeFile(join(repo, ".well-architected/config.yaml"), [
    "wiki:",
    "  output_dir: docs/wiki",
    "  language: Japanese",
    "  layout: flat",
    "  artifacts: false",
    "  exclude:",
    "    - src/greet.ts",
    "",
  ].join("\n"));
  const result = await runCli(["wiki", "generate", "--json"], { cwd: repo, env });
  assert.equal(result.code, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.output_dir, join(repo, "docs/wiki"));
  assert.equal(payload.metadata.generation_info.language, "Japanese");
  assert.equal(payload.metadata.generation_info.layout, "flat");
  assert.equal(payload.components, 2);
  const overview = await readFile(join(repo, "docs/wiki/overview.md"), "utf8");
  assert.equal(overview.includes("greet"), false);
  assert.equal(overview.includes("Dockerfile"), false);

  // CLI flags override configuration values.
  const override = await runCli(["wiki", "generate", "--output", join(root, "override"), "--language", "en", "--artifacts", "--exclude", "nothing.xyz", "--json"], { cwd: repo, env });
  assert.equal(override.code, 0, override.stderr);
  const overridePayload = JSON.parse(override.stdout);
  assert.equal(overridePayload.output_dir, join(root, "override"));
  assert.equal(overridePayload.metadata.generation_info.language, null);
  const overrideOverview = await readFile(join(root, "override/overview.md"), "utf8");
  assert.ok(overrideOverview.includes("Dockerfile"));
  assert.ok(overrideOverview.includes("greet"));
});

test("wiki generate --update tracks update history, supports no-change and rejects language switching on update", async () => {
  const root = await fixture();
  const env = isolatedEnv(root);
  const repo = await smallRepo(root);
  const out = join(root, "docs");
  const first = await runCli(["wiki", "generate", "--output", out, "--json"], { cwd: repo, env });
  assert.equal(first.code, 0, first.stderr);
  assert.equal(JSON.parse(first.stdout).module_count, 0);

  const noChange = await runCli(["wiki", "generate", "--output", out, "--update", "--json"], { cwd: repo, env });
  assert.equal(noChange.code, 0, noChange.stderr);
  const noChangePayload = JSON.parse(noChange.stdout);
  assert.equal(noChangePayload.module_count, 0);
  assert.equal(noChangePayload.update_record.outcome, "no_change");
  assert.equal(noChangePayload.metadata.update_history.length, 1);
  assert.equal(noChangePayload.metadata.last_update.outcome, "no_change");

  await writeFile(join(repo, "src/math.ts"), "export function add(a: number, b: number): number { return helper(a) + b; }\nexport function helper(x: number): number { return x + 1; }\n");
  const updated = await runCli(["wiki", "generate", "--output", out, "--update", "--json"], { cwd: repo, env });
  assert.equal(updated.code, 0, updated.stderr);
  const updatedPayload = JSON.parse(updated.stdout);
  assert.equal(updatedPayload.module_count, 0);
  assert.equal(updatedPayload.update_record.outcome, "incremental");
  assert.equal(updatedPayload.update_record.diff.counts.body, 1);
  assert.equal(updatedPayload.update_record.detector_notes.some((note) => note.includes("whole-repository mode")), true);
  assert.equal(updatedPayload.metadata.update_history.length, 2);
  assert.equal(updatedPayload.metadata.last_update.outcome, "incremental");
  assert.ok(updatedPayload.files_generated.includes("overview.md"));
  assert.ok((await readFile(join(out, "update_record.json"), "utf8")).includes('"incremental"'));
  assert.ok((await readFile(join(out, "overview.md"), "utf8")).includes("```mermaid"));

  // Commit diff path in git repos.
  if (hasGit) {
    const gitRepo = await smallRepo(join(root, "git"));
    execFileSync("git", ["init", "-q"], { cwd: gitRepo });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: gitRepo });
    execFileSync("git", ["config", "user.name", "Tester"], { cwd: gitRepo });
    execFileSync("git", ["add", "."], { cwd: gitRepo });
    execFileSync("git", ["commit", "-qm", "initial"], { cwd: gitRepo });
    const gitOut = join(root, "git-docs");
    const gen = await runCli(["wiki", "generate", "--output", gitOut, "--json"], { cwd: gitRepo, env });
    assert.equal(gen.code, 0, gen.stderr);
    assert.ok(JSON.parse(gen.stdout).metadata.generation_info.commit_id);
    await writeFile(join(gitRepo, "src/greet.ts"), 'import { add } from "./math.js";\nexport function greet(name: string): string { return "Hi " + name + add(1, 2); }\n');
    const update = await runCli(["wiki", "generate", "--output", gitOut, "--update", "--json"], { cwd: gitRepo, env });
    assert.equal(update.code, 0, update.stderr);
    const gitPayload = JSON.parse(update.stdout);
    assert.equal(gitPayload.update_record.outcome, "incremental");
    assert.equal(gitPayload.update_record.diff.counts.body, 1);
    assert.ok(gitPayload.metadata.generation_info.commit_id);
  }

  const mismatch = await runCli(["wiki", "generate", "--output", out, "--update", "--language", "ja", "--json"], { cwd: repo, env });
  assert.notEqual(mismatch.code, 0);
  assert.match(mismatch.stdout + mismatch.stderr, /incremental update cannot switch language/);
  assert.match(mismatch.stdout + mismatch.stderr, /rerun without --update/);

  const switched = await runCli(["wiki", "generate", "--output", out, "--language", "ja", "--json"], { cwd: repo, env });
  assert.equal(switched.code, 0, switched.stderr);
  assert.equal(JSON.parse(switched.stdout).metadata.generation_info.language, "Japanese");
});

test("wiki generate supports github pages viewer, artifacts and TechDocs export flags", async () => {
  const root = await fixture();
  const env = isolatedEnv(root);
  const repo = await smallRepo(root);
  await writeFile(join(repo, "Dockerfile"), "FROM scratch\nCOPY src /src\n");
  const out = join(root, "docs");
  const techdir = join(root, "site-techdocs");
  const result = await runCli(["wiki", "generate", "--output", out, "--artifacts", "--github-pages", "--techdocs", "--techdocs-dir", techdir, "--json"], { cwd: repo, env });
  assert.equal(result.code, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.ok(payload.html_path.endsWith("index.html"));
  assert.ok(payload.techdocs);
  assert.equal(payload.techdocs.out_dir, techdir);
  assert.ok(payload.techdocs.pages >= 1);
  assert.ok((await readFile(join(out, "index.html"), "utf8")).includes("DOC_PATHS"));
  const overview = await readFile(join(out, "overview.md"), "utf8");
  assert.ok(overview.includes("Dockerfile"));
  assert.ok((await readFile(join(techdir, "mkdocs.yml"), "utf8")).includes("techdocs-core"));
  assert.ok((await readFile(join(techdir, "docs/index.md"), "utf8")).includes("Generated documentation"));
});

test("wiki techdocs CLI exports MkDocs output, prints Backstage guidance and validates paths", async () => {
  const root = await fixture();
  const env = isolatedEnv(root);
  const repo = await smallRepo(root);
  const out = join(root, "docs");
  const gen = await runCli(["wiki", "generate", "--output", out, "--json"], { cwd: repo, env });
  assert.equal(gen.code, 0, gen.stderr);
  const tech = join(root, "techdocs");
  const exported = await runCli(["wiki", "techdocs", out, tech, "--site-name", "Shop", "--repo-url", "git@github.com:acme/shop.git", "--json"], { cwd: repo, env });
  assert.equal(exported.code, 0, exported.stderr);
  const payload = JSON.parse(exported.stdout);
  assert.equal(payload.out_dir, tech);
  assert.ok(payload.pages >= 1);
  const mkdocs = await readFile(join(tech, "mkdocs.yml"), "utf8");
  assert.ok(mkdocs.includes("site_name: Shop"));
  assert.ok(mkdocs.includes("https://github.com/acme/shop"));
  assert.ok(mkdocs.includes("!!python/name:pymdownx.superfences.fence_code_format"));
  assert.ok((await readFile(join(tech, "docs/index.md"), "utf8")).startsWith("---\ntitle: repo"));

  const humanOut = join(root, "techdocs-human");
  const human = await runCli(["wiki", "techdocs", out, humanOut], { cwd: repo, env });
  assert.equal(human.code, 0, human.stderr);
  assert.match(human.stdout, /Wrote \d+ TechDocs pages to/);
  assert.match(human.stdout, /techdocs-cli generate --source-dir/);
  assert.match(human.stdout, /backstage\.io\/techdocs-ref: dir:\.\/techdocs-human/);

  const overlap = await runCli(["wiki", "techdocs", out, join(out, "sub")], { cwd: repo, env });
  assert.notEqual(overlap.code, 0);
  assert.match(overlap.stdout + overlap.stderr, /must be outside/);

  const empty = join(root, "empty");
  await mkdir(empty, { recursive: true });
  const missing = await runCli(["wiki", "techdocs", empty, join(root, "unused")], { cwd: repo, env });
  assert.notEqual(missing.code, 0);
});

test("wiki mcp serves the repository Wiki MCP toolset over stdio", async () => {
  const root = await fixture();
  const env = isolatedEnv(root);
  const repo = await smallRepo(root);
  const requests = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "ping" },
    { jsonrpc: "2.0", id: 3, method: "tools/list" },
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_prompt", arguments: { prompt_type: "system_leaf", variables: { module_name: "M", layout: "flat" } } } },
    { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "analyze_repo", arguments: { repo_path: repo, output_dir: join(root, "mcp-out") } } },
  ];
  const result = await runCli(["wiki", "mcp"], {
    cwd: repo,
    env,
    stdin: `${requests.map((request) => JSON.stringify(request)).join("\n")}\n`,
  });
  assert.equal(result.code, 0, result.stderr);
  const responses = result.stdout.split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line));
  const byId = new Map(responses.map((response) => [response.id, response]));
  assert.equal(responses.length, 5);
  assert.equal(byId.get(1).result.serverInfo.name, "wa-wiki");
  assert.deepEqual(byId.get(2).result, {});
  assert.deepEqual(byId.get(3).result.tools.map((tool) => tool.name), [
    "analyze_repo", "read_code_components", "write_doc_file", "edit_doc_file", "save_module_tree",
    "get_processing_order", "get_prompt", "close_session", "generate_docs", "get_module_tree",
  ]);
  assert.match(byId.get(4).result.structuredContent.content, /M\.md documentation file/);
  const analyzed = byId.get(5).result.structuredContent;
  assert.equal(analyzed.session_id.length, 12);
  assert.ok(analyzed.stats.total_components >= 3);
  assert.ok((await readFile(analyzed.files.summary, "utf8")).includes(analyzed.session_id));
});


test("wiki generate uses configured model providers, clustering responses and usage accounting", async () => {
  const root = await fixture();
  const env = isolatedEnv(root);
  const repo = join(root, "repo");
  await mkdir(join(repo, "src"), { recursive: true });
  await writeFile(join(repo, "src/alpha.ts"), `export function alphaOne(x: number): number { return alphaTwo(x) + 1; }\nexport function alphaTwo(x: number): number { return x + ${"1 + ".repeat(300)}1; }\n`);
  await writeFile(join(repo, "src/beta.ts"), `export function betaOne(x: number): number { return betaTwo(x) + 1; }\nexport function betaTwo(x: number): number { return x + ${"2 + ".repeat(300)}2; }\n`);
  const requests = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      const parsed = JSON.parse(body);
      const prompt = Array.isArray(parsed.messages) ? parsed.messages.map((message) => message.content ?? "").join("\n") : "";
      requests.push({ url: request.url, model: parsed.model, prompt });
      let content;
      if (prompt.includes("<POTENTIAL_CORE_COMPONENTS>")) {
        const groups = {};
        let currentFile = "";
        for (const line of prompt.split("\n")) {
          if (line.startsWith("# ")) currentFile = line.slice(2).trim();
          else if (line.startsWith("\t") && currentFile !== "") {
            const name = currentFile.includes("alpha") ? "Alpha" : "Beta";
            (groups[name] ??= []).push(line.slice(1).trim());
          }
        }
        const moduleTree = Object.fromEntries(Object.entries(groups).map(([name, ids]) => [name, {
          path: name.toLowerCase(),
          components: [...new Set(ids)],
        }]));
        content = `<GROUPED_COMPONENTS>${JSON.stringify(moduleTree)}</GROUPED_COMPONENTS>`;
      } else {
        content = `<OVERVIEW># Provider Page\n\nProvider generated explanation for this module.\n\n\`\`\`mermaid\ngraph TD\n  A["Provider"] --> B["Page"]\n\`\`\`\n</OVERVIEW>`;
      }
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({
        id: "chatcmpl-test",
        choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
      }));
    });
  });
  await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
  const port = server.address().port;
  try {
    const out = join(root, "provider-docs");
    const result = await runCli([
      "wiki", "generate", "--output", out,
      "--min-token-per-module", "10", "--max-token-per-module", "500", "--max-token-per-leaf-module", "50",
      "--provider", "openai-compatible", "--model", "local-model", "--cluster-model", "cluster-model",
      "--api-base", `http://127.0.0.1:${port}/v1`, "--json",
    ], { cwd: repo, env });
    assert.equal(result.code, 0, result.stderr);
    const payload = JSON.parse(result.stdout);
    assert.ok(payload.module_count >= 2, JSON.stringify(payload));
    assert.equal(payload.metadata.generation_info.provider, "openai-compatible");
    assert.equal(payload.metadata.generation_info.main_model, "local-model");
    assert.ok(payload.files_generated.includes("Alpha.md"));
    assert.ok(payload.files_generated.includes("Beta.md"));
    const alpha = await readFile(join(out, "Alpha.md"), "utf8");
    assert.ok(alpha.includes("Provider generated explanation"));
    assert.ok(alpha.includes("```mermaid"));
    const overview = await readFile(join(out, "overview.md"), "utf8");
    assert.ok(overview.includes("Provider generated explanation"));
    assert.ok(requests.length >= 3);
    assert.ok(requests.every((request) => request.url === "/v1/chat/completions"));
    const clusterRequests = requests.filter((request) => request.prompt.includes("<POTENTIAL_CORE_COMPONENTS>"));
    const pageRequests = requests.filter((request) => !request.prompt.includes("<POTENTIAL_CORE_COMPONENTS>"));
    assert.ok(clusterRequests.length >= 1);
    assert.ok(pageRequests.length >= 2);
    assert.ok(clusterRequests.every((request) => request.model === "cluster-model"));
    assert.ok(pageRequests.every((request) => request.model === "local-model"));
    assert.equal(payload.usage.cost_status, "unknown");
    assert.equal(payload.usage.n_calls, requests.length);
    assert.ok(payload.usage.totals.input_tokens >= 120 * requests.length);
    assert.ok(payload.usage.totals.output_tokens >= 30 * requests.length);
    assert.ok(Array.isArray(payload.usage.entries) && payload.usage.entries.length === requests.length);
    assert.ok(payload.usage.entries.every((entry) => entry.provider === "openai-compatible"));
    assert.equal(payload.usage.entries.filter((entry) => entry.model === "cluster-model").length, clusterRequests.length);
    assert.equal(payload.usage.entries.filter((entry) => entry.model === "local-model").length, pageRequests.length);
  } finally {
    await new Promise((resolvePromise) => server.close(resolvePromise));
  }
});
