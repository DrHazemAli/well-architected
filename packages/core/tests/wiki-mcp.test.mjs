import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { SessionWorkspace, WikiSessionStore } from "@well-architected/core";
import { ApplicationRoot, NodeFileStore, WikiMcpServer, WikiMcpToolset } from "@well-architected/core/node";

class Collector extends Writable {
  chunks = [];
  _write(chunk, _encoding, callback) { this.chunks.push(chunk.toString()); callback(); }
  lines() { return this.chunks.join("").split("\n").filter(Boolean).map((line) => JSON.parse(line)); }
}

function tempDir(prefix = "wiki-mcp-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeRel(root, rel, text) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
  return full;
}

function makeRepo(root) {
  const functions = [];
  for (let i = 0; i < 30; i += 1) functions.push(`def helper_${i}(x):\n    return x + ${i}\n`);
  writeRel(root, "pkg/cli.py", functions.join("\n\n"));
  writeRel(root, "pkg/core.py", "class Engine:\n    def run(self):\n        return helper_0(1)\n");
  writeRel(root, "README.md", "# Demo\n");
}

async function payload(result) {
  assert.ok(Array.isArray(result.content) && result.content.length >= 1);
  return JSON.parse(result.content[0].text);
}

async function withRoot(fn) {
  const home = tempDir("wiki-home-");
  const oldHome = process.env.HOME;
  const oldXdg = process.env.XDG_CONFIG_HOME;
  process.env.HOME = home;
  delete process.env.XDG_CONFIG_HOME;
  const root = new ApplicationRoot();
  try {
    return await fn(root, home);
  } finally {
    if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome;
    if (oldXdg === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = oldXdg;
    fs.rmSync(home, { recursive: true, force: true });
  }
}

test("MCP toolset exposes all repository Wiki tools and validates arguments", async () => {
  const repo = tempDir("wiki-mcp-list-");
  try {
    makeRepo(repo);
    const toolset = new WikiMcpToolset({ service: {}, files: { stat: async () => ({ isFile: true, isDirectory: true, size: 1, mtimeMs: 0 }) }, clock: { now: () => new Date(), nowMs: () => 0 } });
    const names = toolset.listTools().map((tool) => tool.name);
    assert.deepEqual(names, [
      "analyze_repo", "read_code_components", "write_doc_file", "edit_doc_file", "save_module_tree",
      "get_processing_order", "get_prompt", "close_session", "generate_docs", "get_module_tree",
    ]);
    const tools = Object.fromEntries(toolset.listTools().map((tool) => [tool.name, tool]));
    assert.equal(tools.analyze_repo.inputSchema.properties.use_gitignore.default, true);
    assert.equal(tools.generate_docs.inputSchema.properties.use_gitignore.default, true);
    assert.deepEqual(tools.analyze_repo.inputSchema.required, ["repo_path"]);
    assert.deepEqual(tools.write_doc_file.inputSchema.required, ["session_id", "filename", "content"]);

    await assert.rejects(() => toolset.callTool("analyze_repo", {}), /repo_path is required/);
    await assert.rejects(() => toolset.callTool("nope", {}), /Unknown tool/);
    await assert.rejects(() => toolset.callTool("get_prompt", { prompt_type: "nope" }), /Unknown prompt_type/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("MCP analyze_repo creates a 12-char session, workspace side-channel and prompt tools", async () => {
  const repo = tempDir("wiki-mcp-analyze-");
  try {
    makeRepo(repo);
    await withRoot(async (root) => {
      const toolset = new WikiMcpToolset({ service: root.wiki, files: root.files, clock: root.clock });
      const outputDir = path.join(repo, "out-docs");
      const analyzed = await payload(await toolset.callTool("analyze_repo", { repo_path: repo, output_dir: outputDir, exclude_patterns: "pkg/core.py" }));
      assert.equal(analyzed.session_id.length, 12);
      assert.ok(analyzed.workspace_dir.endsWith(path.join(".codewiki", "sessions", analyzed.session_id)));
      assert.ok(fs.statSync(analyzed.workspace_dir).isDirectory());
      assert.equal(analyzed.output_dir, outputDir);
      assert.ok(analyzed.stats.total_components >= 30);
      assert.equal(analyzed.stats.total_leaf_nodes, analyzed.stats.total_leaf_nodes);
      assert.ok(analyzed.stats.languages.python > 0);
      for (const key of ["component_index", "leaf_nodes", "languages", "summary"]) {
        assert.ok(fs.existsSync(analyzed.files[key]), key);
      }
      assert.equal(analyzed.files.changes, undefined);
      const ws = analyzed.workspace_dir;
      assert.ok(fs.statSync(path.join(ws, "sources")).isDirectory());
      const index = JSON.parse(fs.readFileSync(path.join(ws, "component_index.json"), "utf8"));
      assert.ok(Array.isArray(index) && index.length > 0);
      assert.ok(["id", "type", "file"].every((key) => Object.hasOwn(index[0], key)));
      const leaves = JSON.parse(fs.readFileSync(path.join(ws, "leaf_nodes.json"), "utf8"));
      assert.ok(Array.isArray(leaves));
      assert.equal(leaves.length, analyzed.stats.total_leaf_nodes);
      const langs = JSON.parse(fs.readFileSync(path.join(ws, "languages.json"), "utf8"));
      assert.ok(langs.python > 0);
      const summary = JSON.parse(fs.readFileSync(path.join(ws, "summary.json"), "utf8"));
      assert.equal(summary.session_id, analyzed.session_id);
      assert.equal(summary.repo_path, repo);
      assert.equal(summary.total_components, analyzed.stats.total_components);
      assert.ok(Array.isArray(summary.leaf_nodes_preview));
      // excluded file did not reach analysis
      assert.equal(index.some((entry) => entry.file === "pkg/core.py"), false);
      assert.match(analyzed.hint, /Read the files above/);

      // read_code_components writes sources and reports not-found IDs.
      const firstIds = index.slice(0, 30).map((entry) => entry.id);
      const read = await payload(await toolset.callTool("read_code_components", { session_id: analyzed.session_id, component_ids: [...firstIds, "missing::X"] }));
      assert.equal(read.written, Math.min(30, firstIds.length));
      assert.equal(read.not_found_count, 1);
      assert.deepEqual(read.not_found, ["missing::X"]);
      assert.ok(fs.statSync(read.source_dir).isDirectory());
      const filename = Object.keys(read.files)[0];
      const sourceText = fs.readFileSync(path.join(read.source_dir, filename), "utf8");
      assert.ok(sourceText.includes("// Component: "));
      assert.ok(sourceText.includes("// Language: "));
      assert.equal((await toolset.callTool("read_code_components", { session_id: "missing", component_ids: [] })).content[0].text.includes("Session not found"), true);

      // Prompt templates for every stage.
      for (const promptType of ["cluster", "system_complex", "system_leaf", "user", "overview_module", "overview_repo"]) {
        const prompt = await payload(await toolset.callTool("get_prompt", { prompt_type: promptType, variables: { module_name: "Session", module_path: ["auth", "session"], components: {}, module_tree: {}, core_component_ids: [], children: { store: "# Store" }, repo_name: "demo", layout: "hierarchical" } }));
        assert.equal(prompt.prompt_type, promptType);
        assert.ok(prompt.content.length > 10);
        assert.ok(prompt.description.length > 10);
      }
      const cluster = await payload(await toolset.callTool("get_prompt", {
        prompt_type: "cluster",
        variables: { components: { "a.py::A": { id: "a.py::A", relative_path: "a.py", component_type: "function" } }, core_component_ids: ["a.py::A"], module_tree: {} },
      }));
      assert.ok(cluster.content.includes("a.py::A"));
      const leaf = await payload(await toolset.callTool("get_prompt", { prompt_type: "system_leaf", variables: { module_name: "Session", module_path: ["auth", "session"], layout: "hierarchical" } }));
      assert.ok(leaf.content.includes("auth/session.md documentation file"));
      const user = await payload(await toolset.callTool("get_prompt", { prompt_type: "user", variables: { module_name: "Session", module_path: ["auth", "session"], layout: "hierarchical", components: {}, module_tree: {} } }));
      assert.ok(user.content.includes("Your page is `auth/session.md`"));
      const repoOverview = await payload(await toolset.callTool("get_prompt", { prompt_type: "overview_repo", variables: { repo_name: "demo", module_path: [], layout: "flat", children: { auth: "# Auth" } } }));
      assert.ok(repoOverview.content.includes("demo"));
      assert.ok(repoOverview.content.includes("<OVERVIEW>"));

      await toolset.callTool("close_session", { session_id: analyzed.session_id });
    });
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("MCP doc writing, path guards, Mermaid repair, edit modes and undo", async () => {
  const repo = tempDir("wiki-mcp-docs-");
  try {
    makeRepo(repo);
    await withRoot(async (root) => {
      const toolset = new WikiMcpToolset({ service: root.wiki, files: root.files, clock: root.clock });
      const outputDir = path.join(repo, "out");
      const analyzed = await payload(await toolset.callTool("analyze_repo", { repo_path: repo, output_dir: outputDir }));
      const sessionId = analyzed.session_id;

      // Traversal and absolute path guards.
      for (const filename of ["../../evil.md", "/tmp/evil.md", "../outside.md"]) {
        const rejected = await toolset.callTool("write_doc_file", { session_id: sessionId, filename, content: "# evil" });
        assert.equal(rejected.isError, true);
        assert.match(rejected.content[0].text, /escapes output directory/);
      }
      assert.equal(fs.existsSync(path.join(repo, "evil.md")), false);

      // Normal write creates nested folders and repairs Mermaid labels.
      const invalidMermaid = "# Page\n\n```mermaid\nflowchart TD\n  C{msg.error()?}\n```\n";
      const created = await payload(await toolset.callTool("write_doc_file", { session_id: sessionId, filename: "nested/page.md", content: invalidMermaid }));
      assert.equal(created.status, "created");
      assert.equal(created.filename, "nested/page.md");
      assert.ok(created.path.endsWith(path.join("nested", "page.md")));
      assert.match(created.mermaid_validation, /Mermaid labels repaired and validated/);
      const repaired = fs.readFileSync(path.join(outputDir, "nested/page.md"), "utf8");
      assert.ok(repaired.includes('C{"msg.error()?"}'));
      const duplicate = await toolset.callTool("write_doc_file", { session_id: sessionId, filename: "nested/page.md", content: "# Again" });
      assert.equal(duplicate.isError, true);
      assert.match(duplicate.content[0].text, /File already exists/);
      const plain = await payload(await toolset.callTool("write_doc_file", { session_id: sessionId, filename: "flat", content: "# Flat\n\nProse.\n" }));
      assert.equal(plain.filename, "flat");
      assert.ok(fs.existsSync(path.join(outputDir, "flat.md")));

      // str_replace uniqueness + snippet.
      const replaced = await payload(await toolset.callTool("edit_doc_file", {
        session_id: sessionId, filename: "flat.md", command: "str_replace", old_str: "# Flat", new_str: "# Flat Edited",
      }));
      assert.equal(replaced.status, "edited");
      assert.ok(replaced.snippet.includes("1\t# Flat Edited"));
      assert.ok(replaced.mermaid_validation);
      assert.ok(fs.readFileSync(path.join(outputDir, "flat.md"), "utf8").includes("# Flat Edited"));
      const missingOld = await toolset.callTool("edit_doc_file", { session_id: sessionId, filename: "flat.md", command: "str_replace", old_str: "absent", new_str: "x" });
      assert.equal(missingOld.isError, true);
      assert.match(missingOld.content[0].text, /old_str not found/);
      const emptyOld = await toolset.callTool("edit_doc_file", { session_id: sessionId, filename: "flat.md", command: "str_replace", old_str: "", new_str: "x" });
      assert.match(emptyOld.content[0].text, /old_str is required/);
      const nonUnique = await toolset.callTool("edit_doc_file", { session_id: sessionId, filename: "flat.md", command: "str_replace", old_str: "e", new_str: "E" });
      assert.match(nonUnique.content[0].text, /appears .* times/);

      // Insert at line.
      const inserted = await payload(await toolset.callTool("edit_doc_file", {
        session_id: sessionId, filename: "flat.md", command: "insert", insert_line: 1, new_str: "Inserted line",
      }));
      assert.equal(inserted.status, "edited");
      assert.ok(fs.readFileSync(path.join(outputDir, "flat.md"), "utf8").split("\n")[1] === "Inserted line");

      // Undo reverts insert, second undo reverts str_replace.
      const undo1 = await payload(await toolset.callTool("edit_doc_file", { session_id: sessionId, filename: "flat.md", command: "undo" }));
      assert.equal(undo1.status, "undone");
      assert.ok(undo1.mermaid_validation);
      assert.ok(fs.readFileSync(path.join(outputDir, "flat.md"), "utf8").includes("# Flat Edited"));
      assert.equal(fs.readFileSync(path.join(outputDir, "flat.md"), "utf8").includes("Inserted line"), false);
      await toolset.callTool("edit_doc_file", { session_id: sessionId, filename: "flat.md", command: "undo" });
      assert.ok(fs.readFileSync(path.join(outputDir, "flat.md"), "utf8").includes("# Flat\n"));
      const noHistory = await toolset.callTool("edit_doc_file", { session_id: sessionId, filename: "flat.md", command: "undo" });
      assert.equal(noHistory.isError, true);
      assert.match(noHistory.content[0].text, /No edit history/);

      const missingFile = await toolset.callTool("edit_doc_file", { session_id: sessionId, filename: "none.md", command: "str_replace", old_str: "a", new_str: "b" });
      assert.match(missingFile.content[0].text, /File not found/);
      const badCommand = await toolset.callTool("edit_doc_file", { session_id: sessionId, filename: "flat.md", command: "rename" });
      assert.match(badCommand.content[0].text, /Unknown command/);
      const traversal = await toolset.callTool("edit_doc_file", { session_id: sessionId, filename: "../evil.md", command: "undo" });
      assert.match(traversal.content[0].text, /escapes output directory/);

      // Symlinked directories inside output cannot escape the docs directory.
      const outside = path.join(repo, "outside");
      await fs.promises.mkdir(outside, { recursive: true });
      fs.writeFileSync(path.join(outside, "target.md"), "# Outside\n");
      fs.symlinkSync(outside, path.join(outputDir, "escape-link"), "dir");
      const symlinkRead = await toolset.callTool("read_code_components", { session_id: sessionId, component_ids: [] });
      assert.equal(symlinkRead.isError, false);
      const symlinkEdit = await toolset.callTool("edit_doc_file", {
        session_id: sessionId, filename: "escape-link/target.md", command: "str_replace", old_str: "Outside", new_str: "Pwned",
      });
      assert.equal(symlinkEdit.isError, true);
      assert.match(symlinkEdit.content[0].text, /escapes output directory/);
      assert.equal(fs.readFileSync(path.join(outside, "target.md"), "utf8"), "# Outside\n");
      const symlinkWrite = await toolset.callTool("write_doc_file", {
        session_id: sessionId, filename: "escape-link/new.md", content: "# Pwned",
      });
      assert.equal(symlinkWrite.isError, true);
      assert.match(symlinkWrite.content[0].text, /escapes output directory/);
      assert.equal(fs.existsSync(path.join(outside, "new.md")), false);

      // close_session writes metadata for written docs and removes workspace.
      const session = toolset.store.get(sessionId);
      assert.ok(session.docs_written >= 1);
      const closed = await payload(await toolset.callTool("close_session", { session_id: sessionId }));
      assert.equal(closed.status, "closed");
      assert.equal(fs.existsSync(analyzed.workspace_dir), false);
      assert.ok(fs.existsSync(path.join(outputDir, "metadata.json")));
      const metadata = JSON.parse(fs.readFileSync(path.join(outputDir, "metadata.json"), "utf8"));
      assert.equal(metadata.generation_info.provider, "ide");
      assert.equal(metadata.generation_info.repo_path, repo);
      assert.ok(metadata.files_generated.includes("flat.md"));
      assert.equal((await toolset.callTool("read_code_components", { session_id: sessionId, component_ids: [] })).content[0].text.includes("Session not found"), true);
    });
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("MCP save_module_tree validation, truncation, processing order and layout awareness", async () => {
  const repo = tempDir("wiki-mcp-tree-");
  try {
    makeRepo(repo);
    await withRoot(async (root) => {
      const toolset = new WikiMcpToolset({ service: root.wiki, files: root.files, clock: root.clock });
      const outputDir = path.join(repo, "out");
      const analyzed = await payload(await toolset.callTool("analyze_repo", { repo_path: repo, output_dir: outputDir }));
      const sessionId = analyzed.session_id;
      const index = JSON.parse(fs.readFileSync(path.join(analyzed.workspace_dir, "component_index.json"), "utf8"));
      const leaves = JSON.parse(fs.readFileSync(path.join(analyzed.workspace_dir, "leaf_nodes.json"), "utf8"));
      assert.ok(leaves.length >= 2);

      // Before any tree, get_processing_order fails.
      const before = await toolset.callTool("get_processing_order", { session_id: sessionId });
      assert.match(before.content[0].text, /Module tree not found/);
      await assert.rejects(() => toolset.callTool("save_module_tree", { session_id: sessionId, module_tree: [] }), /module_tree must be an object/);
      await assert.rejects(() => toolset.callTool("save_module_tree", {
        session_id: sessionId,
        module_tree: { bad: { components: "not-a-list", children: {} } },
      }), /module_tree must contain module objects/);

      // Valid + unknown + leftover entries.
      const fakeIds = Array.from({ length: 25 }, (_, i) => `ghost/file.py::Missing${i}`);
      const tree = {
        core: {
          path: "pkg",
          components: [leaves[0], "unknown::Stale"],
          children: {
            "Nested Module": {
              path: "pkg",
              components: [...fakeIds],
              children: {},
            },
          },
        },
      };
      const saved = await payload(await toolset.callTool("save_module_tree", { session_id: sessionId, module_tree: tree }));
      assert.equal(saved.status, "saved");
      assert.equal(saved.module_count, 1);
      assert.ok(fs.existsSync(saved.tree_path));
      assert.ok(fs.existsSync(saved.first_tree_path));
      assert.deepEqual(JSON.parse(fs.readFileSync(saved.tree_path, "utf8")), tree);
      assert.ok(saved.processing_order_file.endsWith("processing_order.json"));
      assert.equal(saved.validation.unmatched_count, 26);
      assert.equal(saved.validation.unmatched_ids.length, 20);
      assert.equal(saved.validation.unmatched_truncated, true);
      assert.equal(saved.validation.leftover_component_count, leaves.length - 1);
      assert.equal(saved.validation.leftover_truncated, (leaves.length - 1) > 20);
      assert.match(saved.warning, /26 component id\(s\) in the module tree do not exist/);
      assert.match(saved.warning, /module_tree_validation\.json/);
      assert.match(saved.note, /clustering candidate component\(s\) are not assigned/);
      const fullValidation = JSON.parse(fs.readFileSync(path.join(analyzed.workspace_dir, "module_tree_validation.json"), "utf8"));
      assert.equal(fullValidation.unmatched_count, 26);
      assert.equal(fullValidation.unmatched_ids.length, 26);
      assert.ok(fullValidation.unmatched_ids.includes("unknown::Stale"));
      assert.ok(fullValidation.unmatched_ids.includes("ghost/file.py::Missing0"));
      assert.equal(fullValidation.leftover_component_count, leaves.length - 1);
      const orderFile = JSON.parse(fs.readFileSync(saved.processing_order_file, "utf8"));
      assert.deepEqual(orderFile.map((entry) => entry.doc_path), ["core/Nested Module.md", "core.md"]);
      assert.equal(orderFile.find((entry) => entry.module === "Nested Module").is_leaf, true);
      assert.equal(orderFile.find((entry) => entry.module === "core").is_leaf, false);
      const order = await payload(await toolset.callTool("get_processing_order", { session_id: sessionId }));
      assert.equal(order.session_id, sessionId);
      assert.equal(order.module_count, 1);
      assert.ok(fs.existsSync(order.processing_order_file));

      // Flat layout doc paths follow metadata layout.
      fs.writeFileSync(path.join(outputDir, "metadata.json"), JSON.stringify({ generation_info: { layout: "flat" } }));
      const flatOrder = await payload(await toolset.callTool("get_processing_order", { session_id: sessionId }));
      const flatEntries = JSON.parse(fs.readFileSync(flatOrder.processing_order_file, "utf8"));
      assert.deepEqual(flatEntries.map((entry) => entry.doc_path), ["Nested Module.md", "core.md"]);

      const getTree = await payload(await toolset.callTool("get_module_tree", { repo_path: repo, output_dir: outputDir }));
      assert.equal(getTree.status, "success");
      assert.equal(getTree.total_modules, 1);
      assert.match(getTree.tree_summary, /core \(2 components, 1 children\)/);
      assert.match(getTree.tree_summary, /Nested Module \(25 components, 0 children\)/);
      const missingTree = await toolset.callTool("get_module_tree", { repo_path: repo, output_dir: path.join(repo, "nope") });
      assert.equal(missingTree.isError, true);
      assert.match(missingTree.content[0].text, /Module tree not found/);

      await toolset.callTool("close_session", { session_id: sessionId });
    });
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("legacy generate_docs runs deterministic generation and reports generated files", async () => {
  const repo = tempDir("wiki-mcp-generate-");
  try {
    makeRepo(repo);
    await withRoot(async (root) => {
      const toolset = new WikiMcpToolset({ service: root.wiki, files: root.files, clock: root.clock, version: "9.9.9" });
      const out = path.join(repo, "generated");
      const result = await payload(await toolset.callTool("generate_docs", { repo_path: repo, output_dir: out, doc_type: "api", language: "Japanese" }));
      assert.equal(result.status, "success");
      assert.equal(result.output_dir, out);
      assert.ok(result.files_generated.includes("overview.md"));
      assert.ok(result.files_generated.includes("module_tree.json"));
      assert.ok(result.files_generated.includes("metadata.json"));
      assert.equal(result.file_count, result.files_generated.length);
      const metadata = JSON.parse(fs.readFileSync(path.join(out, "metadata.json"), "utf8"));
      assert.equal(metadata.generation_info.language, "Japanese");
      assert.equal(metadata.generation_info.layout, "hierarchical");
      assert.ok(fs.existsSync(path.join(out, "overview.md")));
      assert.ok(fs.existsSync(path.join(out, "temp/reference_index.json")));
      assert.equal(fs.existsSync(path.join(out, "first_module_tree.json")), true);
    });
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("session store TTL, max capacity, cleanup and safe component filenames", async () => {
  const repo = tempDir("wiki-sessions-");
  try {
    const files = new NodeFileStore();
    let now = 1_000_000;
    const clock = { now: () => new Date(now), nowMs: () => now };
    const store = new WikiSessionStore(files, clock);
    const sessions = [];
    for (let i = 0; i < 12; i += 1) {
      now += 1000;
      const ws = new SessionWorkspace(files, repo, `sess${i}`);
      await ws.init();
      sessions.push(await store.create({
        repo_path: repo, output_dir: path.join(repo, "docs"), workspace_dir: ws.root,
        components: {}, leaf_nodes: [], module_tree: {}, analyzed_commit: null,
      }));
    }
    assert.ok(store.values().length <= 10);
    assert.equal(store.get(sessions[0].session_id), null);
    assert.equal(fs.existsSync(sessions[0].workspace_dir), false);

    const active = sessions[sessions.length - 1];
    now += 2 * 60 * 60 * 1000 + 1;
    assert.equal(store.get(active.session_id), null);
    const fresh = await store.create({
      repo_path: repo, output_dir: path.join(repo, "docs"), workspace_dir: path.join(repo, "fresh"),
      components: {}, leaf_nodes: [], module_tree: {}, analyzed_commit: null,
    });
    assert.equal(fresh.session_id.length, 12);
    assert.equal(await store.close(fresh.session_id), true);
    assert.equal(await store.close(fresh.session_id), false);

    const workspace = new SessionWorkspace(files, repo, "safe-session");
    await workspace.init();
    const written = await workspace.writeComponentSource("src/a b/c.py::T", "code", "python");
    assert.ok(written.filename.endsWith(".src"));
    assert.ok(!written.filename.includes(" "));
    assert.ok(!written.filename.includes("/"));
    assert.ok(fs.readFileSync(written.path, "utf8").startsWith("// Component: src/a b/c.py::T"));
    await workspace.cleanup();
    assert.equal(fs.existsSync(workspace.root), false);
    assert.equal(fs.existsSync(path.join(repo, ".codewiki", "sessions")), false);
    assert.equal(await workspace.readJson("missing.json"), null);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("Wiki MCP stdio server speaks initialize, tools/list and tools/call", async () => {
  const repo = tempDir("wiki-mcp-stdio-");
  try {
    makeRepo(repo);
    await withRoot(async (root) => {
      const out = path.join(repo, "stdio-out");
      const requests = [
        { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 2, method: "ping" },
        { jsonrpc: "2.0", id: 3, method: "tools/list" },
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_prompt", arguments: { prompt_type: "system_leaf", variables: { module_name: "A", layout: "flat" } } } },
        { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "write_doc_file", arguments: { session_id: "missing", filename: "a.md", content: "# A" } } },
        { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "get_prompt", arguments: { prompt_type: "invalid" } } },
        { jsonrpc: "2.0", id: 7, method: "unknown/method" },
        { jsonrpc: "2.0", id: 8, method: "tools/call", params: { arguments: {} } },
      ];
      const input = Readable.from(requests.map((request) => `${JSON.stringify(request)}\n`));
      const output = new Collector();
      const server = new WikiMcpServer({
        toolsetOptions: { service: root.wiki, files: root.files, clock: root.clock },
        version: "1.0.2",
        input,
        output,
      });
      await server.run();
      const lines = output.lines();
      const byId = new Map(lines.map((response) => [response.id, response]));
      assert.equal(lines.length, requests.length - 1);
      assert.equal(byId.get(1).result.serverInfo.name, "wa-wiki");
      assert.equal(byId.get(1).result.serverInfo.version, "1.0.2");
      assert.deepEqual(byId.get(1).result.capabilities, { tools: {} });
      assert.ok(byId.get(1).result.instructions.includes("file side-channel"));
      assert.deepEqual(byId.get(2).result, {});
      assert.equal(byId.get(3).result.tools.length, 10);
      assert.ok(byId.get(4).result.structuredContent.content.includes("A.md"));
      assert.match(byId.get(5).result.content[0].text, /Session not found or expired/);
      assert.equal(byId.get(5).result.isError, true);
      assert.equal(byId.get(6).error.code, -32602);
      assert.match(byId.get(6).error.message, /Unknown prompt_type/);
      assert.equal(byId.get(7).error.code, -32601);
      assert.equal(byId.get(8).error.code, -32602);
      assert.equal(fs.existsSync(out), false);
    });
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});
