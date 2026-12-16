import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Script } from "node:vm";
import {
  DocEditError,
  DocPathError,
  WikiService,
  applyDocEdit,
  canonicalizePath,
  generateHtmlViewer,
  isWithinPath,
  normalizeCallRelationships,
  normalizeModuleTree,
  normalizeStringRecord,
  loadModuleTree,
  normalizeWikiNode,
  normalizeWikiNodeMap,
  resolveDocTarget,
} from "@well-architected/core";
import { NodeFileStore, SystemClock } from "@well-architected/core/node";

function tempDir(prefix = "wiki-hardening-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function write(root, rel, text = "content") {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
  return full;
}

test("runtime schemas validate and normalize persisted nodes, trees and records", () => {
  const node = normalizeWikiNode({
    id: "src/a.ts::A",
    name: "A",
    component_type: "class",
    relative_path: "src/a.ts",
    file_path: "/repo/src/a.ts",
    depends_on: ["src/b.ts::B", 42],
    source_code: "class A {}",
    start_line: 3,
    end_line: 9,
    has_docstring: true,
    docstring: "docs",
    parameters: ["x"],
    base_classes: ["Base"],
    class_name: null,
    language: "typescript",
    artifact_class: null,
    extra_unknown_field: "ignored",
  });
  assert.deepEqual(node, {
    id: "src/a.ts::A",
    name: "A",
    component_type: "class",
    file_path: "/repo/src/a.ts",
    relative_path: "src/a.ts",
    depends_on: ["src/b.ts::B"],
    source_code: "class A {}",
    start_line: 3,
    end_line: 9,
    has_docstring: true,
    docstring: "docs",
    parameters: ["x"],
    base_classes: ["Base"],
    class_name: null,
    language: "typescript",
    artifact_class: null,
  });
  assert.equal(normalizeWikiNode(null), null);
  assert.equal(normalizeWikiNode({ name: "no-id" }), null);
  assert.equal(normalizeWikiNode({ name: "x" }, "k")?.id, "k");
  assert.equal(normalizeWikiNode({ id: "a::x", name: "x", parameters: null })?.parameters, null);
  const nodes = normalizeWikiNodeMap({ good: { id: "a::x", name: "x" }, bad: 7 });
  assert.deepEqual(Object.keys(nodes), ["good"]);
  assert.equal(normalizeWikiNodeMap([]).good, undefined);

  const tree = normalizeModuleTree({
    core: {
      path: "src/core",
      components: ["a::A", "b::B"],
      children: { inner: { components: [], children: {} } },
    },
    loose: {},
  });
  assert.deepEqual(tree, {
    core: { path: "src/core", components: ["a::A", "b::B"], children: { inner: { components: [], children: {} } } },
    loose: { components: [], children: {} },
  });
  assert.equal(normalizeModuleTree({ bad: { components: "not-an-array", children: {} } }), null);
  assert.equal(normalizeModuleTree({ bad: { components: [], children: [] } }), null);
  assert.equal(normalizeModuleTree({ bad: { components: [], children: { x: 1 } } }), null);
  assert.equal(normalizeModuleTree([]), null);
  assert.deepEqual(normalizeStringRecord({ a: "1", b: 2 }), { a: "1" });
  assert.deepEqual(normalizeCallRelationships([
    { caller: "a", callee: "b", call_line: 3, is_resolved: true },
    { caller: "a" },
    null,
  ]), [{ caller: "a", callee: "b", call_line: 3, is_resolved: true }]);
});

test("shared document edit authority handles str_replace and insert semantics", () => {
  const base = "# Title\n\nalpha beta\n";
  const replaced = applyDocEdit(base, { command: "str_replace", oldStr: "alpha", newStr: "gamma\ndelta" });
  assert.equal(replaced.next, "# Title\n\ngamma\ndelta beta\n");
  assert.equal(replaced.changed, true);
  assert.equal(replaced.position, 2);
  assert.equal(replaced.lineCount, 2);
  assert.throws(() => applyDocEdit(base, { command: "str_replace", oldStr: "zzz", newStr: "x" }), (error) => error instanceof DocEditError && /not found/.test(error.message));
  assert.throws(() => applyDocEdit("aa", { command: "str_replace", oldStr: "a", newStr: "b" }), /appears 2 times/);
  assert.throws(() => applyDocEdit(base, { command: "str_replace", oldStr: "", newStr: "b" }), /old_str is required/);
  const inserted = applyDocEdit(base, { command: "insert", insertLine: 1, newStr: "one\ntwo" });
  assert.equal(inserted.next, "# Title\none\ntwo\n\nalpha beta\n");
  assert.equal(inserted.position, 1);
  assert.equal(inserted.lineCount, 2);
  const clamped = applyDocEdit(base, { command: "insert", insertLine: 99, newStr: "end", clampInsertLine: true });
  assert.ok(clamped.next.endsWith("\nend"));
  assert.throws(() => applyDocEdit(base, { command: "insert", insertLine: 99, newStr: "end" }), /out of range/);
  assert.throws(() => applyDocEdit(base, { command: "insert", insertLine: 0, newStr: "" }), /new_str is required/);
});

test("doc path resolution enforces lexical and symlinked containment", async () => {
  const tmp = tempDir();
  const store = new NodeFileStore();
  try {
    const docs = path.join(tmp, "docs");
    const outside = path.join(tmp, "outside");
    fs.mkdirSync(docs, { recursive: true });
    fs.mkdirSync(outside, { recursive: true });
    fs.symlinkSync(outside, path.join(docs, "escape"), "dir");
    const resolved = await resolveDocTarget(store, docs, "nested/page", { appendMd: true });
    assert.equal(resolved.rel, "nested/page.md");
    assert.ok(resolved.abs.endsWith(path.join("nested", "page.md")));
    await assert.rejects(() => resolveDocTarget(store, docs, "escape/evil.md", { appendMd: true }), /escapes output directory/);
    await assert.rejects(() => resolveDocTarget(store, docs, "../evil.md", { appendMd: true }), DocPathError);
    await assert.rejects(() => resolveDocTarget(store, docs, "ok.md", { allowAbsolute: false, absoluteError: "must be relative" }).then(() => resolveDocTarget(store, docs, path.join(docs, "abs.md"), { allowAbsolute: false, absoluteError: "must be relative" })), /must be relative/);
    await assert.rejects(() => resolveDocTarget(store, docs, "bad\0name"), /null byte/);
    assert.equal(isWithinPath(docs, path.join(docs, "a/b/c")), true);
    assert.equal(isWithinPath(docs, path.join(tmp, "other")), false);
    assert.equal(isWithinPath(docs, docs), true);
    const canonical = await canonicalizePath(store, path.join(docs, "missing", "deep.md"));
    assert.equal(canonical, path.join(await store.realpath(docs), "missing", "deep.md"));
    write(docs, "module_tree.json", JSON.stringify({ bad: { components: "not-a-list", children: {} } }));
    assert.deepEqual(await loadModuleTree(store, docs), {});
    write(docs, "module_tree.json", JSON.stringify({ core: { components: ["a::A"], children: { inner: { components: [], children: {} } } } }));
    assert.deepEqual(Object.keys(await loadModuleTree(store, docs)), ["core"]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("HTML viewer script parses as valid JavaScript", async () => {
  const tmp = tempDir();
  const store = new NodeFileStore();
  try {
    const docs = path.join(tmp, "docs");
    write(docs, "overview.md", "# Demo\n\nOverview.\n");
    write(docs, "module_tree.json", JSON.stringify({ core: { components: [], children: {} } }));
    write(docs, "metadata.json", JSON.stringify({ generation_info: { timestamp: "2026-01-01T00:00:00Z", main_model: "m" }, statistics: { total_components: 1 } }));
    const output = await generateHtmlViewer(store, { docsDir: docs, title: "Demo <script>" });
    const html = fs.readFileSync(output, "utf8");
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];
    assert.ok(script && script.length > 100);
    assert.doesNotThrow(() => new Script(script));
    assert.equal(html.includes("Demo <script>"), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

function writtenRepo(root) {
  const repo = path.join(root, "repo");
  write(repo, "src/a.ts", "export function alpha(x: number): number { return beta(x); }\nexport function beta(x: number): number { return x + 1; }\n");
  return repo;
}

function failingStore(base, predicate) {
  return new Proxy(base, {
    get(target, property) {
      if (property === "writeTextAtomic") {
        return async (filePath, content) => {
          if (predicate(String(filePath), "write")) throw new Error("injected disk failure");
          return target.writeTextAtomic(filePath, content);
        };
      }
      if (property === "readText") {
        return async (filePath) => {
          if (predicate(String(filePath), "read")) throw new Error("injected read failure");
          return target.readText(filePath);
        };
      }
      if (property === "mkdir") {
        return async (dirPath, recursive) => {
          if (predicate(String(dirPath), "mkdir")) throw new Error("injected mkdir failure");
          return target.mkdir(dirPath, recursive);
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function serviceWith(files, repo, home) {
  const clock = new SystemClock();
  return new WikiService({
    files,
    git: { root: async (cwd) => cwd, currentRevision: async () => null },
    env: { get: () => undefined, cwd: () => repo, home: () => home, platform: () => "darwin" },
    clock,
    runner: { run: async () => ({ exitCode: 1, stdout: "", stderr: "", timedOut: false }) },
    providers: { create: () => { throw new Error("no provider"); }, catalog: () => [], resolveCapabilities: async () => { throw new Error("no provider"); } },
    modelConfig: { resolve: async () => undefined },
    config: { load: async () => ({ sections: {} }) },
  });
}

test("failed generation preserves old docs, records established context and marks usage incomplete", async () => {
  const tmp = tempDir();
  const store = new NodeFileStore();
  const home = path.join(tmp, "home");
  try {
    const repo = writtenRepo(tmp);

    // Failure before any page/tree mutation must not relabel existing docs.
    const earlyDocs = path.join(tmp, "early-docs");
    write(earlyDocs, "overview.md", "# Resumen\n\nDocumentación en español.\n");
    write(earlyDocs, "metadata.json", JSON.stringify({ usage: { incomplete: true }, custom: 7 }));
    write(earlyDocs, "module_tree.json", "{}");
    const earlyService = serviceWith(failingStore(store, (filePath, mode) => mode === "mkdir" && filePath.includes("dependency_graphs")), repo, home);
    await assert.rejects(() => earlyService.generate({ cwd: repo, output: earlyDocs, language: "es" }), /injected mkdir failure/);
    const earlyMetadata = JSON.parse(fs.readFileSync(path.join(earlyDocs, "metadata.json"), "utf8"));
    assert.equal("generation_info" in earlyMetadata, false);
    assert.equal(earlyMetadata.usage.incomplete, true);
    assert.equal(earlyMetadata.custom, 7);
    assert.equal(fs.readFileSync(path.join(earlyDocs, "overview.md"), "utf8"), "# Resumen\n\nDocumentación en español.\n");

    // Partially recorded info is backfilled on failure after a page was written.
    const partialDocs = path.join(tmp, "partial-docs");
    write(partialDocs, "overview.md", "old draft without heading");
    write(partialDocs, "metadata.json", JSON.stringify({
      generation_info: { commit_id: "abc" },
      update_history: [{ run_id: "old" }],
      custom: 42,
      usage: { incomplete: true },
    }));
    const lateService = serviceWith(failingStore(store, (filePath) => filePath.includes("dependency_graphs") && filePath.endsWith("_dependency_graph.json")), repo, home);
    await assert.rejects(() => lateService.generate({ cwd: repo, output: partialDocs, language: "es" }), /injected disk failure/);
    const partialMetadata = JSON.parse(fs.readFileSync(path.join(partialDocs, "metadata.json"), "utf8"));
    assert.deepEqual(partialMetadata.generation_info, { commit_id: "abc", language: "Spanish", layout: "hierarchical" });
    assert.equal(partialMetadata.custom, 42);
    assert.deepEqual(partialMetadata.update_history, [{ run_id: "old" }]);
    assert.equal(partialMetadata.usage.incomplete, true);
    assert.notEqual(fs.readFileSync(path.join(partialDocs, "overview.md"), "utf8").trim(), "old draft without heading");

    // Identical page rewrite alone does not establish language/layout context.
    const stableDocs = path.join(tmp, "stable-docs");
    const stableService = serviceWith(store, repo, home);
    await stableService.generate({ cwd: repo, output: stableDocs, language: "es" });
    assert.equal(JSON.parse(fs.readFileSync(path.join(stableDocs, "metadata.json"), "utf8")).generation_info.language, "Spanish");
    fs.writeFileSync(path.join(stableDocs, "metadata.json"), JSON.stringify({ usage: {}, custom: 9 }));
    const failingStable = serviceWith(failingStore(store, (filePath) => filePath.includes("dependency_graphs") && filePath.endsWith("_dependency_graph.json")), repo, home);
    await assert.rejects(() => failingStable.generate({ cwd: repo, output: stableDocs, language: "es" }), /injected disk failure/);
    const stableMetadata = JSON.parse(fs.readFileSync(path.join(stableDocs, "metadata.json"), "utf8"));
    assert.equal("generation_info" in stableMetadata, false);
    assert.equal(stableMetadata.custom, 9);
    assert.equal(stableMetadata.usage.incomplete, true);

    // Rewritten existing overview with no prior metadata records effective context.
    const emptyDocs = path.join(tmp, "empty-docs");
    write(emptyDocs, "overview.md", "old draft without heading");
    const failingEmpty = serviceWith(failingStore(store, (filePath) => filePath.includes("dependency_graphs") && filePath.endsWith("_dependency_graph.json")), repo, home);
    await assert.rejects(() => failingEmpty.generate({ cwd: repo, output: emptyDocs, language: "es", layout: "flat" }), /injected disk failure/);
    const emptyMetadata = JSON.parse(fs.readFileSync(path.join(emptyDocs, "metadata.json"), "utf8"));
    assert.deepEqual(emptyMetadata.generation_info, { language: "Spanish", layout: "flat" });
    assert.equal(emptyMetadata.usage.incomplete, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
