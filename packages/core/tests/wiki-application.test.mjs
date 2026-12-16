import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import {
  ClusterBatchCache,
  deleteClusteringBatchCache,
  batchEntryKey,
  clusterBatchFits,
  clusterModules,
  clusteringBatchCachePath,
  clusteringCacheScope,
  clusteringRequestFingerprint,
  coalesceSmallModules,
  formatPotentialCoreComponents,
  generateDocumentation,
  generateHtmlViewer,
  generateTechDocs,
  graphFilePaths,
  listGraphFiles,
  normalizeRepoUrl,
  partitionLeafNodesByStructure,
  parseGroupedComponents,
  parseGroupedModules,
  pruneSupersededGraphs,
  saveGraph,
  loadGraph,
  snapshotOldGraph,
  structuralFallback,
  superGroupModules,
  validateModuleFileCoverage,
  MARKER_FILENAME,
  INDEX_FILENAME,
} from "@well-architected/core";
import { NodeFileStore, SystemClock } from "@well-architected/core/node";

const store = new NodeFileStore();
const clock = new SystemClock();

function tempDir(prefix = "wiki-app-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeRel(root, rel, text = "# page\n") {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
  return full;
}

function comp(id, options = {}) {
  const relative = id.split("::")[0];
  const name = id.split("::")[1] ?? id;
  return {
    id,
    name,
    component_type: "function",
    node_type: "function",
    file_path: relative,
    relative_path: relative,
    depends_on: [],
    source_code: "x".repeat(400),
    start_line: 1,
    end_line: 2,
    language: "python",
    ...options,
  };
}

function baseClusterConfig(overrides = {}) {
  return {
    docs_dir: "",
    cluster_batch_cache: true,
    max_leaf_nodes_per_cluster: 100,
    min_modules_for_super_grouping: 3,
    min_token_per_module: 50,
    max_token_per_module: 200,
    max_token_per_leaf_module: 100,
    max_depth: 2,
    max_tokens: 4096,
    main_model: "m",
    cluster_model: null,
    provider: "offline",
    llm_base_url: "",
    azure_deployment: "",
    api_version: "",
    aws_region: "",
    google_project: "",
    google_location: "",
    ...overrides,
  };
}

function wikiOptions(overrides = {}) {
  return {
    repo_path: "",
    output_dir: "",
    use_gitignore: true,
    artifacts_enabled: false,
    artifact_token_budget: 1,
    with_prose: false,
    layout: "hierarchical",
    max_tokens: 2048,
    min_token_per_module: 1,
    max_token_per_module: 100,
    max_token_per_leaf_module: 100,
    max_depth: 2,
    request_limit: 10,
    agent_retries: 1,
    prompt_caching: true,
    update: false,
    ...overrides,
  };
}

test("leaf partition by structure respects node count and token budgets", () => {
  const components = {};
  for (const dir of ["alpha", "beta"]) {
    for (let i = 0; i < 4; i += 1) {
      const id = `${dir}/f${i}.py::f${i}`;
      components[id] = comp(id, { source_code: "x".repeat(40) });
    }
  }
  const ids = Object.keys(components);
  const fitsLimit = (max) => (batch) => batch.length <= max;
  assert.deepEqual(partitionLeafNodesByStructure(ids, components, fitsLimit(100)), [[...ids].sort()]);
  assert.deepEqual(partitionLeafNodesByStructure([ids[0], "missing::X"], components, fitsLimit(100)), [[ids[0]]]);
  const batches = partitionLeafNodesByStructure(ids, components, fitsLimit(4));
  assert.equal(batches.length, 2);
  assert.deepEqual(batches.map((batch) => batch.length), [4, 4]);
  assert.ok(batches[0].every((id) => id.startsWith("alpha/")));
  assert.ok(batches[1].every((id) => id.startsWith("beta/")));
  const chunked = partitionLeafNodesByStructure(ids, components, fitsLimit(3));
  assert.ok(chunked.every((batch) => batch.length <= 3));
  assert.deepEqual(new Set(chunked.flat()), new Set(ids));
  const deterministic = partitionLeafNodesByStructure(ids, components, fitsLimit(3));
  assert.deepEqual(deterministic, chunked);

  // Recurses into oversized directories and chunks a single unsplittable file.
  const deep = {};
  for (let i = 0; i < 6; i += 1) deep[`alpha/sub/a${i}.py::a${i}`] = comp(`alpha/sub/a${i}.py::a${i}`);
  for (let i = 0; i < 6; i += 1) deep[`alpha/sub/b${i}.py::b${i}`] = comp(`alpha/sub/b${i}.py::b${i}`);
  const deepBatches = partitionLeafNodesByStructure(Object.keys(deep), deep, fitsLimit(3));
  assert.ok(deepBatches.every((batch) => batch.length <= 3));
  assert.equal(new Set(deepBatches.flat()).size, 12);

  const config = baseClusterConfig({ max_tokens: 4096, max_leaf_nodes_per_cluster: 2 });
  assert.equal(clusterBatchFits(["a/b.py::X"], config), true);
  assert.equal(clusterBatchFits(["a/b.py::X", "a/c.py::Y", "a/d.py::Z"], config), false);
  const tight = baseClusterConfig({ max_tokens: 1, max_leaf_nodes_per_cluster: 600 });
  assert.equal(clusterBatchFits(["dir/" + "verylongsegment".repeat(400) + "x.py::C0", "dir/" + "verylongsegment".repeat(400) + "y.py::C1"], tight), false);

  const formatted = formatPotentialCoreComponents(ids, components);
  assert.ok(formatted.idsOnly.includes("# alpha/f0.py"));
  assert.ok(formatted.withCode.includes("x".repeat(40)));
  const strategic = { "Artifact::A": comp("Artifact::A", { component_type: "artifact", artifact_class: "config" }) };
  assert.ok(formatPotentialCoreComponents(["Artifact::A"], strategic).idsOnly.includes("(artifact: config)"));
});

test("clustering uses structural fallback for malformed or missing responses", async () => {
  const components = {};
  for (const dir of ["alpha", "beta"]) {
    for (let i = 0; i < 2; i += 1) {
      const id = `${dir}/f${i}.py::f${i}`;
      components[id] = comp(id);
    }
  }
  const ids = Object.keys(components);
  const cfg = baseClusterConfig({ min_token_per_module: 20, max_token_per_module: 150, max_token_per_leaf_module: 100 });
  let calls = 0;
  const tree = await clusterModules(ids, components, cfg, {
    repo_path: "/repo",
    completer: async () => {
      calls += 1;
      return "no tags here";
    },
  });
  assert.ok(calls >= 1);
  assert.ok(Object.keys(tree).length >= 2);
  assert.deepEqual(new Set(Object.values(tree).flatMap((node) => node.components)), new Set(ids));
  validateModuleFileCoverage(tree, components);

  // Below threshold never calls the model and yields whole-repository mode.
  let smallCalls = 0;
  const small = await clusterModules(ids, components, baseClusterConfig({ min_token_per_module: 1000, max_token_per_module: 5000 }), {
    repo_path: "/repo",
    completer: async () => { smallCalls += 1; return null; },
  });
  assert.deepEqual(small, {});
  assert.equal(smallCalls, 0);
  assert.equal(parseGroupedComponents("no tags"), null);
  assert.equal(parseGroupedComponents("<GROUPED_COMPONENTS>[1]</GROUPED_COMPONENTS>"), null);
  assert.deepEqual(parseGroupedComponents('<GROUPED_COMPONENTS>{"A":{"components":["x"]}}</GROUPED_COMPONENTS>'), { A: { components: ["x"] } });

  const fb = structuralFallback(ids, components, 150, 20);
  assert.ok(Object.keys(fb).length >= 2);
});

test("clustering batches, caching and resume across runs; cache disabled writes nothing", async () => {
  const tmp = tempDir("wiki-cluster-");
  try {
    const components = {};
    for (const dir of ["alpha", "beta"]) {
      for (let i = 0; i < 2; i += 1) {
        const id = `${dir}/f${i}.py::f${i}`;
        components[id] = comp(id);
      }
    }
    const ids = Object.keys(components);
    const cfg = baseClusterConfig({
      docs_dir: tmp,
      max_leaf_nodes_per_cluster: 2,
      min_token_per_module: 50,
      max_token_per_module: 200,
      max_token_per_leaf_module: 100,
    });
    const batches = partitionLeafNodesByStructure(ids, components, (batch) => clusterBatchFits(batch, cfg));
    assert.equal(batches.length, 2);
    let calls = [];
    const tree1 = await clusterModules(ids, components, cfg, {
      files: store,
      repo_path: "/repo",
      completer: async (prompt) => {
        calls.push(prompt);
        if (calls.length === 1) return '<GROUPED_COMPONENTS>{"Alpha":{"path":"alpha","components":["alpha/f0.py::f0","alpha/f1.py::f1"]}}</GROUPED_COMPONENTS>';
        return null;
      },
    });
    assert.equal(calls.length, 2);
    assert.ok(Object.hasOwn(tree1, "Alpha"));
    assert.ok(Object.keys(tree1).length >= 2);
    assert.deepEqual(new Set(Object.values(tree1).flatMap((node) => node.components)), new Set(ids));
    assert.ok(fs.existsSync(clusteringBatchCachePath(tmp)));

    // Second run resumes the successful first batch from cache and completes the failed one.
    calls = [];
    const tree2 = await clusterModules(ids, components, cfg, {
      files: store,
      repo_path: "/repo",
      completer: async (prompt) => {
        calls.push(prompt);
        return '<GROUPED_COMPONENTS>{"Beta":{"path":"beta","components":["beta/f0.py::f0","beta/f1.py::f1"]}}</GROUPED_COMPONENTS>';
      },
    });
    assert.equal(calls.length, 1);
    assert.deepEqual(new Set(Object.keys(tree2)), new Set(["Alpha", "Beta"]));
    validateModuleFileCoverage(tree2, components);

    // Disabled cache never writes.
    const disabledDir = tempDir("wiki-cluster-disabled-");
    try {
      const disabled = baseClusterConfig({ ...cfg, docs_dir: disabledDir, cluster_batch_cache: false });
      await clusterModules(ids, components, disabled, { files: store, repo_path: "/repo", completer: async () => null });
      assert.equal(fs.existsSync(clusteringBatchCachePath(disabledDir)), false);
    } finally {
      fs.rmSync(disabledDir, { recursive: true, force: true });
    }

    // Full cache cleanup.
    await deleteClusteringBatchCache(store, tmp);
    assert.equal(fs.existsSync(clusteringBatchCachePath(tmp)), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("ClusterBatchCache validation, fingerprints and scoped cleanup", async () => {
  const tmp = tempDir("wiki-batch-cache-");
  try {
    const components = { "a.py::A": comp("a.py::A"), "b.py::B": comp("b.py::B") };
    const partial = { A: { path: "a", components: ["a.py::A"], children: {} } };
    const cache = new ClusterBatchCache(store, tmp);
    await cache.load();
    assert.equal(cache.entryCount(), 0);
    const scope = clusteringCacheScope([]);
    assert.equal(scope, "__root__");
    assert.equal(clusteringCacheScope(["core", "auth"]), "core/auth");
    const fingerprint = clusteringRequestFingerprint("/repo", {}, "prompt", baseClusterConfig());
    assert.equal(clusteringRequestFingerprint("/repo", {}, "prompt", baseClusterConfig()), fingerprint);
    assert.notEqual(clusteringRequestFingerprint("/other", {}, "prompt", baseClusterConfig()), fingerprint);
    assert.notEqual(clusteringRequestFingerprint("/repo", {}, "different", baseClusterConfig()), fingerprint);
    assert.notEqual(clusteringRequestFingerprint("/repo", {}, "prompt", baseClusterConfig({ main_model: "other" })), fingerprint);
    assert.ok(!fingerprint.includes("prompt"));

    await cache.store(scope, 1, Object.keys(components), partial, fingerprint);
    assert.equal(cache.entryCount(), 1);
    assert.equal(cache.scopeEntryCount("__root__"), 1);
    const found = cache.lookup(scope, 1, Object.keys(components).reverse(), fingerprint);
    assert.deepEqual(found, partial);
    found.A.components.push("mutated");
    assert.deepEqual(cache.lookup(scope, 1, Object.keys(components), fingerprint).A.components, ["a.py::A"]);
    assert.equal(cache.lookup(scope, 2, Object.keys(components), fingerprint), null);
    assert.equal(cache.lookup(scope, 1, Object.keys(components), "different"), null);
    assert.equal(cache.lookup(scope, 1, ["a.py::A"], fingerprint), null);

    const nested = { A: { path: "a", components: ["a.py::A"], children: {} } };
    await cache.store("core/auth", 1, ["a.py::A"], nested, fingerprint);
    await cache.store("core/api", 1, ["b.py::B"], { B: { path: "b", components: ["b.py::B"], children: {} } }, fingerprint);
    assert.equal(cache.entryCount(), 3);
    await deleteClusteringBatchCache(store, tmp, ["core/auth"]);
    const reloaded = new ClusterBatchCache(store, tmp);
    await reloaded.load();
    assert.equal(reloaded.entryCount(), 2);
    assert.equal(reloaded.scopeEntryCount("core"), 0);
    assert.equal(reloaded.scopeEntryCount("core/api"), 1);
    await deleteClusteringBatchCache(store, tmp, []);
    assert.equal(reloaded.entryCount(), 2);

    // Corrupt/invalid entries are ignored, old cache versions are a miss.
    await deleteClusteringBatchCache(store, tmp);
    const cachePath = clusteringBatchCachePath(tmp);
    const extraCache = new ClusterBatchCache(store, tmp);
    await extraCache.load();
    await extraCache.store("__root__", 1, ["b.py::B"], { B: { path: "b", components: ["b.py::B"], children: {} } }, "x");
    const raw = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    raw.entries.invalid = { scope: "__root__", request_fingerprint: "x", batch_index: 2, node_ids: ["a.py::A"], partial_tree: { bad: { components: ["ghost"] } } };
    raw.entries.wrongFingerprint = { scope: "__root__", request_fingerprint: "", batch_index: 3, node_ids: ["a.py::A"], partial_tree: { A: { components: ["a.py::A"] } } };
    fs.writeFileSync(cachePath, JSON.stringify(raw));
    const filtered = new ClusterBatchCache(store, tmp);
    await filtered.load();
    assert.equal(filtered.entryCount(), 1);
    assert.equal(filtered.lookup("__root__", 1, ["b.py::B"], "x")?.B.components[0], "b.py::B");
    assert.equal(filtered.lookup("__root__", 1, ["a.py::A"], "x"), null);
    fs.writeFileSync(cachePath, JSON.stringify({ version: 1, entries: raw.entries }));
    const stale = new ClusterBatchCache(store, tmp);
    await stale.load();
    assert.equal(stale.entryCount(), 0);
    fs.writeFileSync(cachePath, "{ not json");
    const broken = new ClusterBatchCache(store, tmp);
    await broken.load();
    assert.equal(broken.entryCount(), 0);
    assert.equal(batchEntryKey("__root__", 1, ["b", "a"], "fp"), batchEntryKey("__root__", 1, ["a", "b"], "fp"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("super grouping merges modules and ignores invalid answers", async () => {
  const tree = {
    auth: { path: "src/auth", components: ["a::A"], children: {} },
    session: { path: "src/auth/session", components: ["a::S"], children: {} },
    billing: { path: "src/billing", components: ["b::B"], children: {} },
    search: { path: "src/search", components: ["c::C"], children: {} },
  };
  assert.equal(await superGroupModules(tree, baseClusterConfig(), async () => null), tree);
  assert.equal(await superGroupModules(tree, baseClusterConfig(), async () => "garbage"), tree);
  assert.equal(parseGroupedModules("bad"), null);
  const grouped = await superGroupModules(tree, baseClusterConfig(), async () =>
    '<GROUPED_MODULES>{"Identity":{"modules":["auth","session"]},"Other":{"modules":["billing","search"]}}</GROUPED_MODULES>');
  assert.deepEqual(Object.keys(grouped).sort(), ["Identity", "Other"]);
  assert.deepEqual(Object.keys(grouped.Identity.children).sort(), ["auth", "session"]);
  assert.deepEqual(grouped.Identity.components.sort(), ["a::A", "a::S"]);
  // Single group or no reduction keeps tree unchanged.
  const noReduction = await superGroupModules(tree, baseClusterConfig(), async () =>
    '<GROUPED_MODULES>{"All":{"modules":["auth","session","billing","search"]}}</GROUPED_MODULES>');
  assert.equal(noReduction, tree);
  assert.equal(await superGroupModules(tree, baseClusterConfig({ min_modules_for_super_grouping: 10 }), async () => "x"), tree);
});

test("graph store snapshots renamed checkouts, prunes superseded graphs and round-trips nodes", async () => {
  const tmp = tempDir("wiki-graphstore-");
  try {
    const dir = path.join(tmp, "dependency_graphs");
    fs.mkdirSync(dir, { recursive: true });
    const older = path.join(dir, "rq3_svelte_anchor_dependency_graph.json");
    fs.writeFileSync(older, JSON.stringify({ a: 1 }));
    const newer = path.join(dir, "rq3_svelte_w1_dependency_graph.json");
    fs.writeFileSync(newer, JSON.stringify({ rev: "w1" }));
    fs.utimesSync(older, new Date(1000), new Date(1000));
    fs.utimesSync(newer, new Date(200000), new Date(200000));
    const prev = await snapshotOldGraph(store, dir, "/repos/rq3-svelte-w2");
    assert.ok(prev.endsWith("rq3_svelte_w2_dependency_graph.prev.json"));
    assert.deepEqual(JSON.parse(fs.readFileSync(prev, "utf8")), { rev: "w1" });
    assert.deepEqual(await listGraphFiles(store, dir), [older, newer].sort());

    // Prev snapshots are not candidates.
    const single = path.join(tmp, "single");
    fs.mkdirSync(single);
    const only = graphFilePaths("/repos/w1", single).current;
    await saveGraph(store, { "a.py::A": comp("a.py::A", { depends_on: ["b.py::B"] }), "b.py::B": comp("b.py::B") }, only);
    fs.writeFileSync(graphFilePaths("/repos/w1", single).previous, JSON.stringify({ stale: 1 }));
    assert.equal((await listGraphFiles(store, single)).length, 1);
    const snap = await snapshotOldGraph(store, single, "/repos/w2");
    assert.ok(snap.endsWith("w2_dependency_graph.prev.json"));
    const loaded = await loadGraph(store, snap);
    assert.deepEqual(loaded["a.py::A"].depends_on, ["b.py::B"]);

    const keep = graphFilePaths("/repos/w2", single).current;
    fs.writeFileSync(keep, "{}");
    const removed = await pruneSupersededGraphs(store, single, keep);
    assert.equal(removed.length, 1);
    assert.equal(path.basename(removed[0]), "w1_dependency_graph.json");
    assert.deepEqual(fs.readdirSync(single).sort(), ["w1_dependency_graph.prev.json", "w2_dependency_graph.json", "w2_dependency_graph.prev.json"]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

const TECH_TREE = {
  auth: {
    components: ["src/auth.py::Auth", "src/auth.py::login"],
    children: { login: { components: ["src/login.py::LoginForm"], children: {} } },
  },
  billing: { components: ["src/billing.py"], children: {} },
};
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const REPO = "https://github.com/acme/shop";

function makeTechDocs(root, flat = false) {
  const docs = path.join(root, "docs");
  const loginRel = flat ? "login.md" : "auth/login.md";
  const toOverview = flat ? "overview.md" : "../overview.md";
  writeRel(docs, "overview.md", "# Shop\n\n**Shop** sells things. See [auth](auth.md) and [billing](billing.md).\n\n```mermaid\ngraph TD\n  A-->B\n```\n\n![diagram](arch.png)\n");
  writeRel(docs, "auth.md", `# Authentication\n\n- a bullet\n\nHandles users. Sub-page: [login](${loginRel}).\nBack to [overview](overview.md).\n`);
  writeRel(docs, loginRel, `# Login\n\nThe login form. [Overview](${toOverview})\n`);
  writeRel(docs, "billing.md", "# Billing\n\nCharges cards.\n");
  writeRel(docs, "module_tree.json", JSON.stringify(TECH_TREE));
  writeRel(docs, "metadata.json", JSON.stringify({
    generation_info: {
      timestamp: "2026-11-01T10:00:00+00:00",
      main_model: "test-model",
      repo_path: path.join(root, "shop"),
      commit_id: COMMIT,
      layout: flat ? "flat" : "hierarchical",
    },
  }));
  writeRel(docs, "temp/dependency_graphs/g.json", "{}");
  fs.writeFileSync(path.join(docs, "arch.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const pythonModules = {
    "src/auth.py::Auth": comp("src/auth.py::Auth", { component_type: "class" }),
    "src/auth.py::login": comp("src/auth.py::login"),
    "src/login.py::LoginForm": comp("src/login.py::LoginForm", { component_type: "class" }),
    "src/billing.py": comp("src/billing.py"),
  };
  return { docs, components: pythonModules };
}

test("TechDocs export writes mkdocs project, provenance, links, assets and guards", async () => {
  const tmp = tempDir("wiki-techdocs-");
  try {
    const { docs, components } = makeTechDocs(tmp);
    const out = path.join(tmp, "techdocs");
    const result = await generateTechDocs(store, { docsDir: docs, outDir: out, repoUrl: `${REPO}.git`, tree: TECH_TREE, components });
    assert.equal(result.pages, 4);
    assert.equal(result.commit, COMMIT);
    const mkdocsRaw = fs.readFileSync(path.join(out, "mkdocs.yml"), "utf8");
    assert.ok(mkdocsRaw.includes("techdocs-core"));
    assert.ok(mkdocsRaw.includes("pymdownx.superfences"));
    assert.ok(mkdocsRaw.includes("!!python/name:pymdownx.superfences.fence_code_format"));
    const config = parseYaml(mkdocsRaw);
    assert.deepEqual(config.plugins, ["techdocs-core"]);
    assert.equal(config.docs_dir, "docs");
    assert.equal(config.site_name, "shop");
    assert.equal(config.repo_url, REPO);
    assert.deepEqual(config.nav, [
      { Shop: "index.md" },
      { Authentication: [{ Authentication: "auth.md" }, { Login: "auth/login.md" }] },
      { Billing: "billing.md" },
    ]);
    assert.equal(config.edit_uri, "");
    const outDocs = path.join(out, "docs");
    assert.ok(fs.existsSync(path.join(outDocs, INDEX_FILENAME)));
    assert.equal(fs.existsSync(path.join(outDocs, "overview.md")), false);
    assert.equal(fs.readFileSync(path.join(outDocs, "arch.png"), "latin1"), Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("latin1"));
    for (const hidden of ["module_tree.json", "metadata.json", "temp"]) assert.equal(fs.existsSync(path.join(outDocs, hidden)), false);
    assert.ok(fs.existsSync(path.join(outDocs, MARKER_FILENAME)));
    assert.ok(fs.readFileSync(path.join(outDocs, "auth/login.md"), "utf8").includes("[Overview](../index.md)"));
    const auth = fs.readFileSync(path.join(outDocs, "auth.md"), "utf8");
    assert.ok(auth.startsWith("---\ntitle: Authentication\ndescription: 'Handles users. Sub-page: Login."));
    assert.ok(auth.includes("[Shop](index.md)"));
    assert.ok(auth.includes("[Login](auth/login.md)"));
    assert.ok(auth.includes(`[\`${COMMIT.slice(0, 8)}\`](${REPO}/commit/${COMMIT})`));
    assert.ok(auth.includes("on 2026-11-01 with `test-model`"));
    assert.ok(auth.includes('??? abstract "Documented components (2)"'));
    assert.ok(auth.includes(`[\`login\`](${REPO}/blob/${COMMIT}/src/auth.py) — \`src/auth.py\``));
    const billing = fs.readFileSync(path.join(outDocs, "billing.md"), "utf8");
    assert.ok(billing.includes(`[\`billing.py\`](${REPO}/blob/${COMMIT}/src/billing.py)`));
    assert.equal(fs.readFileSync(path.join(outDocs, "index.md"), "utf8").includes("Documented components"), false);
    assert.ok(fs.readFileSync(path.join(docs, "overview.md"), "utf8").startsWith("# Shop"));
    assert.ok(mkdocsRaw.includes("repo_url: https://github.com/acme/shop"));

    // Source URL template override.
    const out2 = path.join(tmp, "techdocs2");
    await generateTechDocs(store, { docsDir: docs, outDir: out2, repoUrl: REPO, sourceUrlTemplate: "{repo}/raw/{ref}/{path}", tree: TECH_TREE, components });
    const auth2 = fs.readFileSync(path.join(out2, "docs/auth.md"), "utf8");
    assert.ok(auth2.includes(`(${REPO}/commit/${COMMIT})`));
    assert.ok(auth2.includes(`${REPO}/raw/${COMMIT}/src/auth.py`));

    // Flat layout export.
    const flatRoot = tempDir("wiki-techdocs-flat-");
    try {
      const flat = makeTechDocs(flatRoot, true);
      const flatOut = path.join(flatRoot, "techdocs");
      const flatResult = await generateTechDocs(store, { docsDir: flat.docs, outDir: flatOut, tree: TECH_TREE, components: flat.components });
      assert.equal(flatResult.pages, 4);
      const flatConfig = parseYaml(fs.readFileSync(path.join(flatOut, "mkdocs.yml"), "utf8"));
      assert.equal(flatConfig.repo_url, undefined);
      assert.deepEqual(flatConfig.nav[1], { Authentication: [{ Authentication: "auth.md" }, { Login: "login.md" }] });
      assert.ok(fs.readFileSync(path.join(flatOut, "docs", "login.md"), "utf8").includes("[Overview](index.md)"));
      assert.ok(fs.readFileSync(path.join(flatOut, "docs", "login.md"), "utf8").includes("- `LoginForm` — `src/login.py`"));
      assert.ok(fs.readFileSync(path.join(flatOut, "docs", "auth.md"), "utf8").includes("- `Auth` — `src/auth.py`"));

      // Extra page outside the tree is added to nav; rerun removes stale pages.
      writeRel(flat.docs, "extra.md", "# Extra\n\nNot in the tree.\n");
      const extraOut = path.join(flatRoot, "extra-techdocs");
      await generateTechDocs(store, { docsDir: flat.docs, outDir: extraOut, tree: TECH_TREE, components: flat.components });
      const extraConfig = parseYaml(fs.readFileSync(path.join(extraOut, "mkdocs.yml"), "utf8"));
      assert.deepEqual(extraConfig.nav[extraConfig.nav.length - 1], { Extra: "extra.md" });

      fs.rmSync(path.join(flat.docs, "billing.md"));
      await generateTechDocs(store, { docsDir: flat.docs, outDir: flatOut, tree: TECH_TREE, components: flat.components });
      assert.equal(fs.existsSync(path.join(flatOut, "docs", "billing.md")), false);
      assert.equal(fs.existsSync(path.join(flatOut, "docs", "docs")), false);
      assert.ok(fs.existsSync(path.join(flatOut, "docs", MARKER_FILENAME)));

      // Foreign output folder refuses and stays intact.
      const foreign = path.join(flatRoot, "foreign");
      writeRel(foreign, "docs/handwritten.md", "# Mine\n");
      await assert.rejects(() => generateTechDocs(store, { docsDir: flat.docs, outDir: foreign, tree: TECH_TREE, components: flat.components }), /not generated by CodeWiki/);
      assert.ok(fs.existsSync(path.join(foreign, "docs/handwritten.md")));

      // Overlapping docs/output is rejected (including via symlink); empty docs folder is rejected.
      await assert.rejects(() => generateTechDocs(store, { docsDir: flat.docs, outDir: path.join(flat.docs, "sub") }), /must be outside/);
      const docsAlias = path.join(flatRoot, "docs-alias");
      fs.symlinkSync(flat.docs, docsAlias, "dir");
      await assert.rejects(() => generateTechDocs(store, { docsDir: flat.docs, outDir: docsAlias }), /must be outside/);
      const empty = path.join(flatRoot, "empty-docs");
      fs.mkdirSync(empty);
      await assert.rejects(() => generateTechDocs(store, { docsDir: empty, outDir: path.join(flatRoot, "empty-out") }), /No CodeWiki pages/);
      assert.equal(fs.existsSync(path.join(flatRoot, "empty-out")), false);
    } finally {
      fs.rmSync(flatRoot, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("normalizeRepoUrl canonicalizes common git remote forms", () => {
  assert.equal(normalizeRepoUrl("git@github.com:acme/shop.git"), "https://github.com/acme/shop");
  assert.equal(normalizeRepoUrl("ssh://git@gitlab.example.com:2222/team/shop.git"), "https://gitlab.example.com/team/shop");
  assert.equal(normalizeRepoUrl("https://user:token@github.com/acme/shop.git"), "https://github.com/acme/shop");
  assert.equal(normalizeRepoUrl("https://github.com/acme/shop/"), "https://github.com/acme/shop");
  assert.equal(normalizeRepoUrl("/srv/git/shop.git"), undefined);
  assert.equal(normalizeRepoUrl(null), undefined);
});

test("HTML viewer embeds module paths, titles, metadata and repository URL", async () => {
  const tmp = tempDir("wiki-viewer-");
  try {
    const docs = path.join(tmp, "docs");
    writeRel(docs, "overview.md", "# Shop\n\nOverview body.\n");
    writeRel(docs, "auth/login.md", "# Login\n\nLogin body.\n");
    writeRel(docs, "module_tree.json", JSON.stringify({
      auth: { components: [], children: { login: { components: [], children: {} } } },
    }));
    writeRel(docs, "metadata.json", JSON.stringify({
      generation_info: { language: "Japanese", main_model: "m", timestamp: "2026-11-01T00:00:00Z", commit_id: COMMIT },
      statistics: { total_components: 3, max_depth: 2 },
    }));
    const output = await generateHtmlViewer(store, { docsDir: docs, title: "Shop Wiki", repositoryUrl: REPO, config: { theme: "dark" } });
    assert.equal(output, path.join(docs, "index.html"));
    const html = fs.readFileSync(output, "utf8");
    assert.ok(html.includes('lang="ja"'));
    assert.ok(html.includes('"login":"auth/login.md"'));
    assert.ok(html.includes('"overview":"overview.md"'));
    assert.ok(html.includes("Shop Wiki"));
    assert.ok(html.includes(REPO));
    assert.ok(html.includes("Model:"));
    assert.ok(html.includes('"theme":"dark"'));
    assert.equal(html.includes("{{DOC_PATHS_JSON}}"), false);
    const nested = await generateHtmlViewer(store, { docsDir: docs, outputPath: path.join(tmp, "site", "index.html"), title: "Nested" });
    const nestedHtml = fs.readFileSync(nested, "utf8");
    assert.ok(nestedHtml.includes("DOCS_BASE_PATH"));
    assert.ok(fs.existsSync(path.join(tmp, "site", "index.html")));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("deterministic generation writes nested pages, reuses valid pages and supports LLM retries", async () => {
  const tmp = tempDir("wiki-generation-");
  try {
    const components = {
      "a/x.py::X": comp("a/x.py::X", { source_code: "def x():\n    return y()\n", depends_on: ["a/y.py::Y"] }),
      "a/y.py::Y": comp("a/y.py::Y", { source_code: "def y():\n    return 1\n" }),
      "b/z.py::Z": comp("b/z.py::Z"),
    };
    const tree = {
      core: {
        path: "a",
        components: ["a/x.py::X", "a/y.py::Y"],
        children: { modules: { path: "a", components: ["a/x.py::X", "a/y.py::Y"], children: {} } },
      },
      beta: { path: "b", components: ["b/z.py::Z"], children: {} },
    };
    const dir = path.join(tmp, "docs");
    const result = await generateDocumentation({
      files: store,
      clock,
      repoName: "demo",
      docsDir: dir,
      layout: "hierarchical",
      options: wikiOptions({ repo_path: tmp, output_dir: dir }),
      components,
      leafNodes: ["a/x.py::X", "a/y.py::Y", "b/z.py::Z"],
      tree,
    });
    assert.deepEqual(result.files.sort(), ["beta.md", "core.md", "core/modules.md", "overview.md"]);
    for (const rel of ["core/modules.md", "core.md", "beta.md", "overview.md"]) {
      const text = fs.readFileSync(path.join(dir, rel), "utf8");
      assert.ok(text.includes("```mermaid"), rel);
      assert.ok(text.includes("# "), rel);
    }
    assert.ok(fs.readFileSync(path.join(dir, "core/modules.md"), "utf8").includes("N0 --> N1"));
    const parent = fs.readFileSync(path.join(dir, "core.md"), "utf8");
    assert.ok(parent.includes("[modules](core/modules.md)"));
    const overview = fs.readFileSync(path.join(dir, "overview.md"), "utf8");
    assert.ok(overview.includes("[core](core.md)"));
    assert.ok(overview.includes("[beta](beta.md)"));
    assert.ok(fs.existsSync(path.join(dir, "temp/reference_index.json")));

    // Valid existing pages are reused without overwriting.
    fs.writeFileSync(path.join(dir, "beta.md"), "# beta\n\nCustom retained page with enough prose.\n\n```mermaid\ngraph TD\n  A-->B\n```\n");
    const reused = await generateDocumentation({
      files: store,
      clock,
      repoName: "demo",
      docsDir: dir,
      layout: "hierarchical",
      options: wikiOptions({ repo_path: tmp, output_dir: dir }),
      components,
      leafNodes: ["a/x.py::X", "a/y.py::Y", "b/z.py::Z"],
      tree,
    });
    assert.ok(reused.files.includes("beta.md"));
    assert.ok(fs.readFileSync(path.join(dir, "beta.md"), "utf8").includes("Custom retained page"));

    // Invalid existing page is regenerated, and LLM retry recovers from invalid output.
    fs.writeFileSync(path.join(dir, "beta.md"), "Invalid page without a heading");
    let calls = 0;
    const llm = {
      provider: "fake",
      model: "fake-model",
      complete: async () => {
        calls += 1;
        if (calls === 1) return "no heading here";
        return "<OVERVIEW># beta\n\nLLM generated documentation body.\n\n```mermaid\ngraph TD\n  A[\"ok\"] --> B[\"ok\"]\n```\n</OVERVIEW>";
      },
    };
    const retried = await generateDocumentation({
      files: store,
      clock,
      repoName: "demo",
      docsDir: dir,
      layout: "hierarchical",
      options: wikiOptions({ repo_path: tmp, output_dir: dir }),
      components,
      leafNodes: ["a/x.py::X", "a/y.py::Y", "b/z.py::Z"],
      tree,
      llm,
    });
    assert.equal(calls >= 2, true);
    assert.ok(retried.files.includes("beta.md"));
    assert.ok(fs.readFileSync(path.join(dir, "beta.md"), "utf8").includes("LLM generated documentation body"));

    // Whole-repository mode (empty tree) renders overview with all components.
    const wholeDir = path.join(tmp, "whole");
    const whole = await generateDocumentation({
      files: store,
      clock,
      repoName: "demo",
      docsDir: wholeDir,
      layout: "flat",
      options: wikiOptions({ repo_path: tmp, output_dir: wholeDir, layout: "flat" }),
      components,
      leafNodes: Object.keys(components),
      tree: {},
    });
    assert.deepEqual(whole.files, ["overview.md"]);
    const wholeText = fs.readFileSync(path.join(wholeDir, "overview.md"), "utf8");
    assert.ok(wholeText.includes("# demo"));
    assert.ok(wholeText.includes("`a/x.py::X`"));
    assert.ok(wholeText.includes("`b/z.py::Z`"));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(wholeDir, "module_tree.json"), "utf8")), {});

    // Invalid Mermaid fallback repairs while persisting valid content.
    const repaired = await generateDocumentation({
      files: store,
      clock,
      repoName: "demo",
      docsDir: path.join(tmp, "repaired"),
      layout: "flat",
      options: wikiOptions({ repo_path: tmp, output_dir: path.join(tmp, "repaired") }),
      components,
      leafNodes: Object.keys(components),
      tree: {},
      llm: {
        provider: "fake",
        model: "fake-model",
        complete: async () => '<OVERVIEW># demo\n\nBody prose.\n\n```mermaid\ngraph TD\n  A[bad (label)]\n```\n</OVERVIEW>',
      },
    });
    assert.ok(repaired.files.includes("overview.md"));
    const repairedText = fs.readFileSync(path.join(tmp, "repaired", "overview.md"), "utf8");
    assert.ok(repairedText.includes("Body prose."));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
