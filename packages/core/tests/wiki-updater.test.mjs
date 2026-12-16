import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  activeReports,
  buildReferenceIndex,
  buildReports,
  closeOwnership,
  defaultUpdateOptions,
  diffGraphs,
  fallbackRatios,
  findStaleItems,
  orderActive,
  parseJsonBlock,
  parseVerdicts,
  repairTree,
  reportIsEmpty,
  resolveOwner,
  ownerMap,
  unitPaths,
  updateOptionsFromRung,
  virtualWholeRepoTree,
  leafDependents,
  runIncrementalUpdate,
  saveGraph,
} from "@well-architected/core";
import { NodeFileStore } from "@well-architected/core/node";

const LOGIN = "src/auth/login.py::login";
const VALIDATE = "src/auth/login.py::validate";
const REFRESH = "src/auth/token.py::refresh";
const HANDLE = "src/api/routes.py::handle";
const USER = "src/db/models.py::User";
const PIPELINE = "src/pipeline/run.py::Pipeline";
const OAUTH = "src/auth/oauth.py::OAuthClient";

function node(cid, ctype, body, params = [], bases = null, deps = []) {
  const [rel, name] = cid.split("::");
  return {
    id: cid,
    name,
    component_type: ctype,
    node_type: ctype,
    component_id: cid,
    file_path: `/repo/${rel}`,
    relative_path: rel,
    depends_on: [...deps],
    source_code: body,
    parameters: [...params],
    base_classes: bases ? [...bases] : null,
    start_line: 1,
    end_line: 1,
  };
}

function graphR1() {
  return {
    [LOGIN]: node(LOGIN, "function", "def login(user, pw):\n    return validate(user, pw)\n", ["user", "pw"], null, [VALIDATE]),
    [VALIDATE]: node(VALIDATE, "function", "def validate(user, pw):\n    return pw == 'x'\n", ["user", "pw"]),
    [REFRESH]: node(REFRESH, "function", "def refresh(self):\n    return new_token()\n", ["self"]),
    [HANDLE]: node(HANDLE, "function", "def handle(req):\n    return refresh()\n", ["req"], null, [REFRESH]),
    [USER]: node(USER, "class", "class User(Base):\n    id = Column()\n", [], ["Base"]),
    [PIPELINE]: node(PIPELINE, "class", "class Pipeline:\n    def run(self):\n        pass\n"),
  };
}

function graphR2() {
  const g = graphR1();
  g[VALIDATE] = node(VALIDATE, "function", "def validate(user, pw):\n    log('validate')\n    return pw == 'x'\n", ["user", "pw"]);
  g[REFRESH] = node(REFRESH, "function", "def refresh(self, force=False):\n    return new_token(force)\n", ["self", "force"]);
  g[OAUTH] = node(OAUTH, "class", "class OAuthClient:\n    def token(self):\n        return refresh(self)\n", [], null, [REFRESH]);
  delete g[USER];
  return g;
}

function treeR1() {
  return {
    core: {
      path: "src",
      components: [LOGIN, VALIDATE, REFRESH, HANDLE],
      children: {
        auth: { path: "src/auth", components: [LOGIN, VALIDATE, REFRESH], children: {} },
        api: { path: "src/api", components: [HANDLE], children: {} },
      },
    },
    storage: { path: "src/db", components: [USER], children: {} },
    pipeline: { path: "src/pipeline", components: [PIPELINE], children: {} },
  };
}

const PAGES_R1 = {
  auth: "# auth\n\nHandles `login` and `refresh` of tokens. See [api](api.md).\n",
  api: "# api\n\nRoutes call `refresh` from [auth](auth.md) (`src/auth/token.py::refresh`).\n",
  core: "# core\n\nChildren: [auth](auth.md), [api](api.md).\n",
  storage: "# storage\n\nThe `User` model.\n",
  pipeline: "# pipeline\n\nTokens are refreshed by [auth](auth.md) every five minutes via `refresh`.\n",
  overview: "# overview\n\n- [core](core.md)\n- [storage](storage.md)\n- [pipeline](pipeline.md)\n",
};

function trackedR2() {
  return new Set([LOGIN, VALIDATE, REFRESH, HANDLE, PIPELINE, OAUTH]);
}

function writePages(dir, pages = PAGES_R1) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [stem, text] of Object.entries(pages)) fs.writeFileSync(path.join(dir, `${stem}.md`), text);
}

async function toy(reference = true, options = defaultUpdateOptions()) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-updater-"));
  const oldGraph = graphR1();
  const newGraph = graphR2();
  const oldTree = treeR1();
  const diff = diffGraphs(oldGraph, newGraph, options);
  const repair = await repairTree(oldTree, diff, newGraph, trackedR2(), options);
  writePages(tmp);
  let index = null;
  if (reference) {
    const store = new NodeFileStore();
    index = await buildReferenceIndex(store, tmp, oldGraph, oldTree);
  }
  const reports = buildReports(diff, oldTree, repair.tree, oldGraph, newGraph, index, repair, options);
  return { tmp, oldGraph, newGraph, diff, repair, reports };
}

test("update options rungs and overrides", () => {
  const base = defaultUpdateOptions();
  assert.equal(base.tau_ren, 0.95);
  assert.equal(base.use_routing_agent, true);
  const rung1 = updateOptionsFromRung("1");
  assert.equal(rung1.use_routing_agent, false);
  assert.equal(rung1.use_ownership_closure, false);
  const rung2 = updateOptionsFromRung("2");
  assert.equal(rung2.agent_may_patch_leaf, false);
  assert.equal(rung2.use_routing_agent, true);
  const rung3b = updateOptionsFromRung("3b");
  assert.equal(rung3b.k_hop, 2);
  assert.equal(updateOptionsFromRung("3", { tau_ren: 0.5 }).tau_ren, 0.5);
  assert.throws(() => updateOptionsFromRung("9"), /Unsupported update rung/);
});

test("owner map, unit paths and leaf dependents", () => {
  const tree = treeR1();
  const owner = ownerMap(tree);
  assert.deepEqual(owner.get(LOGIN), ["core", "auth"]);
  assert.deepEqual(owner.get(VALIDATE), ["core", "auth"]);
  assert.deepEqual(owner.get(HANDLE), ["core", "api"]);
  assert.deepEqual(owner.get(USER), ["storage"]);
  assert.deepEqual(unitPaths(tree).map((p) => p.join("/")), ["core/auth", "core/api", "storage", "pipeline"]);
  assert.deepEqual(resolveOwner(owner, LOGIN), ["core", "auth"]);

  const storeCls = "src/db/store.py::Store";
  const storeGet = "src/db/store.py::Store.get";
  const apiCls = "src/api/view.py::View";
  const apiShow = "src/api/view.py::View.show";
  const graph = {
    [storeCls]: node(storeCls, "class", "class Store:\n    pass\n"),
    [storeGet]: node(storeGet, "method", "def get(self):\n    return 1\n"),
    [apiCls]: node(apiCls, "class", "class View:\n    pass\n"),
    [apiShow]: node(apiShow, "method", "def show(self):\n    return store.get(1)\n", [], null, [storeGet]),
  };
  const methodTree = {
    db: { components: [storeCls], children: {} },
    api: { components: [apiCls], children: {} },
  };
  const methodOwner = ownerMap(methodTree);
  assert.deepEqual(resolveOwner(methodOwner, storeGet), ["db"]);
  assert.equal(resolveOwner(methodOwner, "src/x.py::free_function"), null);
  const deps = leafDependents(methodTree, graph);
  assert.deepEqual([...deps.get("db")], ["api"]);
  assert.deepEqual([...deps.get("api")], []);
});

test("toy updater tree repair routes added, removes deleted and computes growth", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-repair-"));
  try {
    const opts = defaultUpdateOptions();
    const oldGraph = graphR1();
    const newGraph = graphR2();
    const oldTree = treeR1();
    const before = JSON.stringify(oldTree);
    const diff = diffGraphs(oldGraph, newGraph, opts);
    const r = await repairTree(oldTree, diff, newGraph, trackedR2(), opts);
    assert.equal(JSON.stringify(oldTree), before);
    assert.ok(r.deleted_nodes.some((p) => p.join("/") === "storage"));
    assert.equal("storage" in r.tree, false);
    assert.deepEqual(r.removed.map((x) => [x.component_id, x.leaf_path.join("/")]), [[USER, "storage"]]);
    const routing = Object.fromEntries(r.routing.map((x) => [x.component_id, x]));
    assert.equal(routing[OAUTH].rule, "2:same_dir");
    assert.deepEqual(routing[OAUTH].leaf_path, ["core", "auth"]);
    assert.ok(r.tree.core.children.auth.components.includes(OAUTH));
    assert.ok(r.tree.core.components.includes(OAUTH));
    assert.deepEqual(r.entered["core/auth"], [OAUTH]);
    assert.equal(r.growth["core/auth"], 0.25);
    assert.deepEqual(r.growth_flagged, []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("repair rules: same-file, neighbour majority, orphan routing agent and untracked", async () => {
  const opts = defaultUpdateOptions();
  const baseTree = {
    core: {
      components: [],
      children: {
        auth: { components: ["src/auth/login.py::login"], children: {} },
        api: { components: ["src/api/routes.py::handle"], children: {} },
      },
    },
  };
  const oldGraph = {
    "src/auth/login.py::login": node("src/auth/login.py::login", "function", "def login():\n return 1\n"),
    "src/api/routes.py::handle": node("src/api/routes.py::handle", "function", "def handle():\n return 1\n"),
  };
  // Same-file added component.
  const sameFileDiff = {
    added: ["src/api/routes.py::other"], deleted: [], interface: [], body: [], edge: [], renamed: {}, records: {},
  };
  const newGraph = {
    ...oldGraph,
    "src/api/routes.py::other": node("src/api/routes.py::other", "function", "def other():\n return 2\n"),
  };
  let r = await repairTree(baseTree, sameFileDiff, newGraph, new Set(Object.keys(newGraph)), opts);
  assert.equal(r.routing[0].rule, "1:same_file");
  assert.deepEqual(r.routing[0].leaf_path, ["core", "api"]);

  // Neighbour majority vs orphan.
  const nb = "src/other/a.py::nb";
  const orphanId = "src/unrelated/z.py::orphan";
  const neighbourGraph = {
    [nb]: node(nb, "function", "def nb():\n return 1\n", [], null, ["src/api/routes.py::handle"]),
    [orphanId]: node(orphanId, "function", "def orphan():\n return 1\n"),
  };
  const nextGraph = { ...newGraph, ...neighbourGraph };
  const neighbourDiff = {
    added: [nb, orphanId], deleted: [], interface: [], body: [], edge: [], renamed: {}, records: {},
  };
  r = await repairTree(baseTree, neighbourDiff, nextGraph, new Set(Object.keys(nextGraph)), opts);
  assert.equal(r.orphans.length, 1);
  assert.equal(r.orphans[0], orphanId);
  const dec = Object.fromEntries(r.routing.map((x) => [x.component_id, x]));
  assert.equal(dec[nb].rule, "3:neighbor_majority");
  assert.deepEqual(dec[nb].leaf_path, ["core", "api"]);

  // Routing agent creates a new leaf.
  const createdA = "src/misc/a.py::a";
  const createdB = "src/misc/b.py::b";
  const miscGraph = {
    [createdA]: node(createdA, "function", "def a():\n return 1\n"),
    [createdB]: node(createdB, "function", "def b():\n return 1\n"),
  };
  const createDiff = { added: [createdA, createdB], deleted: [], interface: [], body: [], edge: [], renamed: {}, records: {} };
  r = await repairTree(baseTree, createDiff, miscGraph, new Set(Object.keys(miscGraph)), opts, async (orphans) => [
    { component_id: orphans[0], action: "create", new_leaf: "misc", parent: "core", reason: "misc files" },
    { component_id: orphans[1], action: "place", leaf: "misc", reason: "same group" },
  ]);
  assert.deepEqual(r.created_leaves, [["core", "misc"]]);
  assert.deepEqual(new Set(r.tree.core.children.misc.components), new Set([createdA, createdB]));
  assert.deepEqual(r.orphans, []);
  assert.equal(r.growth_flagged.some((p) => p.join("/") === "core/misc"), false);

  // Untracked added component remains untracked.
  const untrackedDiff = { added: [OAUTH], deleted: [], interface: [], body: [], edge: [], renamed: {}, records: {} };
  const untrackedGraph = { [OAUTH]: node(OAUTH, "class", "class OAuthClient:\n pass\n") };
  r = await repairTree(baseTree, untrackedDiff, untrackedGraph, new Set(), opts);
  assert.equal(r.routing[0].rule, "untracked");
  assert.equal(r.routing[0].leaf_path, null);
  assert.equal(r.orphans.length, 0);
});

test("repair renames across all levels, prunes empty parents and flags growth", async () => {
  const opts = defaultUpdateOptions();
  const moved = "src/auth/token_v2.py::refresh";
  const tree = {
    core: {
      components: [REFRESH, LOGIN],
      children: {
        auth: {
          components: [REFRESH, LOGIN],
          children: { auth_tokens: { components: [REFRESH], children: {} } },
        },
      },
    },
  };
  const diff = { added: [], deleted: [], interface: [], body: [], edge: [], renamed: { [REFRESH]: moved }, records: {} };
  const graph = {
    [moved]: node(moved, "function", "def refresh():\n return 1\n"),
    [LOGIN]: node(LOGIN, "function", "def login():\n return 1\n"),
  };
  const before = JSON.stringify(tree);
  const r = await repairTree(tree, diff, graph, new Set([LOGIN, moved]), opts);
  assert.equal(JSON.stringify(tree), before);
  assert.equal(r.renamed[REFRESH], moved);
  assert.ok(r.tree.core.components.includes(moved));
  assert.ok(r.tree.core.children.auth.components.includes(moved));
  assert.deepEqual(r.tree.core.children.auth.children.auth_tokens.components, [moved]);
  assert.equal("path" in r.tree.core.children.auth.children.auth_tokens, false);

  const child = "src/p/c.py::C";
  const pruneTree = { p: { components: [child], children: { c: { components: [child], children: {} } } } };
  const pruneDiff = { added: [], deleted: [child], interface: [], body: [], edge: [], renamed: {}, records: {} };
  const pruned = await repairTree(pruneTree, pruneDiff, {}, new Set(), opts);
  assert.deepEqual(pruned.deleted_nodes, [["p", "c"], ["p"]]);
  assert.deepEqual(pruned.tree, {});

  const growthTree = {
    core: { components: [HANDLE], children: { api: { components: [HANDLE], children: {} }, auth: { components: [LOGIN], children: {} } } },
  };
  const additions = [
    "src/api/routes.py::a1", "src/api/routes.py::a2", "src/api/routes.py::a3",
  ];
  const growthGraph = {
    [HANDLE]: node(HANDLE, "function", "def handle():\n return 1\n"),
    ...Object.fromEntries(additions.map((id) => [id, node(id, "function", "def f():\n return 2\n")])),
  };
  const growthDiff = { added: additions, deleted: [], interface: [], body: [], edge: [], renamed: {}, records: {} };
  const growth = await repairTree(growthTree, growthDiff, growthGraph, new Set(Object.keys(growthGraph)), opts);
  assert.ok(growth.growth_flagged.some((p) => p.join("/") === "core/api"));
  assert.equal(growth.growth["core/api"], 0.75);
});

test("toy change reports, active set, fallback ratios and processing order", async () => {
  const { tmp, repair, reports } = await toy();
  try {
    const auth = reports["core/auth"];
    assert.deepEqual(new Set(auth.own), new Set([VALIDATE, REFRESH, OAUTH]));
    assert.deepEqual(auth.up, []);
    assert.deepEqual(auth.entered, [OAUTH]);
    assert.equal(auth.mode, "edit");
    const api = reports["core/api"];
    assert.deepEqual(api.own, []);
    assert.deepEqual(api.up, [REFRESH]);
    assert.equal(api.mode, "edit");
    assert.ok(api.refch.includes(REFRESH));
    const pipeline = reports.pipeline;
    assert.deepEqual(pipeline.own, []);
    assert.deepEqual(pipeline.up, []);
    assert.deepEqual(pipeline.refch, ["refresh"]);
    const storage = reports.storage;
    assert.equal(storage.mode, "delete");
    assert.deepEqual(storage.own, [USER]);
    assert.equal("core" in reports, false);

    const active = activeReports(reports);
    assert.deepEqual(new Set(active.map((r) => r.leaf_path.join("/"))), new Set(["core/auth", "core/api", "pipeline", "storage"]));
    assert.equal(reportIsEmpty(reports["core/api"]), false);

    const ratios = fallbackRatios(reports, repair.tree, repair);
    assert.equal(ratios.n_leaves, 3);
    assert.equal(ratios.n_active, 4);
    assert.ok(ratios.r_leaf >= defaultUpdateOptions().tau_full);
    assert.equal(ratios.n_structural, 1);

    const order = orderActive(active, repair.tree, graphR2());
    const keys = order.map((r) => r.leaf_path.join("/"));
    assert.ok(keys.indexOf("core/auth") < keys.indexOf("core/api"));
    assert.equal(keys[keys.length - 1], "storage");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("body-only change stays local; up disabled at rung 1; whole-repo virtual leaf", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-updater-body-"));
  try {
    const opts = defaultUpdateOptions();
    const oldGraph = graphR1();
    const newGraph = graphR1();
    newGraph[VALIDATE] = node(VALIDATE, "function", "def validate(user, pw):\n    return True\n", ["user", "pw"]);
    const diff = diffGraphs(oldGraph, newGraph, opts);
    const repair = await repairTree(treeR1(), diff, newGraph, new Set([LOGIN, VALIDATE, REFRESH, HANDLE, PIPELINE]), opts);
    writePages(tmp);
    const index = await buildReferenceIndex(new NodeFileStore(), tmp, oldGraph, treeR1());
    const reports = buildReports(diff, treeR1(), repair.tree, oldGraph, newGraph, index, repair, opts);
    assert.deepEqual(activeReports(reports).map((r) => r.leaf_path.join("/")), ["core/auth"]);
    assert.deepEqual(reports["core/auth"].own, [VALIDATE]);
    assert.equal(reportIsEmpty(reports["core/api"]), true);

    const rung1 = updateOptionsFromRung("1");
    const diff1 = diffGraphs(graphR1(), graphR2(), rung1);
    const repair1 = await repairTree(treeR1(), diff1, graphR2(), trackedR2(), rung1);
    const reports1 = buildReports(diff1, treeR1(), repair1.tree, graphR1(), graphR2(), null, repair1, rung1);
    assert.deepEqual(reports1["core/api"].up, []);

    const oldTree = virtualWholeRepoTree("repo", Object.keys(oldGraph).sort());
    const r2diff = diffGraphs(oldGraph, graphR2(), opts);
    const r2repair = await repairTree(oldTree, r2diff, graphR2(), trackedR2(), opts);
    const r2reports = buildReports(r2diff, oldTree, r2repair.tree, oldGraph, graphR2(), null, r2repair, opts);
    assert.deepEqual(activeReports(r2reports).map((r) => r.leaf_path.join("/")), ["repo"]);
    assert.deepEqual(new Set(r2reports.repo.own), new Set([VALIDATE, REFRESH, OAUTH, USER]));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("untracked method change reaches class leaf and dependent leaves", async () => {
  const opts = defaultUpdateOptions();
  const storeCls = "src/db/store.py::Store";
  const storeGet = "src/db/store.py::Store.get";
  const apiCls = "src/api/view.py::View";
  const apiShow = "src/api/view.py::View.show";
  const oldGraph = {
    [storeCls]: node(storeCls, "class", "class Store:\n    pass\n"),
    [storeGet]: node(storeGet, "method", "def get(self, k):\n    return self.d[k]\n", ["self", "k"]),
    [apiCls]: node(apiCls, "class", "class View:\n    pass\n"),
    [apiShow]: node(apiShow, "method", "def show(self):\n    return store.get(1)\n", ["self"], null, [storeGet]),
  };
  const newGraph = structuredClone(oldGraph);
  newGraph[storeGet] = node(storeGet, "method", "def get(self, k, default=None):\n    return self.d.get(k, default)\n", ["self", "k", "default"]);
  const tree = { db: { components: [storeCls], children: {} }, api: { components: [apiCls], children: {} } };
  const diff = diffGraphs(oldGraph, newGraph, opts);
  assert.deepEqual(diff.interface, [storeGet]);
  const repair = await repairTree(tree, diff, newGraph, new Set([storeCls, apiCls]), opts);
  const reports = buildReports(diff, tree, repair.tree, oldGraph, newGraph, null, repair, opts);
  assert.deepEqual(reports.db.own, [storeGet]);
  assert.deepEqual(reports.api.up, [storeGet]);
  assert.deepEqual(reports.api.context, []);
});

test("ownership closure adopts orphans by rules and router; deleted uses old graph", async () => {
  const helper = "src/api/helper.py::helper";
  const oldGraph = { ...graphR1(), [helper]: node(helper, "function", "def helper():\n return 1\n", [], null, [REFRESH]) };
  const newGraph = structuredClone(oldGraph);
  newGraph[helper] = node(helper, "function", "def helper():\n return 2\n", [], null, [REFRESH]);
  const opts = defaultUpdateOptions();
  const diff = diffGraphs(oldGraph, newGraph, opts);
  const repair = await repairTree(treeR1(), diff, newGraph, trackedR2(), opts);
  const adopted = await closeOwnership(diff, treeR1(), repair.tree, oldGraph, newGraph, opts, undefined, repair);
  assert.equal(adopted[helper].rule, "2:same_dir");
  assert.deepEqual(adopted[helper].leaf_path, ["core", "api"]);
  const reports = buildReports(diff, treeR1(), repair.tree, oldGraph, newGraph, null, repair, opts, new Set(), adopted);
  assert.deepEqual(reports["core/api"].own, [helper]);
  assert.deepEqual(reports["core/api"].adopted, { [helper]: "2:same_dir" });
  assert.deepEqual(reports["core/api"].context, []);
  assert.deepEqual(activeReports(reports).map((r) => r.leaf_path.join("/")), ["core/api"]);

  const disabled = await closeOwnership(diff, treeR1(), repair.tree, oldGraph, newGraph, updateOptionsFromRung("1"), undefined, repair);
  assert.deepEqual(disabled, {});

  const routable = "src/unrelated/h.py::h";
  const other = "src/unrelated/x.py::other";
  const twoOld = {
    ...oldGraph,
    [routable]: node(routable, "function", "def h():\n return 1\n"),
    [other]: node(other, "function", "def other():\n return 1\n"),
  };
  const twoNew = structuredClone(twoOld);
  twoNew[routable] = node(routable, "function", "def h():\n return 2\n");
  twoNew[other] = node(other, "function", "def other():\n return 2\n");
  const twoDiff = diffGraphs(twoOld, twoNew, opts);
  const seen = {};
  const twoRepair = await repairTree(treeR1(), twoDiff, twoNew, trackedR2(), opts);
  const routed = await closeOwnership(twoDiff, treeR1(), twoRepair.tree, twoOld, twoNew, opts, async (orphans, context) => {
    seen.orphans = orphans;
    seen.purpose = context.purpose;
    return orphans.includes(routable) ? [{ component_id: routable, action: "place", leaf: "core/auth", reason: "router" }] : [];
  }, twoRepair);
  assert.equal(seen.purpose, "ownership");
  assert.ok(seen.orphans.includes(routable));
  assert.equal(routed[routable].rule, "4:routing_agent");
  assert.deepEqual(routed[routable].leaf_path, ["core", "auth"]);
  assert.equal(routed[other], undefined);

  const deletedGraph = graphR1();
  const delDiff = diffGraphs(oldGraph, deletedGraph, opts);
  const delRepair = await repairTree(treeR1(), delDiff, deletedGraph, trackedR2(), opts);
  const delAdopted = await closeOwnership(delDiff, treeR1(), delRepair.tree, oldGraph, deletedGraph, opts, undefined, delRepair);
  assert.equal(delAdopted[helper].deleted, true);
  assert.equal(delAdopted[helper].rule, "2:same_dir");
});

test("verdict/json parsing and stale item detection", () => {
  assert.deepEqual(parseJsonBlock('note\n```json\na "quoted" prose\n```'), null);
  assert.deepEqual(parseJsonBlock('prefix ```json\n{"verdicts": {"a.md": {"verdict": "patch", "reason": "x"}}}\n``` trailing').verdicts, { "a.md": { verdict: "patch", reason: "x" } });
  assert.deepEqual(parseVerdicts('blah {"verdicts": {"auth.md": {"verdict": "PATCH", "reason": "moved"}, "api": "no-op"}, "notes": "hi"}').verdicts, {
    auth: { verdict: "patch", reason: "moved" },
    api: { verdict: "no-op", reason: "" },
  });
  assert.equal(parseVerdicts('{"verdicts": [{"page": "core/auth.md", "verdict": "rewrite", "reason": "r"}]}').verdicts.auth.verdict, "rewrite");

});

test("reference index extracts links, ids and names and supports inverse lookup", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-refindex-"));
  try {
    writePages(tmp);
    const store = new NodeFileStore();
    const index = await buildReferenceIndex(store, tmp, graphR1(), treeR1());
    assert.deepEqual(index.api.links, ["auth"]);
    assert.deepEqual(index.api.ids, [REFRESH]);
    assert.ok(index.api.names.includes("refresh"));
    assert.deepEqual(index.pipeline.links, ["auth"]);
    assert.ok(index.pipeline.names.includes("refresh"));
    assert.deepEqual(index.overview.links, ["core", "pipeline", "storage"]);
    assert.ok(index.overview.links.includes("storage"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("stale item detection reports renamed, deleted and dangling page links", () => {
  const oldGraph = graphR1();
  const newGraph = graphR2();
  const diff = diffGraphs(oldGraph, newGraph, defaultUpdateOptions());
  const diff2 = { ...diff, renamed: { [REFRESH]: "src/auth/token.py::renew" } };
  const text = "Calls `refresh`, `User`, old id `src/db/models.py::User`, see [auth](auth.md) and [storage](storage.md#model).";
  const items = findStaleItems(
    text,
    diff2,
    oldGraph,
    new Set(["auth", "api"]),
    new Set(["storage"]),
    { storage: "core" },
  );
  assert.ok(items.some((item) => item.kind === "renamed" && item.old === "refresh" && item.new === "renew"));
  assert.ok(items.some((item) => item.kind === "deleted" && item.old === USER));
  assert.ok(items.some((item) => item.kind === "deleted_page" && item.old === "storage" && item.replacement === "core"));
  const unique = findStaleItems("`refresh` and `refresh`", diff2, oldGraph, new Set(), new Set(), {});
  assert.equal(unique.filter((item) => item.kind === "renamed").length, 1);
});


async function setupOrchestrator(dir, oldTree, pages, oldGraph) {
  fs.mkdirSync(path.join(dir, "temp", "dependency_graphs"), { recursive: true });
  writePages(dir, pages);
  fs.writeFileSync(path.join(dir, "module_tree.json"), JSON.stringify(oldTree));
  const oldGraphPath = path.join(dir, "temp", "dependency_graphs", "old_dependency_graph.json");
  await saveGraph(new NodeFileStore(), oldGraph, oldGraphPath);
  return oldGraphPath;
}

function updateOptionsFor(overrides = {}) {
  return {
    repo_path: "", output_dir: "", use_gitignore: true, artifacts_enabled: false, artifact_token_budget: 1,
    with_prose: false, layout: "hierarchical", max_tokens: 2048, min_token_per_module: 1000,
    max_token_per_module: 36369, max_token_per_leaf_module: 8000, max_depth: 2, request_limit: 10,
    agent_retries: 1, prompt_caching: true, update: true, ...overrides,
  };
}

test("runIncrementalUpdate repairs tree, rewrites active pages, removes deleted page and persists record", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-update-run-"));
  try {
    const docsDir = path.join(tmp, "docs");
    const oldGraph = graphR1();
    const newGraph = graphR2();
    const oldTree = treeR1();
    const oldGraphPath = await setupOrchestrator(docsDir, oldTree, PAGES_R1, oldGraph);
    const updateOptions = defaultUpdateOptions();
    updateOptions.tau_full = 2;
    updateOptions.tau_tree = 2;
    const result = await runIncrementalUpdate({
      files: new NodeFileStore(),
      clock: { now: () => new Date("2026-12-16T12:00:00.000Z"), nowMs: () => 1_000_000 },
      docsDir,
      layout: "hierarchical",
      options: updateOptionsFor({ repo_path: path.join(tmp, "repo"), output_dir: docsDir }),
      updateOptions,
      oldGraphPath,
      newGraph,
      leafNodes: [...trackedR2()],
      oldTree,
      revision: { old_commit: "old", new_commit: "new", repo_path: path.join(tmp, "repo") },
      generatedRepoName: "repo",
    });
    assert.equal(result.outcome, "incremental");
    assert.ok(fs.existsSync(path.join(docsDir, "update_record.json")));
    assert.equal(JSON.parse(fs.readFileSync(path.join(docsDir, "module_tree.json"), "utf8")).storage, undefined);
    assert.equal(fs.existsSync(path.join(docsDir, "storage.md")), false);
    assert.ok(fs.existsSync(path.join(docsDir, "auth.md")));
    assert.ok(fs.existsSync(path.join(docsDir, "overview.md")));
    assert.ok(result.record.pages_removed.includes("storage"));
    assert.ok(result.record.active.some((entry) => String(entry.leaf) === "core/auth"));
    assert.ok(result.record.reports["core/auth"]);
    assert.equal(result.record.repair.removed.length, 1);
    assert.ok(result.record.verdicts.some((verdict) => verdict.page === "storage" && verdict.verdict === "delete"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("runIncrementalUpdate supports tool-calling update agents with write-set enforcement", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-update-tools-"));
  try {
    const docsDir = path.join(tmp, "docs");
    const oldGraph = graphR1();
    const newGraph = graphR1();
    newGraph[REFRESH] = node(REFRESH, "function", "def refresh(self, force=False):\n    return new_token(force)\n", ["self", "force"]);
    const oldTree = treeR1();
    const oldGraphPath = await setupOrchestrator(docsDir, oldTree, PAGES_R1, oldGraph);
    const updateOptions = defaultUpdateOptions();
    updateOptions.tau_full = 2;
    updateOptions.tau_tree = 2;
    const toolCalls = [];
    let turn = 0;
    const llm = {
      provider: "fake",
      model: "fake-model",
      complete: async () => "",
      turn: async (request) => {
        turn += 1;
        const messages = request.messages;
        if (turn === 1) {
          return {
            text: "",
            toolCalls: [
              { id: "call-1", name: "str_replace_editor", arguments: { command: "insert", path: "auth.md", insert_line: 2, new_str: "Patched auth line" } },
              { id: "call-2", name: "str_replace_editor", arguments: { command: "insert", path: "storage.md", insert_line: 2, new_str: "Illegal edit" } },
            ],
            stopReason: "tool_calls",
            provider: "fake",
            model: "fake-model",
            usage: { inputTokens: 20, outputTokens: 5, requests: 1 },
          };
        }
        const toolResults = messages.filter((message) => message.role === "tool").map((message) => message.content);
        toolCalls.push(...toolResults);
        return {
          text: '```json\n{"verdicts":{"auth.md":{"verdict":"patch","reason":"patched"},"api.md":{"verdict":"no-op","reason":"unchanged"}},"notes":""}\n```',
          toolCalls: [],
          stopReason: "end_turn",
          provider: "fake",
          model: "fake-model",
          usage: { inputTokens: 10, outputTokens: 4, requests: 1 },
        };
      },
    };
    const result = await runIncrementalUpdate({
      files: new NodeFileStore(),
      clock: { now: () => new Date("2026-12-16T12:00:00.000Z"), nowMs: () => 1_000_000 },
      docsDir,
      layout: "hierarchical",
      options: updateOptionsFor({ repo_path: path.join(tmp, "repo"), output_dir: docsDir }),
      updateOptions,
      oldGraphPath,
      newGraph,
      leafNodes: [...trackedR2()],
      oldTree,
      llm,
      revision: { old_commit: "old", new_commit: "new", repo_path: path.join(tmp, "repo") },
      generatedRepoName: "repo",
    });
    assert.equal(result.outcome, "incremental");
    assert.ok(fs.readFileSync(path.join(docsDir, "auth.md"), "utf8").includes("Patched auth line"));
    assert.equal(fs.readFileSync(path.join(docsDir, "storage.md"), "utf8").includes("Illegal edit"), false);
    assert.ok(toolCalls.some((text) => text.includes("not in this agent's write set")));
    assert.ok(result.record.calls.some((call) => call.kind === "leaf_agent" || call.kind === "rewrite"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
