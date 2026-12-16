import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ARTIFACT_MODULE_NAME,
  LAYOUTS,
  MERMAID_GUIDELINES,
  RESERVED_STEMS,
  analyzeArtifacts,
  buildGraphFromComponents,
  buildWikiGraph,
  canSplitModule,
  classifyArtifact,
  coalesceSmallModules,
  collectModuleIds,
  collectModuleTreeComponentIds,
  collectModuleTreeNames,
  commonPath,
  completeFileCandidates,
  computeValidLeafTypes,
  copyTree,
  dedupeModuleTreeNames,
  detectCycles,
  diffChangedIds,
  diffCounts,
  diffGraphs,
  docRelpaths,
  docsLayout,
  ensureArtifactModule,
  extractMermaidBlocks,
  fileTokenCounts,
  filterLeafNodes,
  findDoc,
  findMissingModuleDocs,
  formatOverviewPrompt,
  formatSystemPrompt,
  formatUserPrompt,
  getLeafNodes,
  getModuleTokenCount,
  insertLeaf,
  iterTreePaths,
  languageForPath,
  languageTag,
  listDocFiles,
  loadModuleTree,
  maskLeanSource,
  moduleDocFile,
  moduleDocRelpath,
  moduleFileOwners,
  normalizeLanguage,
  normalizeLayout,
  normalizeModulePartition,
  normalizeSubModuleSpecs,
  organizeDocs,
  pageTitleFromMarkdown,
  planSubModuleSpecs,
  quoteFlowchartLabels,
  readLayout,
  renderTreeOutline,
  resolveUniqueName,
  resolveUpdateLanguage,
  rewritePageLinks,
  sanitizeModuleName,
  skippedReport,
  topologicalSort,
  validateMermaidContent,
  validateModuleFileCoverage,
  virtualWholeRepoTree,
} from "@well-architected/core";
import { NodeFileStore } from "@well-architected/core/node";

const TREE = {
  auth: {
    components: ["a.py::A"],
    children: {
      login: { components: ["a.py::login"], children: {} },
      session: {
        components: ["a.py::S"],
        children: { store: { components: ["a.py::store"], children: {} } },
      },
    },
  },
  billing: { components: ["b.py::B"], children: {} },
};

function node(id, overrides = {}) {
  const [file, name = id] = id.split("::");
  return {
    id,
    name,
    component_type: "function",
    node_type: "function",
    file_path: file,
    relative_path: file,
    depends_on: [],
    source_code: "x".repeat(40),
    start_line: 1,
    end_line: 2,
    ...overrides,
  };
}

function tempDir(prefix = "wiki-domain-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeRel(root, rel, text = "# page\n") {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
  return full;
}

test("language detection, normalization tags and update-language rules", () => {
  assert.equal(languageForPath("src/App.tsx"), "typescript");
  assert.equal(languageForPath("src/main.cpp"), "cpp");
  assert.equal(languageForPath("src/lib.rs"), "rust");
  assert.equal(languageForPath("Dockerfile"), "dockerfile");
  assert.equal(normalizeLanguage("ja"), "Japanese");
  assert.equal(normalizeLanguage("JA"), "Japanese");
  assert.equal(normalizeLanguage("zh_CN"), "Chinese (Simplified)");
  assert.equal(normalizeLanguage("Klingon"), "Klingon");
  assert.equal(normalizeLanguage("en"), null);
  assert.equal(normalizeLanguage("English"), null);
  assert.equal(languageTag("Japanese"), "ja");
  assert.equal(languageTag("zh"), "zh-CN");
  assert.equal(languageTag("Klingon"), "en");
  assert.equal(resolveUpdateLanguage("Japanese", undefined), "Japanese");
  assert.equal(resolveUpdateLanguage(null, "es", false), "Spanish");
  assert.throws(() => resolveUpdateLanguage("Japanese", "vi"), /rerun without --update/);
  assert.throws(() => resolveUpdateLanguage(null, "ja"), /English/);
});

test("artifact classifier parity table, prose, exclusions and caps", () => {
  const opts = {
    enabled: true,
    token_budget: 200_000,
    with_prose: false,
    exclude_patterns: [],
    per_file_bytes: 16_384,
    per_class_files: 40,
    per_file_units: 25,
  };
  const table = [
    [".github/workflows/ci.yml", "ci"],
    [".gitlab-ci.yml", "ci"],
    ["Dockerfile", "container"],
    ["docker/Dockerfile.erb", "container"],
    ["docker-compose.yml", "container"],
    ["docker/entrypoint.sh", "container"],
    ["package.json", "manifest"],
    ["packages/foo/package.json", "manifest"],
    ["pyproject.toml", "manifest"],
    ["setup.cfg", "manifest"],
    ["requirements-dev.txt", "manifest"],
    ["packages/deb/control", "packaging"],
    ["pkg/logstash.service", "packaging"],
    ["Makefile", "build"],
    ["BUILD.gn", "build"],
    ["rakelib/artifacts.rake", "build"],
    ["configure.ac", "build"],
    ["configure.in", "build"],
    ["Makefile.am", "build"],
    ["src/lib/Makefile.am", "build"],
    ["m4/ax_pthread.m4", "build"],
    ["acinclude.m4", "build"],
    ["aclocal.m4", null],
    ["build.zig", "build"],
    ["build.zig.zon", "manifest"],
    ["src/main.zig", null],
    ["lakefile.lean", "build"],
    ["lakefile.toml", "build"],
    ["lake-manifest.json", "manifest"],
    ["lean-toolchain", "manifest"],
    ["Geo/Point.lean", null],
    ["src/App.vue", null],
    ["pytest.ini", "test_infra"],
    ["conftest.py", "test_infra"],
    ["proto/msg.proto", "schema"],
    ["config/jvm.options", "config"],
    ["ruff.toml", "config"],
    ["deep/nested/dir/settings.yml", null],
    ["bin/run.sh", "script"],
    ["README.md", null],
    ["docs/guide.md", null],
    ["package-lock.json", null],
    [".github/ISSUE_TEMPLATE/bug.md", null],
    ["CODEOWNERS", null],
    ["src/main.py", null],
  ];
  for (const [rel, expected] of table) assert.equal(classifyArtifact(rel, 100, opts), expected, rel);

  const prose = { ...opts, with_prose: true };
  assert.equal(classifyArtifact("README.md", 10, prose), "prose");
  assert.equal(classifyArtifact("docs/guide.md", 10, prose), "prose");
  assert.equal(classifyArtifact("pkg/notes.md", 10, prose), null);
  const excluded = { ...opts, exclude_patterns: ["docker/data/*"] };
  assert.equal(classifyArtifact("docker/data/huge.yml", 10, excluded), null);
  assert.equal(classifyArtifact("docker/data/huge.yml", 10, opts), "container");
  assert.equal(classifyArtifact("Dockerfile", 0, opts), null);
  assert.equal(classifyArtifact("src/App.vue", 100, opts), null);
  assert.equal(ARTIFACT_MODULE_NAME, "Build, Deployment and Configuration");
  assert.equal(RESERVED_STEMS.has("overview"), true);
});

test("artifact analysis emits nodes, units, caps, edges and truncation", async () => {
  const tmp = tempDir("wiki-artifacts-");
  const write = (rel, text) => writeRel(tmp, rel, text);
  write("pkg/__init__.py", "");
  write("pkg/cli.py", "def main():\n    return 0\n\n\ndef helper():\n    return 1\n");
  write("pkg/core.py", "class Engine:\n    def run(self):\n        return 1\n");
  write("pyproject.toml", '[project]\nname = "mini"\nversion = "0.1"\n\n[project.scripts]\nmytool = "pkg.cli:main"\n');
  write("package.json", JSON.stringify({ name: "mini", main: "pkg/index.js", scripts: { build: "node scripts/build.js", test: "npm run build && node test.js" } }, null, 2));
  write("scripts/build.js", "function build() { return 1; }\nmodule.exports = { build };\n");
  write("Makefile", "VAR := x\n\n.PHONY: build test\n\nbuild:\n\tpython -m pkg.cli\n\ntest: build\n\tpython pkg/cli.py\n");
  write("Dockerfile", 'FROM python:3.12 AS builder\nCOPY pkg/cli.py /app/cli.py\nRUN make build\n\nFROM python:3.12-slim\nCOPY --from=builder /app /app\nENTRYPOINT ["python", "pkg/cli.py"]\n');
  write(".github/workflows/ci.yml", "name: CI\non: [push]\njobs:\n  lint:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ruff check .\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: make test\n");
  write(".github/ISSUE_TEMPLATE/bug.md", "# bug\n");
  write("README.md", "# mini\n");
  write("docs/guide.md", "# guide\n");
  write("config/big.yaml", "key: value\n".repeat(3000));
  write("conftest.py", "import pytest\n");
  write("tests/conftest.py", "import pytest\n");
  write("package-lock.json", '{"lockfileVersion": 3}\n');
  write("pytest.ini", "[pytest]\naddopts = -q\n");

  try {
    const store = new NodeFileStore();
    const graph = await buildWikiGraph(store, tmp, {
      use_gitignore: false,
      artifacts_enabled: true,
      artifact_token_budget: 200_000,
      with_prose: false,
      artifact_exclude: [],
    });
    const artifacts = Object.values(graph.components).filter((n) => n.component_type === "artifact");
    const ids = new Set(artifacts.map((n) => n.id));
    for (const id of [
      "Dockerfile::Dockerfile",
      "Dockerfile::builder",
      "Makefile::Makefile",
      "Makefile::build",
      "Makefile::test",
      "package.json::package.json",
      "package.json::build",
      "pyproject.toml::mytool",
      ".github/workflows/ci.yml::ci.yml",
      ".github/workflows/ci.yml::lint",
      ".github/workflows/ci.yml::test",
      "pytest.ini::pytest.ini",
      "conftest.py::conftest.py",
    ]) assert.ok(ids.has(id), `missing ${id}`);
    assert.equal(ids.has("Makefile::.PHONY"), false);
    assert.equal(ids.has("Makefile::VAR"), false);
    assert.equal(artifacts.some((n) => n.id.startsWith("README") || n.id.startsWith("docs/")), false);
    assert.equal(graph.components["Dockerfile::Dockerfile"].artifact_class, "container");
    assert.equal(graph.components["Makefile::build"].artifact_class, "build");
    assert.equal(graph.components[".github/workflows/ci.yml::lint"].artifact_class, "ci");
    assert.ok(graph.components["Makefile::test"].source_code.startsWith("test: build\n\tpython pkg/cli.py"));

    const depends = (id) => graph.components[id]?.depends_on ?? [];
    assert.ok(depends("pyproject.toml::mytool").includes("pkg/cli.py::main"));
    assert.ok(depends("Makefile::build").includes("pkg/cli.py::main"));
    assert.ok(depends("Makefile::test").includes("Makefile::build"));
    assert.ok(depends(".github/workflows/ci.yml::test").includes("Makefile::test"));
    assert.ok(depends("Dockerfile::builder").includes("Makefile::build"));
    assert.ok(depends("Dockerfile::builder").includes("pkg/cli.py::main"));
    assert.ok(depends("Dockerfile::stage_1").includes("Dockerfile::builder"));
    assert.ok(depends("package.json::build").includes("scripts/build.js::build"));
    assert.ok(depends("package.json::test").includes("package.json::build"));
    assert.ok(depends("Makefile::Makefile").includes("Makefile::build"));
    for (const node of Object.values(graph.components)) {
      for (const dep of node.depends_on) assert.ok(Object.hasOwn(graph.components, dep), `${node.id} -> ${dep}`);
      if (node.component_type !== "artifact") {
        for (const dep of node.depends_on) assert.notEqual(graph.components[dep].component_type, "artifact");
      }
    }
    assert.ok(graph.artifact_index);
    assert.ok(graph.artifact_index.classes.config.files.some((file) => file.truncated && file.path === "config/big.yaml"));
    const big = graph.components["config/big.yaml::big.yaml"];
    assert.ok(big.source_code.includes("# [codewiki: truncated"));
    assert.ok(big.source_code.length < 16_384 + 100);

    // Per-class cap and token budget behavior on synthetic artifacts.
    const many = [];
    for (let i = 0; i < 45; i += 1) many.push({ relative_path: `config/c${String(i).padStart(2, "0")}.yaml`, name: `c${i}.yaml`, extension: ".yaml", language: "text", size: 6, content: `n: ${i}\n` });
    const capped = analyzeArtifacts(many, [], { ...opts(), per_class_files: 40 });
    assert.equal(capped.index.classes.config.files.length, 40);
    assert.equal(capped.index.classes.config.omitted_by_class_cap.length, 5);
    const tight = analyzeArtifacts(many, [], { ...opts(), token_budget: 20 });
    assert.ok(tight.index.tokens_used <= 20);
    assert.ok(Object.values(tight.index.classes).some((cls) => cls.not_loaded_budget.length > 0));

    // Artifact unit enforcement with a leaf-selection/artifact-module case.
    const unitGraph = Object.fromEntries(artifacts.map((n) => [n.id, n]));
    assert.equal(getLeafNodes(buildGraphFromComponents(unitGraph), unitGraph).includes("Makefile::build"), true);
    assert.ok([...computeValidLeafTypes(graph.components)].includes("artifact"));
    assert.ok(ensureArtifactModule({}, artifacts.map((n) => n.id), graph.components, 1) !== undefined);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

function opts(overrides = {}) {
  return { enabled: true, token_budget: 200_000, with_prose: false, exclude_patterns: [], per_file_bytes: 16_384, per_class_files: 40, per_file_units: 25, ...overrides };
}

test("Mermaid validation repairs fixture set conservatively and idempotently", () => {
  const fixtures = JSON.parse(fs.readFileSync(new URL("../../../internals/CodeWiki-main/tests/mermaid/fixtures.json", import.meta.url), "utf8"));
  for (const fixture of fixtures) {
    const repaired = quoteFlowchartLabels(fixture.source);
    assert.equal(repaired.source, fixture.repaired ?? fixture.source, fixture.name);
    assert.equal(repaired.changes.length > 0, "repaired" in fixture, fixture.name);
    assert.deepEqual(quoteFlowchartLabels(repaired.source), { source: repaired.source, changes: [] }, fixture.name);
  }
  const invalid = "```mermaid\nflowchart TD\nA[Hello (world)]\n```\n";
  const report = validateMermaidContent(invalid, false);
  assert.ok(report.content.includes("Hello (world)"));
  const valid = validateMermaidContent("# T\n\n```mermaid\ngraph TD\n  A[\"x\"] --> B[\"y\"]\n```\n", true);
  assert.deepEqual(valid.errors, []);
  assert.equal(extractMermaidBlocks("```python\nx\n```\n~~~mermaid\ngraph TD\nA-->B\n~~~\n").length, 1);
  assert.ok(MERMAID_GUIDELINES.includes("<MERMAID_SYNTAX>"));
});

test("module naming, submodule specs and dedupe preserve uniqueness", () => {
  assert.equal(sanitizeModuleName("Data_Model_&_Persistence"), "Data_Model___Persistence");
  assert.equal(sanitizeModuleName(" ../a/b "), "a_b");
  assert.equal(sanitizeModuleName("..."), "module");
  const deduped = dedupeModuleTreeNames({
    engine: { components: [], children: { search: { components: [], children: {} } } },
    search: { components: [], children: {} },
  });
  const dedupedNames = [...collectModuleTreeNames(deduped)];
  assert.equal(new Set(dedupedNames).size, dedupedNames.length);
  assert.ok(dedupedNames.includes("engine"));
  assert.deepEqual(dedupeModuleTreeNames({
    engine: { components: ["a"], children: { engine_search: { components: ["b"], children: {} } } },
  }), {
    engine: { components: ["a"], children: { engine_search: { components: ["b"], children: {} } } },
  });
  const taken = new Set(["Foo"]);
  assert.equal(resolveUniqueName("Foo", "Parent", taken), "Parent_Foo");
  assert.equal(resolveUniqueName("Bar", null, new Set()), "Bar");

  const moduleTree = { approval: { components: ["a"], children: {} } };
  const specs = { approval: { components: ["a"] }, billing: { components: ["b"] } };
  assert.deepEqual(normalizeSubModuleSpecs(specs, null, moduleTree), { approval: "approval_2", billing: "billing" });
  const plan = planSubModuleSpecs(specs, null, moduleTree, ["approval.md"]);
  assert.ok(plan.skipped.approval.includes("already documented"));
  assert.equal(plan.nameMap.billing, "billing");
  assert.ok(skippedReport(plan.skipped).includes("Skipped sub-modules"));
  assert.ok(skippedReport({}).includes("No sub-modules"));
});

test("graph utilities: cycles, topo fallback, leaf filtering and tree mutation", () => {
  const cyclic = new Map([
    ["a", new Set(["b"])],
    ["b", new Set(["a", "c"])],
    ["c", new Set()],
  ]);
  assert.equal(detectCycles(cyclic).length, 1);
  assert.ok(topologicalSort(cyclic).length === 3);
  assert.deepEqual(topologicalSort(new Map([["x", new Set(["y"])], ["y", new Set()]])), ["y", "x"]);

  const components = {
    "src/x.py::X": node("src/x.py::X", { component_type: "class" }),
    "src/z.py::Z": node("src/z.py::Z", { component_type: "class" }),
    "src/y.py::Y": node("src/y.py::Y", { component_type: "class", depends_on: ["src/z.py::Z"] }),
    "Dockerfile::Dockerfile": node("Dockerfile::Dockerfile", { component_type: "artifact" }),
    "a.py::errorHandler": node("a.py::errorHandler"),
    "a.py::raise_error": node("a.py::raise_error", { component_type: "method" }),
  };
  const graph = buildGraphFromComponents(components);
  const leaves = getLeafNodes(graph, components);
  assert.ok(leaves.includes("src/x.py::X"));
  assert.ok(leaves.includes("Dockerfile::Dockerfile"));
  assert.ok(leaves.includes("src/y.py::Y"));
  const validTypes = computeValidLeafTypes(components);
  assert.ok(validTypes.has("artifact"));
  const filtered = filterLeafNodes(["src/x.py::X", "a.py::raise_error", "unknown", null, 3], components, new Set(["class", "function", "artifact"]));
  assert.ok(filtered.includes("src/x.py::X"));
  assert.equal(filtered.includes("unknown"), false);

  const tree = copyTree(TREE);
  insertLeaf(tree, ["auth"], "newmodule", ["a.py::new"]);
  assert.ok(moduleFileOwners(tree, { ...mapComponents(tree) }).size > 0);
  const ids = collectModuleIds(tree);
  assert.ok(ids.includes("a.py::A"));
  const allIds = collectModuleTreeComponentIds(tree);
  assert.ok(allIds.has("a.py::store"));
  assert.ok(collectModuleTreeNames(tree).has("session"));
  assert.equal(iterTreePaths(tree).length, 6);
  assert.equal(moduleDocFile("store", ["auth", "session", "store"], "flat"), "store.md");
  assert.equal(moduleDocRelpath(["auth", "session", "store"], "hierarchical"), "auth/session/store.md");
  assert.equal(commonPath(["a/b/x.py", "a/b/y.py"]), "a/b");

  const whole = virtualWholeRepoTree("repo", ["b", "a"]);
  assert.deepEqual(whole.repo.components, ["a", "b"]);
  assert.equal(moduleDocRelpath([], "hierarchical"), "overview.md");

  // Small-module coalescing and partition normalization.
  const comps = {
    "a/x.py::X": node("a/x.py::X", { source_code: "x".repeat(80) }),
    "a/y.py::Y": node("a/y.py::Y", { source_code: "x".repeat(80) }),
    "b/z.py::Z": node("b/z.py::Z", { source_code: "x".repeat(80) }),
    "b/w.py::W": node("b/w.py::W", { source_code: "x".repeat(80) }),
  };
  const proposed = {
    Alpha: { path: "a", components: ["a/x.py::X", "bogus"] },
    Beta: { path: "b", components: ["b/z.py::Z"] },
    Empty: { path: "", components: [] },
  };
  const normalized = normalizeModulePartition(proposed, Object.keys(comps), comps);
  assert.deepEqual(Object.keys(normalized).sort(), ["Alpha", "Beta"]);
  assert.deepEqual(normalized.Alpha.components, ["a/x.py::X", "a/y.py::Y"]);
  assert.deepEqual(normalized.Beta.components, ["b/w.py::W", "b/z.py::Z"]);
  const coalesced = coalesceSmallModules(
    { tiny: { components: ["a/x.py::X"], children: {} }, big: { components: ["a/y.py::Y", "b/z.py::Z", "b/w.py::W"], children: {} } },
    comps,
    50,
  );
  assert.deepEqual(Object.keys(coalesced.tree), ["big"]);
  assert.ok(coalesced.rejected.tiny.includes("below minimum 50"));

  const files = fileTokenCounts(comps);
  assert.equal(files.get("a/x.py"), 20);
  assert.equal(getModuleTokenCount(comps), 80);
  assert.equal(canSplitModule(comps, Object.keys(comps), { min_token_per_module: 10, max_token_per_leaf_module: 35, max_depth: 2 }, 1), true);
  assert.equal(canSplitModule(comps, Object.keys(comps), { min_token_per_module: 10, max_token_per_leaf_module: 35, max_depth: 2 }, 2), false);
  assert.equal(canSplitModule(comps, Object.keys(comps), { min_token_per_module: 10, max_token_per_leaf_module: 100, max_depth: 2 }, 0), true);
  assert.equal(canSplitModule(comps, Object.keys(comps), { min_token_per_module: 50, max_token_per_leaf_module: 100, max_depth: 2 }, 0), false);
  assert.equal(completeFileCandidates([], Object.keys(comps).map((id) => [id, comps[id]]).reduce((acc, [id, n]) => ({ ...acc, [id]: n }), {}), new Set(["a/x.py", "a/y.py", "b/z.py", "b/w.py"])).length, 4);
});

function mapComponents(tree) {
  const out = {};
  for (const entry of iterTreePaths(tree)) for (const id of entry.info.components ?? []) out[id] = node(id, { relative_path: id.split("::")[0] });
  return out;
}

test("layout read/write, link rewriting, organize and prompts", async () => {
  const tmp = tempDir("wiki-layout-");
  const store = new NodeFileStore();
  try {
    assert.equal(await docsLayout(store, tmp), "hierarchical");
    assert.equal(await readLayout(store, tmp), "flat");
    writeRel(tmp, "module_tree.json", JSON.stringify(TREE));
    writeRel(tmp, "metadata.json", JSON.stringify({ usage: { incomplete: true } }));
    writeRel(tmp, "auth/login.md", "# Login\n");
    assert.equal(await readLayout(store, tmp), "hierarchical");
    fs.rmSync(path.join(tmp, "auth/login.md"));
    writeRel(tmp, "metadata.json", JSON.stringify({ generation_info: { layout: "flat" } }));
    assert.equal(await readLayout(store, tmp), "flat");
    writeRel(tmp, "metadata.json", JSON.stringify({ generation_info: { layout: "hierarchical" } }));

    writeRel(tmp, "overview.md", "[auth](auth.md) [store](store.md)\n");
    writeRel(tmp, "auth.md", "[login](login.md)\n");
    writeRel(tmp, "login.md", "[billing](billing.md) [store](store.md)\n");
    writeRel(tmp, "auth/session.md", "# Session\n");
    writeRel(tmp, "store.md", "# Store\n");
    writeRel(tmp, "billing.md", "# Billing\n");
    writeRel(tmp, "guides/user_notes.md", "# Notes\n");
    writeRel(tmp, "temp/ignored.md", "# ignored\n");
    await organizeDocs(store, tmp, "hierarchical");
    assert.equal(fs.existsSync(path.join(tmp, "login.md")), false);
    assert.equal(fs.existsSync(path.join(tmp, "store.md")), false);
    assert.equal(fs.readFileSync(path.join(tmp, "auth/login.md"), "utf8"), "[billing](../billing.md) [store](session/store.md)\n");
    assert.equal(fs.existsSync(path.join(tmp, "auth/session/store.md")), true);
    assert.equal(fs.readFileSync(path.join(tmp, "auth.md"), "utf8"), "[login](auth/login.md)\n");
    assert.equal(fs.readFileSync(path.join(tmp, "overview.md"), "utf8"), "[auth](auth.md) [store](auth/session/store.md)\n");
    const tree = await loadModuleTree(store, tmp);
    assert.equal(await findDoc(store, tmp, "store", tree), "auth/session/store.md");
    assert.equal(await findDoc(store, tmp, "login", tree), "auth/login.md");
    writeRel(tmp, "auth/old_module.md", "# Old\n");
    assert.equal(await findDoc(store, tmp, "old_module", tree), null);
    assert.equal(await findDoc(store, tmp, "old_module", tree, true), "auth/old_module.md");
    const listing = await listDocFiles(store, tmp, tree);
    assert.equal(listing.overview, "overview.md");
    assert.equal(listing.store, "auth/session/store.md");
    assert.ok(listing.billing);
    assert.ok(listing.login);
    fs.rmSync(path.join(tmp, "auth/session.md"));
    assert.deepEqual(await findMissingModuleDocs(store, tmp, tree), ["session"]);
    writeRel(tmp, "auth/session.md", "# Session\n");
    assert.deepEqual(await findMissingModuleDocs(store, tmp, tree), []);

    // Flat flattening.
    const flat = tempDir("wiki-flat-");
    try {
      writeRel(flat, "module_tree.json", JSON.stringify(TREE));
      writeRel(flat, "metadata.json", JSON.stringify({ generation_info: { layout: "flat" } }));
      writeRel(flat, "auth/session/store.md", "[billing](../../billing.md)\n");
      writeRel(flat, "billing.md", "# Billing\n");
      await organizeDocs(store, flat, "flat");
      assert.equal(fs.readFileSync(path.join(flat, "store.md"), "utf8"), "[billing](billing.md)\n");
      assert.equal(fs.existsSync(path.join(flat, "auth")), false);
    } finally {
      fs.rmSync(flat, { recursive: true, force: true });
    }

    assert.equal(pageTitleFromMarkdown("# Hello\n\nbody"), "Hello");
    assert.equal(pageTitleFromMarkdown("```\n# nope\n```\n# Real"), "Real");
    assert.equal(normalizeLayout(undefined), "hierarchical");
    assert.equal(normalizeLayout("flat"), "flat");
    assert.deepEqual([...LAYOUTS], ["hierarchical", "flat"]);

    const relpaths = docRelpaths(TREE, "hierarchical");
    assert.deepEqual(relpaths, {
      overview: "overview.md",
      auth: "auth.md",
      login: "auth/login.md",
      session: "auth/session.md",
      store: "auth/session/store.md",
      billing: "billing.md",
    });
    const text = 'See [billing](billing.md), [store](store.md#api), [login](./login.md), [wrong](../../billing.md "Billing"), [web](https://x.io/a.md), [unknown](nope.md) and [overview](overview.md).\n```\n[in code](billing.md)\n```\n';
    const out = rewritePageLinks(text, "auth/session.md", relpaths);
    assert.ok(out.includes("[billing](../billing.md)"));
    assert.ok(out.includes("[store](session/store.md#api)"));
    assert.ok(out.includes("[login](login.md)"));
    assert.ok(out.includes('[wrong](../billing.md "Billing")'));
    assert.ok(out.includes("[web](https://x.io/a.md)"));
    assert.ok(out.includes("[unknown](nope.md)"));
    assert.ok(out.includes("[overview](../overview.md)"));
    assert.ok(out.includes("[in code](billing.md)"));
    assert.equal(rewritePageLinks("[a](auth.md) [s](store.md#x) [o](overview.md)\n", "login.md", docRelpaths(TREE, "flat")), "[a](auth.md) [s](store.md#x) [o](overview.md)\n");

    const system = formatSystemPrompt({ moduleName: "session", modulePath: ["auth", "session"], layout: "hierarchical", complex: true });
    assert.ok(system.includes("`auth/session.md`"));
    assert.ok(system.includes("under `auth/session/`"));
    const user = formatUserPrompt({ moduleName: "session", modulePath: ["auth", "session"], coreComponentIds: [], components: {}, moduleTree: TREE, layout: "hierarchical" });
    assert.ok(user.includes("store [page: auth/session/store.md]"));
    assert.ok(user.includes("Your page is `auth/session.md`"));
    const flatSystem = formatSystemPrompt({ moduleName: "session", modulePath: ["auth", "session"], layout: "flat", complex: true });
    assert.ok(flatSystem.includes("`session.md`"));
    assert.ok(flatSystem.includes("one flat directory"));
    const flatUser = formatUserPrompt({ moduleName: "session", modulePath: ["auth", "session"], coreComponentIds: [], components: {}, moduleTree: TREE, layout: "flat" });
    assert.equal(flatUser.includes("[page:"), false);
    assert.ok(flatUser.includes("saved in the same folder"));
    const overview = formatOverviewPrompt({ moduleName: "auth", modulePath: ["auth"], children: { session: "# Session\n" }, layout: "hierarchical", isRepo: false });
    assert.ok(overview.includes("<OVERVIEW>"));
    assert.ok(overview.includes("## Child: session [link: auth/session.md]"));
    const outline = renderTreeOutline({ A: { components: ["f.py::X"], children: { B: { components: ["g.py::Y"], children: {} } } } });
    assert.ok(outline.includes("A"));
    assert.ok(outline.includes("f.py: X"));
    assert.ok(outline.includes("B"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("graph diffs classify added, deleted, interface, body, edge and rename changes", () => {
  const oldGraph = {
    "a.py::keep": node("a.py::keep", { source_code: "def keep(): return 1", parameters: ["a"] }),
    "a.py::renameMe": node("a.py::renameMe", { source_code: "def renameMe(x): return x + 1", parameters: ["x"] }),
    "a.py::removeMe": node("a.py::removeMe", { source_code: "def removeMe(): return 42" }),
    "a.py::retype": node("a.py::retype", { source_code: "def retype(): return 1", parameters: [] }),
    "b.py::dep": node("b.py::dep"),
    "c.py::edge": node("c.py::edge", { depends_on: ["b.py::dep"] }),
  };
  const newGraph = {
    "a.py::keep": node("a.py::keep", { source_code: "def keep(): return 2", parameters: ["a"] }),
    "a.py::renamedNow": node("a.py::renamedNow", { source_code: "def renamedNow(x): return x + 1", parameters: ["x"] }),
    "a.py::added": node("a.py::added", { source_code: "def added(): return 0" }),
    "a.py::retype": node("a.py::retype", { source_code: "def retype(y): return 1", parameters: ["y"] }),
    "b.py::dep": node("b.py::dep"),
    "c.py::edge": node("c.py::edge", { depends_on: ["a.py::added"] }),
  };
  const diff = diffGraphs(oldGraph, newGraph, { tau_ren: 0.8, max_diff_tokens: 8000 });
  assert.deepEqual(diff.added, ["a.py::added"]);
  assert.deepEqual(diff.deleted, ["a.py::removeMe"]);
  assert.ok(diff.body.includes("a.py::keep"));
  assert.ok(diff.interface.includes("a.py::retype"));
  assert.ok(diff.edge.includes("c.py::edge"));
  assert.ok(diff.renamed["a.py::renameMe"] === "a.py::renamedNow");
  assert.equal(diffCounts(diff).added, 1);
  assert.ok(diffChangedIds(diff).includes("a.py::added"));
  assert.ok(diffChangedIds(diff).includes("a.py::keep"));
});
