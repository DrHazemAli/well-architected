import { sha256Hex } from "../../../kernel/hash.js";
import type { Clock } from "../../../kernel/clock.js";
import type { FileStore } from "../../../kernel/files.js";
import { isAbsolutePath, joinPath, relativePosixPath, resolvePath } from "../../../kernel/paths.js";
import type { ModelMessage, ModelToolSpec } from "../../../platform/model.js";
import {
  DEFAULT_UPDATE_RUNG,
  UPDATE_RUNGS,
  type GraphDiff,
  type ModuleTree,
  type PageVerdict,
  type UpdateOptions,
  UpdateRecordData,
  WikiNode,
  WikiOptions,
} from "../domain/types.js";
import { diffChangedIds, diffCounts, diffGraphs } from "../domain/diff.js";
import {
  ancestors,
  addComponent,
  collectModuleIds,
  componentFiles,
  copyTree,
  getModuleTokenCount,
  insertLeaf,
  isLeafModule,
  iterTreePaths,
  leafDependents,
  moduleAt,
  ownerMap,
  pruneEmpty,
  removeComponent,
  renameComponent,
  resolveOwner,
  trackedIds,
  unitPaths,
  virtualWholeRepoTree,
} from "../domain/graph.js";
import { resolveUniqueName } from "../domain/naming.js";
import { moduleDocRelpath, OVERVIEW_FILENAME, OVERVIEW_STEM } from "../domain/layout.js";
import { validateMermaidContent, formatMermaidReport } from "../domain/mermaid.js";
import { formatRoutingPrompt, formatStaleFixSystemPrompt, formatStalePrompt, formatUpdateSystemPrompt } from "../domain/prompts.js";
import { clusteringCacheScope, clusteringInputTokenCount, clusterModules } from "./clustering.js";
import {
  changedPages,
  ensureDir,
  findDoc,
  listDocFiles,
  loadModuleTree,
  removeDocFile,
  pageHashes,
  organizeDocs,
  writeJsonFile,
} from "./docs.js";
import {
  buildReferenceIndex as buildRefIndex,
  generateSingleModulePage,
  inverseReferenceIndex,
  renderDeterministicPage,
  type GenerationDeps,
  type WikiLlm,
} from "./generation.js";
import { loadGraph } from "./graphStore.js";

export function defaultUpdateOptions(rung: string = DEFAULT_UPDATE_RUNG): UpdateOptions {
  const base: UpdateOptions = {
    rung,
    tau_ren: 0.95,
    max_diff_tokens: 8000,
    tau_nb: 0.5,
    tau_grow: 0.33,
    k_hop: 1,
    tau_full: 0.5,
    tau_tree: 0.3,
    use_ownership_closure: true,
    use_routing_agent: true,
    use_growth_recluster: true,
    use_up: true,
    agent_may_patch_leaf: true,
    agent_patches_related: true,
    use_stale_scan: true,
  };
  if (rung === "1") {
    return { ...base, use_routing_agent: false, use_growth_recluster: false, use_up: false, agent_may_patch_leaf: false, agent_patches_related: false, use_stale_scan: false, use_ownership_closure: false };
  }
  if (rung === "2") return { ...base, agent_may_patch_leaf: false };
  if (rung === "3b") return { ...base, k_hop: 2 };
  return base;
}

export function updateOptionsFromRung(rung: string, overrides: Partial<UpdateOptions> = {}): UpdateOptions {
  if (!(UPDATE_RUNGS as readonly string[]).includes(rung)) throw new Error(`Unsupported update rung: ${rung}`);
  const base = defaultUpdateOptions(rung);
  return {
    ...base,
    ...(overrides.rung !== undefined ? { rung: overrides.rung } : {}),
    ...(overrides.tau_ren !== undefined ? { tau_ren: overrides.tau_ren } : {}),
    ...(overrides.max_diff_tokens !== undefined ? { max_diff_tokens: overrides.max_diff_tokens } : {}),
    ...(overrides.tau_nb !== undefined ? { tau_nb: overrides.tau_nb } : {}),
    ...(overrides.tau_grow !== undefined ? { tau_grow: overrides.tau_grow } : {}),
    ...(overrides.k_hop !== undefined ? { k_hop: overrides.k_hop } : {}),
    ...(overrides.tau_full !== undefined ? { tau_full: overrides.tau_full } : {}),
    ...(overrides.tau_tree !== undefined ? { tau_tree: overrides.tau_tree } : {}),
    ...(overrides.use_ownership_closure !== undefined ? { use_ownership_closure: overrides.use_ownership_closure } : {}),
    ...(overrides.use_routing_agent !== undefined ? { use_routing_agent: overrides.use_routing_agent } : {}),
    ...(overrides.use_growth_recluster !== undefined ? { use_growth_recluster: overrides.use_growth_recluster } : {}),
    ...(overrides.use_up !== undefined ? { use_up: overrides.use_up } : {}),
    ...(overrides.agent_may_patch_leaf !== undefined ? { agent_may_patch_leaf: overrides.agent_may_patch_leaf } : {}),
    ...(overrides.agent_patches_related !== undefined ? { agent_patches_related: overrides.agent_patches_related } : {}),
    ...(overrides.use_stale_scan !== undefined ? { use_stale_scan: overrides.use_stale_scan } : {}),
  };
}

export interface RoutingDecision {
  component_id: string;
  action: string;
  leaf?: string | undefined;
  leaf_path?: string[] | null | undefined;
  new_leaf?: string | undefined;
  parent?: string | undefined;
  reason?: string | undefined;
}

export type OrphanRouter = (
  orphans: string[],
  context: { tree: ModuleTree; owner: Map<string, string[]>; graph: Record<string, WikiNode>; allowCreate: boolean; purpose?: string },
) => Promise<RoutingDecision[]>;

export function reverseEdges(graph: Readonly<Record<string, WikiNode>>): Map<string, Set<string>> {
  const reverse = new Map<string, Set<string>>();
  for (const [id, node] of Object.entries(graph)) {
    for (const dep of node.depends_on ?? []) {
      const set = reverse.get(dep) ?? new Set<string>();
      set.add(id);
      reverse.set(dep, set);
    }
  }
  return reverse;
}

function dirnameOf(rel: string): string {
  const index = rel.lastIndexOf("/");
  return index < 0 ? "" : rel.slice(0, index);
}

function routeByRules(
  cid: string,
  node: WikiNode,
  owner: ReadonlyMap<string, string[]>,
  newGraph: Readonly<Record<string, WikiNode>>,
  options: UpdateOptions,
): { rule: string; leaf_path: string[]; detail: string } | null {
  const sameFile = new Map<string, number>();
  for (const [id, other] of Object.entries(newGraph)) {
    if (!owner.has(id) || other.relative_path !== node.relative_path) continue;
    const path = owner.get(id)!.join("/");
    sameFile.set(path, (sameFile.get(path) ?? 0) + 1);
  }
  if (sameFile.size > 0) {
    const [winner, count] = [...sameFile.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]!;
    return { rule: "1:same_file", leaf_path: winner.split("/"), detail: `${count} tracked components in file` };
  }
  const directory = dirnameOf(node.relative_path);
  const dirOwners = new Set<string>();
  for (const [id, other] of Object.entries(newGraph)) {
    if (!owner.has(id)) continue;
    if (dirnameOf(other.relative_path) === directory) dirOwners.add(owner.get(id)!.join("/"));
  }
  if (dirOwners.size === 1) return { rule: "2:same_dir", leaf_path: [...dirOwners][0]!.split("/"), detail: `dir '${directory}'` };
  const reverseUsers = new Set<string>();
  for (const [otherId, otherNode] of Object.entries(newGraph)) {
    if ((otherNode.depends_on ?? []).includes(cid)) reverseUsers.add(otherId);
  }
  const neighbours = new Set<string>();
  for (const candidate of new Set([...(node.depends_on ?? []), ...reverseUsers])) {
    if (resolveOwner(owner, candidate) !== null) neighbours.add(candidate);
  }
  if (neighbours.size > 0) {
    const votes = new Map<string, number>();
    for (const neighbour of neighbours) {
      const path = resolveOwner(owner, neighbour)!.join("/");
      votes.set(path, (votes.get(path) ?? 0) + 1);
    }
    const [winner, count] = [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]!;
    const share = count / neighbours.size;
    if (share >= options.tau_nb) {
      return { rule: "3:neighbor_majority", leaf_path: winner.split("/"), detail: `${count}/${neighbours.size} neighbours (${share.toFixed(2)})` };
    }
  }
  return null;
}

export interface RepairRouting {
  component_id: string;
  rule: string;
  leaf_path: string[] | null;
  new_leaf: boolean;
  detail: string;
}

export interface RepairResult {
  tree: ModuleTree;
  renamed: Record<string, string>;
  removed: Array<{ component_id: string; leaf_path: string[] }>;
  routing: RepairRouting[];
  orphans: string[];
  deleted_nodes: string[][];
  created_leaves: string[][];
  growth: Record<string, number>;
  growth_flagged: string[][];
  entered: Record<string, string[]>;
  left: Record<string, string[]>;
}

function repairToRecord(repair: RepairResult): Record<string, unknown> {
  return {
    renamed: Object.fromEntries(Object.entries(repair.renamed).sort(([a], [b]) => a.localeCompare(b))),
    removed: repair.removed.map((item) => ({ component_id: item.component_id, leaf_path: [...item.leaf_path] })),
    routing: repair.routing.map((item) => ({ ...item, leaf_path: item.leaf_path === null ? null : [...item.leaf_path] })),
    orphans: [...repair.orphans].sort(),
    deleted_nodes: repair.deleted_nodes.map((path) => [...path]),
    created_leaves: repair.created_leaves.map((path) => [...path]),
    growth: Object.fromEntries(Object.entries(repair.growth).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, Math.round(value * 10000) / 10000])),
    growth_flagged: repair.growth_flagged.map((path) => [...path]),
  };
}

export async function repairTree(
  oldTree: ModuleTree,
  diff: GraphDiff,
  newGraph: Readonly<Record<string, WikiNode>>,
  trackedNew: ReadonlySet<string>,
  options: UpdateOptions,
  routeOrphans?: OrphanRouter,
  componentsForRules: Readonly<Record<string, WikiNode>> = newGraph,
): Promise<RepairResult> {
  const tree = copyTree(oldTree);
  const before = new Map<string, Set<string>>();
  for (const entry of iterTreePaths(tree)) before.set(entry.path.join("/"), new Set(entry.info.components ?? []));
  const result: RepairResult = {
    tree,
    renamed: { ...diff.renamed },
    removed: [],
    routing: [],
    orphans: [],
    deleted_nodes: [],
    created_leaves: [],
    growth: {},
    growth_flagged: [],
    entered: {},
    left: {},
  };
  for (const [oldId, newId] of Object.entries(diff.renamed)) {
    if (renameComponent(tree, oldId, newId).length > 0) result.renamed[oldId] = newId;
    else delete result.renamed[oldId];
  }
  const ownerBefore = ownerMap(tree);
  for (const cid of [...diff.deleted].sort()) {
    if (ownerBefore.has(cid)) {
      removeComponent(tree, cid);
      result.removed.push({ component_id: cid, leaf_path: ownerBefore.get(cid)! });
    }
  }
  result.deleted_nodes = pruneEmpty(tree);
  if (Object.keys(tree).length === 0 && Object.keys(oldTree).length === 1 && Object.hasOwn(oldTree, OVERVIEW_STEM)) {
    tree.overview = { components: [], children: {} };
  }
  const owner = ownerMap(tree);
  const toRoute = [...diff.added].filter((cid) => trackedNew.has(cid) && Object.hasOwn(newGraph, cid)).sort();
  let orphans: string[] = [];
  for (const cid of toRoute) {
    const node = newGraph[cid];
    if (!node) continue;
    const decision = routeByRules(cid, node, owner, newGraph, options);
    if (!decision) { orphans.push(cid); continue; }
    addComponent(tree, decision.leaf_path, cid);
    owner.set(cid, decision.leaf_path);
    result.routing.push({ component_id: cid, rule: decision.rule, leaf_path: decision.leaf_path, new_leaf: false, detail: decision.detail });
  }
  for (const cid of [...diff.added].filter((cid) => !trackedNew.has(cid)).sort()) {
    result.routing.push({ component_id: cid, rule: "untracked", leaf_path: null, new_leaf: false, detail: "not a selected leaf node" });
  }
  if (orphans.length > 0 && routeOrphans && options.use_routing_agent) {
    let decisions: RoutingDecision[] = [];
    try {
      decisions = await routeOrphans(orphans, { tree, owner, graph: componentsForRules as Record<string, WikiNode>, allowCreate: true });
    } catch {
      decisions = [];
    }
    const byId = new Map(decisions.map((decision) => [decision.component_id, decision]));
    for (const cid of orphans) {
      const decision = byId.get(cid);
      if (!decision || decision.leaf_path === undefined && !decision.leaf && !decision.new_leaf) {
        result.routing.push({ component_id: cid, rule: "4:routing_agent", leaf_path: null, new_leaf: false, detail: decision?.reason ?? "agent left untracked" });
        result.orphans.push(cid);
        continue;
      }
      if (decision.action === "untracked" || (!decision.leaf && !decision.new_leaf && decision.action !== "create")) {
        result.routing.push({ component_id: cid, rule: "4:routing_agent", leaf_path: null, new_leaf: false, detail: decision.reason ?? "untracked by agent" });
        continue;
      }
      if (decision.action === "create" && decision.new_leaf) {
        const parentName = decision.parent;
        let parentPath: string[] = [];
        if (parentName) {
          const all = iterTreePaths(tree);
          const parentEntry = all.find((entry) => entry.path.join("/") === parentName) ?? all.find((entry) => entry.path[entry.path.length - 1] === parentName);
          if (parentEntry) parentPath = isLeafModule(parentEntry.info) ? parentEntry.path.slice(0, -1) : parentEntry.path;
          else {
            result.routing.push({ component_id: cid, rule: "4:routing_agent", leaf_path: null, new_leaf: false, detail: `unknown parent ${parentName}` });
            result.orphans.push(cid);
            continue;
          }
        }
        const taken = new Set(iterTreePaths(tree).map((entry) => entry.path[entry.path.length - 1]!));
        const name = resolveUniqueName(decision.new_leaf.replace(/[^\w.-]+/g, "_") || "module", parentPath[parentPath.length - 1] ?? null, taken);
        const node = newGraph[cid]!;
        const newPath = insertLeaf(tree, parentPath, name, [], dirnameOf(node.relative_path) || ".");
        addComponent(tree, newPath, cid);
        owner.set(cid, newPath);
        result.created_leaves.push(newPath);
        result.routing.push({ component_id: cid, rule: "4:routing_agent", leaf_path: newPath, new_leaf: true, detail: decision.reason ?? "" });
        continue;
      }
      if (decision.leaf) {
        const all = iterTreePaths(tree);
        const entry = all.find((item) => item.path.join("/") === decision.leaf) ?? all.find((item) => item.path[item.path.length - 1] === decision.leaf);
        if (!entry || !isLeafModule(entry.info)) {
          result.routing.push({ component_id: cid, rule: "4:routing_agent", leaf_path: null, new_leaf: false, detail: `${decision.leaf} is not a leaf` });
          result.orphans.push(cid);
          continue;
        }
        addComponent(tree, entry.path, cid);
        owner.set(cid, entry.path);
        result.routing.push({ component_id: cid, rule: "4:routing_agent", leaf_path: entry.path, new_leaf: false, detail: decision.reason ?? "" });
        continue;
      }
      result.routing.push({ component_id: cid, rule: "4:routing_agent", leaf_path: null, new_leaf: false, detail: decision.reason ?? "untracked by agent" });
      result.orphans.push(cid);
    }
  } else if (orphans.length > 0) {
    for (const cid of orphans) result.routing.push({ component_id: cid, rule: "4:routing_agent", leaf_path: null, new_leaf: false, detail: routeOrphans ? "routing agent disabled" : "no routing agent" });
    result.orphans.push(...orphans);
  }
  const after = new Map<string, Set<string>>();
  for (const entry of iterTreePaths(tree)) after.set(entry.path.join("/"), new Set(entry.info.components ?? []));
  for (const entry of iterTreePaths(tree)) {
    const key = entry.path.join("/");
    const was = before.get(key) ?? new Set<string>();
    const now = after.get(key) ?? new Set<string>();
    const entered = [...now].filter((id) => !was.has(id)).sort();
    const left = [...was].filter((id) => !now.has(id)).sort();
    if (entered.length > 0) result.entered[key] = entered;
    if (left.length > 0) result.left[key] = left;
    if (!isLeafModule(entry.info) || entered.length === 0 || now.size === 0) continue;
    const growth = entered.length / now.size;
    result.growth[key] = Math.round(growth * 1000) / 1000;
    if (!result.created_leaves.some((path) => path.join("/") === key) && growth >= options.tau_grow) result.growth_flagged.push(entry.path);
  }
  for (const [key, was] of before) if (!after.has(key) && was.size > 0) result.left[key] = [...was].sort();
  return result;
}

export interface LeafReport {
  leaf_path: string[];
  mode: "edit" | "create" | "delete";
  own: string[];
  adopted: Record<string, string>;
  up: string[];
  context: string[];
  refch: string[];
  entered: string[];
  left: string[];
  children_added: string[];
  children_removed: string[];
  reclustered: boolean;
  page: string;
}

function reportToRecord(report: LeafReport): Record<string, unknown> {
  return { ...report, leaf_path: [...report.leaf_path] };
}

const MIN_BARE_NAME_LEN = 5;

function nameCounts(graph: Readonly<Record<string, WikiNode>>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const node of Object.values(graph)) if (node.name) counts.set(node.name, (counts.get(node.name) ?? 0) + 1);
  return counts;
}

function uniqueNamesOf(graph: Readonly<Record<string, WikiNode>>, ids: ReadonlySet<string>): Set<string> {
  const counts = nameCounts(graph);
  const result = new Set<string>();
  for (const id of ids) {
    const node = graph[id];
    if (!node?.name) continue;
    if (node.name.length >= MIN_BARE_NAME_LEN && counts.get(node.name) === 1) result.add(node.name);
  }
  return result;
}

export interface ReferenceIndexEntry {
  links: string[];
  ids: string[];
  names: string[];
}

export function buildReports(
  diff: GraphDiff,
  oldTree: ModuleTree,
  newTree: ModuleTree,
  oldGraph: Readonly<Record<string, WikiNode>>,
  newGraph: Readonly<Record<string, WikiNode>>,
  referenceIndex: Readonly<Record<string, ReferenceIndexEntry>> | null,
  repair: RepairResult,
  options: UpdateOptions,
  reclustered: ReadonlySet<string> = new Set(),
  adopted: Record<string, { leaf_path: string[]; rule: string }> = {},
): Record<string, LeafReport> {
  const oldOwner = ownerMap(oldTree);
  const newOwner = ownerMap(newTree);
  const oldUnits = new Set(unitPaths(oldTree).map((path) => path.join("/")));
  const reports: Record<string, LeafReport> = {};
  for (const path of unitPaths(newTree)) {
    const key = path.join("/");
    reports[key] = {
      leaf_path: path,
      mode: "edit",
      own: [],
      adopted: {},
      up: [],
      context: [],
      refch: [],
      entered: [],
      left: [],
      children_added: [],
      children_removed: [],
      reclustered: reclustered.has(key),
      page: path[path.length - 1]!,
    };
  }
  for (const cid of [...new Set([...diffChangedIds(diff), ...diff.deleted])].sort()) {
    const owners = new Map<string, string[]>();
    const direct = resolveOwner(newOwner, cid);
    if (direct) owners.set(direct.join("/"), direct);
    const oldDirect = resolveOwner(oldOwner, cid);
    if (oldDirect) owners.set(oldDirect.join("/"), oldDirect);
    const record = diff.records[cid];
    if (record?.old_id) {
      const renamedOwner = resolveOwner(oldOwner, record.old_id);
      if (renamedOwner) owners.set(renamedOwner.join("/"), renamedOwner);
    }
    if (owners.size === 0 && adopted[cid]) owners.set(adopted[cid]!.leaf_path.join("/"), adopted[cid]!.leaf_path);
    for (const [key, path] of owners) {
      const report = reports[key];
      if (!report) continue;
      if (!report.own.includes(cid)) report.own.push(cid);
      if (adopted[cid]) report.adopted[cid] = adopted[cid]!.rule;
      void path;
    }
  }
  const contractMoved = new Set([...diff.interface, ...diff.deleted, ...Object.values(diff.renamed)]);
  if (options.use_up && contractMoved.size > 0) {
    const reverseOld = reverseEdges(oldGraph);
    const reverseNew = reverseEdges(newGraph);
    const oldIdsOfRenames = new Map<string, string>();
    for (const [oldId, newId] of Object.entries(diff.renamed)) oldIdsOfRenames.set(newId, oldId);
    for (const cid of contractMoved) {
      const frontier = new Set<string>([cid]);
      const oldCid = oldIdsOfRenames.get(cid);
      if (oldCid) frontier.add(oldCid);
      const seen = new Set<string>();
      for (let hop = 0; hop < Math.max(1, options.k_hop); hop += 1) {
        const next = new Set<string>();
        for (const item of frontier) {
          for (const user of reverseOld.get(item) ?? []) next.add(user);
          for (const user of reverseNew.get(item) ?? []) next.add(user);
        }
        const newUsers = [...next].filter((user) => !seen.has(user));
        for (const user of newUsers) seen.add(user);
        for (const user of newUsers) maybeAddUp(user);
        if (next.size === 0) break;
        frontier.clear();
        for (const user of next) frontier.add(user);
      }
      function maybeAddUp(user: string): void {
        const owner = resolveOwner(newOwner, user) ?? resolveOwner(oldOwner, user);
        if (!owner) return;
        const report = reports[owner.join("/")];
        if (!report) return;
        const ownLeaf = resolveOwner(newOwner, cid) ?? (oldCid ? resolveOwner(oldOwner, oldCid) : null);
        if (ownLeaf && owner.join("/") === ownLeaf.join("/")) return;
        if (!report.up.includes(cid)) report.up.push(cid);
      }
    }
  }
  const reverseOldAll = reverseEdges(oldGraph);
  const reverseNewAll = reverseEdges(newGraph);
  for (const cid of diffChangedIds(diff)) {
    const owned = resolveOwner(newOwner, cid) ?? resolveOwner(oldOwner, cid) ?? adopted[cid]?.leaf_path;
    if (owned) continue;
    const neighbours = new Set<string>();
    for (const graph of [oldGraph, newGraph]) {
      const node = graph[cid];
      if (node) for (const dep of node.depends_on ?? []) neighbours.add(dep);
    }
    for (const user of reverseOldAll.get(cid) ?? []) neighbours.add(user);
    for (const user of reverseNewAll.get(cid) ?? []) neighbours.add(user);
    for (const neighbour of neighbours) {
      const owner = resolveOwner(newOwner, neighbour) ?? resolveOwner(oldOwner, neighbour);
      if (!owner) continue;
      const report = reports[owner.join("/")];
      if (report && !report.context.includes(cid)) report.context.push(cid);
    }
  }
  if (referenceIndex) {
    const deletedPages = new Set(repair.deleted_nodes.map((path) => path[path.length - 1]!));
    const goneNames = new Set<string>();
    for (const name of uniqueNamesOf(oldGraph, new Set([...diff.deleted, ...Object.keys(diff.renamed)]))) goneNames.add(name);
    for (const name of uniqueNamesOf(newGraph, new Set([...diff.interface, ...Object.values(diff.renamed)]))) goneNames.add(name);
    const changedIds = new Set([...diffChangedIds(diff), ...diff.deleted, ...Object.keys(diff.renamed)]);
    for (const report of Object.values(reports)) {
      const refs = referenceIndex[report.page];
      if (!refs) continue;
      const hits: string[] = [];
      for (const id of refs.ids ?? []) if (changedIds.has(id)) hits.push(id);
      for (const link of refs.links ?? []) if (deletedPages.has(link)) hits.push(`${link}.md`);
      for (const name of refs.names ?? []) if (goneNames.has(name)) hits.push(name);
      const ownSet = new Set(report.own);
      report.refch = [...new Set(hits.filter((hit) => !ownSet.has(hit)))].sort();
    }
  }
  for (const report of Object.values(reports)) {
    const key = report.leaf_path.join("/");
    report.entered = [...(repair.entered[key] ?? [])];
    report.left = [...(repair.left[key] ?? [])];
    const oldNode = moduleAt(oldTree, report.leaf_path);
    const newNode = moduleAt(newTree, report.leaf_path);
    const oldChildren = new Set(Object.keys(oldNode?.children ?? {}));
    const newChildren = new Set(Object.keys(newNode?.children ?? {}));
    report.children_added = [...newChildren].filter((name) => !oldChildren.has(name)).sort();
    report.children_removed = [...oldChildren].filter((name) => !newChildren.has(name)).sort();
    if (repair.created_leaves.some((path) => path.join("/") === key)) report.mode = "create";
    else if (!oldUnits.has(key) && !report.reclustered) report.mode = oldNode === undefined ? "create" : "edit";
  }
  for (const path of repair.deleted_nodes) {
    const key = path.join("/");
    if (reports[key]) continue;
    const oldNode = moduleAt(oldTree, path);
    const oldComponents = oldNode?.components ?? [];
    reports[key] = {
      leaf_path: path,
      mode: "delete",
      own: oldComponents.filter((id) => diff.deleted.includes(id)),
      adopted: {},
      up: [],
      context: [],
      refch: [],
      entered: [],
      left: [...(repair.left[key] ?? oldComponents)].sort(),
      children_added: [],
      children_removed: [],
      reclustered: false,
      page: path[path.length - 1]!,
    };
  }
  return reports;
}

export function reportIsEmpty(report: LeafReport): boolean {
  return report.own.length === 0 && report.up.length === 0 && report.refch.length === 0
    && report.entered.length === 0 && report.left.length === 0 && report.children_added.length === 0
    && report.children_removed.length === 0 && !report.reclustered;
}

export function activeReports(reports: Readonly<Record<string, LeafReport>>): LeafReport[] {
  return Object.values(reports).filter((report) => !reportIsEmpty(report) || report.mode !== "edit");
}

export function fallbackRatios(
  reports: Readonly<Record<string, LeafReport>>,
  newTree: ModuleTree,
  repair: RepairResult,
  reclustered: ReadonlySet<string> = new Set(),
): Record<string, number> {
  const nLeaves = Math.max(1, unitPaths(newTree).length);
  const active = activeReports(reports).length;
  const structural = repair.created_leaves.length + repair.deleted_nodes.length + reclustered.size;
  return { r_leaf: active / nLeaves, r_tree: structural / nLeaves, n_active: active, n_leaves: nLeaves, n_structural: structural };
}

export function orderActive(
  active: readonly LeafReport[],
  newTree: ModuleTree,
  newGraph: Readonly<Record<string, WikiNode>>,
): LeafReport[] {
  const preorder = new Map<string, number>();
  unitPaths(newTree).forEach((path, index) => preorder.set(path.join("/"), index));
  const dep = leafDependents(newTree, newGraph);
  const activeByKey = new Map(active.map((report) => [report.leaf_path.join("/"), report]));
  const indegree = new Map<string, number>();
  for (const key of activeByKey.keys()) indegree.set(key, 0);
  const usersOf = new Map<string, Set<string>>();
  for (const key of activeByKey.keys()) usersOf.set(key, new Set());
  for (const [used, users] of dep) {
    if (!activeByKey.has(used)) continue;
    for (const user of users) {
      if (activeByKey.has(user) && user !== used) {
        usersOf.get(used)!.add(user);
        indegree.set(user, (indegree.get(user) ?? 0) + 1);
      }
    }
  }
  const order: LeafReport[] = [];
  const remaining = new Set(activeByKey.keys());
  while (remaining.size > 0) {
    let ready = [...remaining].filter((key) => (indegree.get(key) ?? 0) === 0).sort((a, b) => (preorder.get(a) ?? 1e9) - (preorder.get(b) ?? 1e9) || a.localeCompare(b));
    if (ready.length === 0) ready = [[...remaining].sort((a, b) => (preorder.get(a) ?? 1e9) - (preorder.get(b) ?? 1e9) || a.localeCompare(b))[0]!];
    const next = ready[0]!;
    order.push(activeByKey.get(next)!);
    remaining.delete(next);
    for (const user of usersOf.get(next) ?? []) if (remaining.has(user)) indegree.set(user, (indegree.get(user) ?? 0) - 1);
  }
  return order;
}

export interface Adoption {
  decision: RoutingDecision;
  deleted: boolean;
}

export async function closeOwnership(
  diff: GraphDiff,
  oldTree: ModuleTree,
  newTree: ModuleTree,
  oldGraph: Readonly<Record<string, WikiNode>>,
  newGraph: Readonly<Record<string, WikiNode>>,
  options: UpdateOptions,
  routeOrphans?: OrphanRouter,
  repair?: RepairResult,
): Promise<Record<string, { leaf_path: string[]; rule: string; detail?: string; deleted?: boolean }>> {
  if (!options.use_ownership_closure) return {};
  const oldOwner = ownerMap(oldTree);
  const newOwner = ownerMap(newTree);
  const leftOut = new Set<string>();
  if (repair) for (const decision of repair.routing) if (decision.leaf_path === null) leftOut.add(decision.component_id);
  const candidates = [...new Set([...diffChangedIds(diff), ...diff.deleted])].sort().filter((cid) => {
    if (leftOut.has(cid)) return false;
    return resolveOwner(newOwner, cid) === null && resolveOwner(oldOwner, cid) === null;
  });
  if (candidates.length === 0) return {};
  const adopted: Record<string, { leaf_path: string[]; rule: string; detail?: string; deleted?: boolean }> = {};
  const unplaced: string[] = [];
  for (const cid of candidates) {
    const deleted = !Object.hasOwn(newGraph, cid) && Object.hasOwn(oldGraph, cid);
    const graph = deleted ? oldGraph : newGraph;
    const owner = deleted ? oldOwner : newOwner;
    const node = graph[cid];
    if (!node) continue;
    const decision = routeByRules(cid, node, owner, graph, options);
    if (!decision) { if (!deleted) unplaced.push(cid); continue; }
    adopted[cid] = { leaf_path: decision.leaf_path, rule: decision.rule, detail: decision.detail, deleted };
  }
  if (unplaced.length > 0 && routeOrphans && options.use_routing_agent) {
    let decisions: RoutingDecision[] = [];
    try {
      decisions = await routeOrphans(unplaced, { tree: newTree, owner: newOwner, graph: newGraph as Record<string, WikiNode>, allowCreate: false, purpose: "ownership" });
    } catch {
      decisions = [];
    }
    for (const decision of decisions) {
      if (!unplaced.includes(decision.component_id) || adopted[decision.component_id]) continue;
      if (!decision.leaf && !decision.leaf_path) continue;
      const leaf = decision.leaf ?? decision.leaf_path?.join("/") ?? "";
      const all = iterTreePaths(newTree);
      const entry = all.find((item) => item.path.join("/") === leaf) ?? all.find((item) => item.path[item.path.length - 1] === leaf);
      if (!entry || !isLeafModule(entry.info)) continue;
      adopted[decision.component_id] = { leaf_path: entry.path, rule: "4:routing_agent", detail: decision.reason ?? "" };
    }
  }
  return adopted;
}

function parseJsonCandidates(text: string): string[] {
  const candidates: string[] = [];
  const fence = /```(?:json)?\s*(\{[\s\S]*?\})\s*```/g;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(text)) !== null) candidates.push(match[1]!);
  for (const key of ["verdicts", "decisions", "pages"]) {
    let idx = text.lastIndexOf(`"${key}"`);
    while (idx !== -1) {
      const start = text.lastIndexOf("{", idx);
      if (start !== -1) {
        let depth = 0;
        let inString = false;
        let escaped = false;
        for (let i = start; i < text.length; i += 1) {
          const ch = text[i]!;
          if (inString) {
            if (escaped) escaped = false;
            else if (ch === "\\") escaped = true;
            else if (ch === '"') inString = false;
          } else if (ch === '"') inString = true;
          else if (ch === "{") depth += 1;
          else if (ch === "}") {
            depth -= 1;
            if (depth === 0) { candidates.push(text.slice(start, i + 1)); break; }
          }
        }
      }
      idx = text.lastIndexOf(`"${key}"`, idx - 1);
    }
  }
  return candidates;
}

export function parseJsonBlock(text: string): Record<string, unknown> | null {
  for (const candidate of parseJsonCandidates(text).reverse()) {
    try {
      const data = JSON.parse(candidate) as unknown;
      if (typeof data === "object" && data !== null && !Array.isArray(data)) return data as Record<string, unknown>;
    } catch { /* continue */ }
  }
  return null;
}

export function parseVerdicts(text: string): { verdicts: Record<string, { verdict: string; reason: string }>; notes: string } {
  const data = parseJsonBlock(text) ?? {};
  const raw = data.verdicts;
  const verdicts: Record<string, { verdict: string; reason: string }> = {};
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    for (const [page, value] of Object.entries(raw as Record<string, unknown>)) {
      let stem = page.replaceAll("\\", "/").split("/").pop() ?? page;
      if (stem.endsWith(".md")) stem = stem.slice(0, -3);
      if (typeof value === "string") verdicts[stem] = { verdict: value.trim().toLowerCase(), reason: "" };
      else if (typeof value === "object" && value !== null) {
        const record = value as Record<string, unknown>;
        verdicts[stem] = { verdict: String(record.verdict ?? "").trim().toLowerCase(), reason: String(record.reason ?? "").trim() };
      }
    }
  } else if (Array.isArray(raw)) {
    for (const value of raw) {
      if (typeof value !== "object" || value === null) continue;
      const record = value as Record<string, unknown>;
      if (typeof record.page !== "string") continue;
      let stem = record.page.replaceAll("\\", "/").split("/").pop() ?? record.page;
      if (stem.endsWith(".md")) stem = stem.slice(0, -3);
      verdicts[stem] = { verdict: String(record.verdict ?? "").trim().toLowerCase(), reason: String(record.reason ?? "").trim() };
    }
  }
  return { verdicts, notes: String(data.notes ?? "") };
}

function parsePageMap(data: Record<string, unknown> | null): Record<string, string> {
  const result: Record<string, string> = {};
  if (!data) return result;
  const raw = data.pages;
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    for (const [page, content] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof content !== "string") continue;
      let stem = page.replaceAll("\\", "/").split("/").pop() ?? page;
      if (stem.endsWith(".md")) stem = stem.slice(0, -3);
      result[stem] = content;
    }
  }
  return result;
}

function withinDir(base: string, target: string): boolean {
  const rel = relativePosixPath(resolvePath(base), resolvePath(target));
  return rel === "" || (rel !== ".." && !rel.startsWith("../") && !isAbsolutePath(rel));
}

function usageRecord(usage: { inputTokens?: number; outputTokens?: number; requests?: number; cacheReadTokens?: number; cacheWriteTokens?: number } | undefined): Record<string, unknown> | null {
  if (!usage) return null;
  return {
    input_tokens: usage.inputTokens ?? 0,
    output_tokens: usage.outputTokens ?? 0,
    requests: usage.requests ?? 0,
    ...(usage.cacheReadTokens === undefined ? {} : { cache_read_tokens: usage.cacheReadTokens }),
    ...(usage.cacheWriteTokens === undefined ? {} : { cache_write_tokens: usage.cacheWriteTokens }),
  };
}

const EDITOR_TOOL: ModelToolSpec = {
  name: "str_replace_editor",
  description: "View, create, or edit Markdown documentation pages inside the docs directory.",
  inputSchema: {
    type: "object",
    properties: {
      command: { type: "string", enum: ["view", "create", "str_replace", "insert", "undo_edit"] },
      path: { type: "string", description: "Docs-relative path, e.g. auth.md or auth/login.md" },
      file_text: { type: "string" },
      old_str: { type: "string" },
      new_str: { type: "string" },
      insert_line: { type: "integer" },
    },
    required: ["command", "path"],
    additionalProperties: false,
  },
};

const READ_COMPONENTS_TOOL: ModelToolSpec = {
  name: "read_code_components",
  description: "Read the full source code of component IDs from the fresh dependency graph.",
  inputSchema: {
    type: "object",
    properties: { component_ids: { type: "array", items: { type: "string" } } },
    required: ["component_ids"],
    additionalProperties: false,
  },
};

interface UpdateAgentOptions {
  files: FileStore;
  clock: Clock;
  docsDir: string;
  layout: "flat" | "hierarchical";
  options: WikiOptions;
  llm?: WikiLlm;
  signal?: AbortSignal;
  customInstructions?: string | undefined;
  graph: Record<string, WikiNode>;
  tree: ModuleTree;
  record: UpdateRecordData;
}

class EditorSession {
  private readonly history = new Map<string, string[]>();
  private readonly allowed: Set<string>;
  constructor(
    private readonly files: FileStore,
    private readonly docsDir: string,
    allowedPaths: readonly string[],
  ) {
    this.allowed = new Set(allowedPaths.map((path) => resolvePath(path)));
  }
  private resolve(path: string): { abs: string; rel: string } | string {
    if (path === "" || isAbsolutePath(path) || path.includes("\0")) return "path must be relative to the docs directory";
    const abs = resolvePath(this.docsDir, path);
    if (!withinDir(this.docsDir, abs)) return `path ${path} escapes the documentation directory`;
    const rel = relativePosixPath(this.docsDir, abs);
    return { abs, rel };
  }
  private checkAllowed(abs: string): string | null {
    if (this.allowed.size === 0 || this.allowed.has(abs)) return null;
    return `Path ${relativePosixPath(this.docsDir, abs)} is not in this agent's write set. Allowed: ${[...this.allowed].map((path) => relativePosixPath(this.docsDir, path)).sort().join(", ")}`;
  }
  async handle(input: Record<string, unknown>): Promise<string> {
    const command = String(input.command ?? "");
    const pathInput = String(input.path ?? "");
    const resolved = this.resolve(pathInput);
    if (typeof resolved === "string") return `ERROR: ${resolved}`;
    const { abs, rel } = resolved;
    if (command === "view") {
      if (!(await this.files.isFile(abs))) return `ERROR: File not found: ${rel}`;
      return await this.files.readText(abs);
    }
    const denied = this.checkAllowed(abs);
    if (denied) return `ERROR: ${denied}`;
    if (command === "undo_edit") {
      const stack = this.history.get(abs) ?? [];
      const previous = stack.pop();
      if (previous === undefined) return "ERROR: No edit history found.";
      await this.files.writeTextAtomic(abs, previous);
      return `Undo succeeded for ${rel}`;
    }
    if (command === "create") {
      if (await this.files.exists(abs)) return `ERROR: File already exists: ${rel}`;
      const content = String(input.file_text ?? "");
      const validation = validateMermaidContent(content, true);
      await this.files.mkdir(abs.slice(0, abs.lastIndexOf("/")) || this.docsDir, true);
      await this.files.writeTextAtomic(abs, validation.content);
      return `File created: ${rel}\n${formatMermaidReport(validation, rel)}`;
    }
    if (!(await this.files.isFile(abs))) return `ERROR: File not found: ${rel}`;
    const current = await this.files.readText(abs);
    let next = current;
    if (command === "str_replace") {
      const oldStr = String(input.old_str ?? "");
      if (oldStr === "") return "ERROR: old_str is required";
      const occurrences = current.split(oldStr).length - 1;
      if (occurrences === 0) return `ERROR: old_str not found in ${rel}`;
      if (occurrences > 1) return `ERROR: old_str appears ${occurrences} times in ${rel}; make it unique`;
      next = current.replace(oldStr, String(input.new_str ?? ""));
    } else if (command === "insert") {
      const newStr = String(input.new_str ?? "");
      if (newStr === "") return "ERROR: new_str is required";
      const lines = current.split("\n");
      const requested = Number(input.insert_line ?? 0);
      if (!Number.isFinite(requested) || requested < 0 || requested > lines.length) return "ERROR: insert_line out of range";
      lines.splice(Math.floor(requested), 0, ...newStr.split("\n"));
      next = lines.join("\n");
    } else return `ERROR: Unknown command ${command}`;
    const stack = this.history.get(abs) ?? [];
    stack.push(current);
    this.history.set(abs, stack.slice(-20));
    const validation = validateMermaidContent(next, true);
    await this.files.writeTextAtomic(abs, validation.content);
    return `Edited ${rel}\n${formatMermaidReport(validation, rel)}`;
  }
}

async function runUpdateAgent(
  agent: UpdateAgentOptions,
  args: {
    leafName: string;
    modulePath: string[];
    mode: string;
    roles: Record<string, string[]>;
    report: LeafReport | null;
    componentIds: string[];
    kind?: string;
    staleItems?: readonly StaleItem[];
    pageTexts?: Record<string, string>;
  },
): Promise<{ verdicts: Record<string, { verdict: string; reason: string }>; notes: string }> {
  const { files, docsDir, record, llm, clock } = agent;
  if (Object.keys(args.roles).length === 0) return { verdicts: {}, notes: "" };
  const pageInfo: Record<string, { rel: string; abs: string; roles: string[]; text: string }> = {};
  for (const stem of Object.keys(args.roles)) {
    const rel = await findDoc(files, docsDir, stem, agent.tree, true) ?? (stem === OVERVIEW_STEM ? OVERVIEW_FILENAME : `${stem}.md`);
    const abs = joinPath(docsDir, ...rel.split("/"));
    const text = args.pageTexts?.[stem] ?? (await files.isFile(abs) ? await files.readText(abs) : "");
    pageInfo[stem] = { rel, abs, roles: args.roles[stem] ?? [], text };
  }
  const writeSetText = Object.values(pageInfo).map((info) => `- ${info.rel} (${info.roles.join(", ")})`).join("\n") || "(empty)";
  const system = args.staleItems
    ? `${formatStaleFixSystemPrompt(agent.customInstructions)}\n\n${formatStalePrompt(args.leafName, args.staleItems)}`
    : formatUpdateSystemPrompt(agent.customInstructions);
  const userLines = [
    `Leaf module: ${args.leafName} (mode: ${args.mode})`,
    `Allowed write set:\n${writeSetText}`,
    args.report ? `Change report:\n${JSON.stringify(reportToRecord(args.report), null, 2)}` : "",
    args.staleItems ? `Stale items:\n${JSON.stringify(args.staleItems, null, 2)}` : "",
    "<CURRENT_PAGES>",
    ...Object.entries(pageInfo).map(([stem, info]) => `<PAGE stem="${stem}" path="${info.rel}">\n${info.text}\n</PAGE>`),
    "</CURRENT_PAGES>",
    "Return ONLY a fenced JSON block with this shape:",
    '{"verdicts": {"<page>.md": {"verdict": "no-op|patch|rewrite", "reason": "..."}}, "pages": {"<page>.md": "full updated Markdown content for each changed page"}, "notes": ""}',
    "Entries in pages outside the allowed write set are ignored. Return the full updated content for any page you change; omit unchanged pages.",
  ].filter(Boolean);
  const user = userLines.join("\n\n");
  const before = await pageHashes(files, docsDir);
  const started = clock.nowMs();
  let responseText = "";
  let usage: Record<string, unknown> | null = null;
  let error: string | null = null;
  const historyStack: string[] = [];
  if (llm) {
    try {
      if (typeof llm.turn === "function") {
        const editor = new EditorSession(files, docsDir, Object.values(pageInfo).map((info) => info.abs));
        const messages: ModelMessage[] = [
          { role: "system", content: system },
          { role: "user", content: user },
        ];
        const maxTurns = Math.min(40, Math.max(1, agent.options.request_limit || 12));
        let totalIn = 0, totalOut = 0, totalReq = 0, cacheRead = 0, cacheWrite = 0;
        for (let turn = 0; turn < maxTurns; turn += 1) {
          const response = await llm.turn({ messages, tools: [EDITOR_TOOL, READ_COMPONENTS_TOOL], toolChoice: "auto", maxTokens: agent.options.max_tokens, temperature: 0, promptCache: agent.options.prompt_caching ? "auto" : "off" }, agent.signal);
          if (response.usage) {
            totalIn += response.usage.inputTokens ?? 0;
            totalOut += response.usage.outputTokens ?? 0;
            totalReq += response.usage.requests ?? 0;
            cacheRead += response.usage.cacheReadTokens ?? 0;
            cacheWrite += response.usage.cacheWriteTokens ?? 0;
          }
          responseText = response.text;
          if (response.toolCalls.length === 0) break;
          messages.push({ role: "assistant", content: response.text, toolCalls: response.toolCalls });
          for (const call of response.toolCalls) {
            const input = typeof call.arguments === "object" && call.arguments !== null ? call.arguments as Record<string, unknown> : {};
            let output: string;
            let isError = false;
            if (call.name === "str_replace_editor") {
              output = await editor.handle(input);
              isError = output.startsWith("ERROR");
            } else if (call.name === "read_code_components") {
              const ids = Array.isArray(input.component_ids) ? input.component_ids.map(String) : [];
              const components: Record<string, unknown> = {};
              for (const id of ids) {
                const node = agent.graph[id];
                if (node) components[id] = { id, name: node.name, component_type: node.component_type, relative_path: node.relative_path, language: node.language, source_code: node.source_code ?? "" };
              }
              output = JSON.stringify({ components });
            } else {
              output = `ERROR: Unknown tool ${call.name}`;
              isError = true;
            }
            messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: output, isError });
          }
        }
        usage = usageRecord({ inputTokens: totalIn, outputTokens: totalOut, requests: totalReq, cacheReadTokens: cacheRead, cacheWriteTokens: cacheWrite });
      } else {
        const completeStarted = clock.nowMs();
        responseText = (await llm.complete(user, system, agent.signal)) ?? "";
        void completeStarted;
        usage = null;
      }
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
      responseText = "";
    }
  }
  const elapsed = (clock.nowMs() - started) / 1000;
  record.calls.push({ kind: args.kind ?? "leaf_agent", target: args.staleItems ? args.leafName : args.leafName, seconds: elapsed, usage, error });
  const data = parseJsonBlock(responseText);
  const pageMap = parsePageMap(data);
  const parsedVerdicts = parseVerdicts(responseText);
  if (parsedVerdicts.notes) record.detector_notes.push(`[${args.leafName}] agent notes: ${parsedVerdicts.notes.slice(0, 500)}`);

  if (pageMap && Object.keys(pageMap).length > 0) {
    for (const [stem, content] of Object.entries(pageMap)) {
      const info = pageInfo[stem];
      if (!info) {
        record.write_set_violations.push({ leaf: args.leafName, page: stem, note: "changed outside the write set" });
        continue;
      }
      const verdict = parsedVerdicts.verdicts[stem]?.verdict;
      if (args.report && stem === args.report.page && verdict === "rewrite" && args.mode === "edit") continue;
      const validation = validateMermaidContent(content, true);
      await files.mkdir(info.abs.slice(0, info.abs.lastIndexOf("/")) || docsDir, true);
      await files.writeTextAtomic(info.abs, validation.content);
    }
  }
  const after = await pageHashes(files, docsDir);
  const changed = changedPages(before, after);
  const verdicts: Record<string, { verdict: string; reason: string }> = { ...parsedVerdicts.verdicts };
  for (const stem of Object.keys(pageInfo)) {
    const v = verdicts[stem];
    const onDisk = changed.has(stem);
    let verdict: string;
    let reason: string;
    if (!v) {
      verdict = onDisk ? "patch" : "no-op";
      reason = `no verdict returned by agent${onDisk ? " (page changed on disk)" : ""}`;
    } else {
      verdict = v.verdict;
      reason = v.reason;
      if (!["no-op", "patch", "rewrite"].includes(verdict)) verdict = onDisk ? "patch" : "no-op";
      if (verdict === "no-op" && onDisk) { verdict = "patch"; reason = `${reason} [page changed on disk]`.trim(); }
      if (verdict === "patch" && !onDisk) reason = `${reason} [no change on disk]`.trim();
    }
    record.verdicts.push({ page: stem, verdict: verdict as PageVerdict["verdict"], reason, by_leaf: args.leafName, changed_on_disk: onDisk });
    if (onDisk) record.pages_written.push(stem);
    verdicts[stem] = { verdict, reason };
  }
  for (const stem of changed) {
    if (!Object.hasOwn(pageInfo, stem)) {
      record.write_set_violations.push({ leaf: args.leafName, page: stem, note: "changed outside the write set" });
    }
  }
  void historyStack;
  return { verdicts, notes: parsedVerdicts.notes };
}

export interface StaleItem {
  kind: "renamed" | "deleted" | "deleted_page";
  old: string;
  new?: string;
  replacement?: string | null;
}

export function findStaleItems(
  text: string,
  diff: GraphDiff,
  oldGraph: Readonly<Record<string, WikiNode>>,
  existingPages: ReadonlySet<string>,
  removedPages: ReadonlySet<string>,
  pageReplacements: Readonly<Record<string, string | null>>,
): StaleItem[] {
  const items: StaleItem[] = [];
  const uniqueGone = uniqueNamesOf(oldGraph, new Set([...diff.deleted, ...Object.keys(diff.renamed)]));
  for (const [oldId, newId] of Object.entries(diff.renamed)) {
    if (text.includes(oldId)) items.push({ kind: "renamed", old: oldId, new: newId });
    else {
      const oldName = oldGraph[oldId]?.name;
      const newName = newId.includes("::") ? newId.slice(newId.indexOf("::") + 2) : newId;
      if (oldName && uniqueGone.has(oldName) && oldName !== newName && text.includes(`\`${oldName}\``)) {
        items.push({ kind: "renamed", old: oldName, new: newName });
      }
    }
  }
  for (const cid of diff.deleted) {
    if (text.includes(cid)) items.push({ kind: "deleted", old: cid });
    else {
      const name = oldGraph[cid]?.name;
      if (name && uniqueGone.has(name) && text.includes(`\`${name}\``)) items.push({ kind: "deleted", old: name });
    }
  }
  const linkRe = /\]\(\s*<?([^)\s>#]+\.md)(?:#[^)]*)?>?\s*\)/g;
  let match: RegExpExecArray | null;
  while ((match = linkRe.exec(text)) !== null) {
    const target = match[1]!;
    const stem = (target.includes("/") ? target.slice(target.lastIndexOf("/") + 1) : target).slice(0, -3);
    if (removedPages.has(stem) || (!existingPages.has(stem) && !target.includes("/"))) {
      items.push({ kind: "deleted_page", old: stem, replacement: pageReplacements[stem] ?? null });
    }
  }
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.kind}\0${item.old}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function deterministicStaleFix(text: string, items: readonly StaleItem[]): string {
  let result = text;
  for (const item of items) {
    if (item.kind === "renamed" && item.new) result = result.split(item.old).join(item.new);
    else if (item.kind === "deleted_page") {
      const pattern = new RegExp(`\\[([^\\]]*)\\]\\(\\s*<?([^)\\s>#]*${item.old.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.md)(#[^)]*)?>?\\s*\\)`, "g");
      result = result.replace(pattern, (_full, label: string) => item.replacement ? `[${label}](${item.replacement}.md)` : label);
    } else if (item.kind === "deleted") {
      result = result.split(`\`${item.old}\``).join(item.old);
    }
  }
  // Remove links to pages that still don't exist if replacement points to deleted? handled above.
  return result;
}

export interface IncrementalUpdateDeps {
  files: FileStore;
  clock: Clock;
  docsDir: string;
  layout: "flat" | "hierarchical";
  options: WikiOptions;
  updateOptions: UpdateOptions;
  oldGraphPath: string;
  newGraph: Record<string, WikiNode>;
  leafNodes: string[];
  oldTree?: ModuleTree;
  llm?: WikiLlm;
  signal?: AbortSignal;
  revision: { old_commit: string | null; new_commit: string | null; repo_path: string };
  customInstructions?: string | undefined;
  retries?: number;
  usageReport?: () => Promise<Record<string, unknown>>;
  generatedRepoName?: string;
  artifactIndexText?: string;
}

function recordDefaults(options: UpdateOptions): UpdateRecordData {
  return {
    run_id: sha256Hex(`${Date.now()}:${Math.random()}`).slice(0, 32),
    started_at: new Date().toISOString(),
    finished_at: new Date().toISOString(),
    outcome: "incremental",
    options: { ...options },
    revision: {},
    diff: {},
    repair: {},
    reclustered: [],
    reports: {},
    ownership: [],
    active: [],
    write_sets: {},
    fallback: {},
    verdicts: [],
    pages_written: [],
    pages_removed: [],
    write_set_violations: [],
    stale_scan: {},
    calls: [],
    detector_notes: [],
    errors: [],
    wall_seconds: 0,
    usage_report: null,
  };
}

function toIso(clock: Clock): string {
  return clock.now().toISOString();
}

export async function runIncrementalUpdate(deps: IncrementalUpdateDeps): Promise<{
  outcome: "incremental" | "no_change" | "full_fallback" | "detector_failure";
  record: UpdateRecordData;
  tree: ModuleTree;
}> {
  const opts = deps.updateOptions;
  const record = recordDefaults(opts);
  record.started_at = toIso(deps.clock);
  record.revision = { ...deps.revision };
  const startMs = deps.clock.nowMs();
  let deletedNodes: string[][] = [];
  let removedPages = new Set<string>();
  const repoName = deps.generatedRepoName ?? deps.options.repo_path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? OVERVIEW_STEM;
  const finish = async (outcome: "incremental" | "no_change" | "full_fallback" | "detector_failure", resultTree: ModuleTree): Promise<{ outcome: typeof outcome; record: UpdateRecordData; tree: ModuleTree }> => {
    record.outcome = outcome;
    record.finished_at = toIso(deps.clock);
    record.wall_seconds = Math.max(0, (deps.clock.nowMs() - startMs) / 1000);
    if (deps.usageReport) {
      try { record.usage_report = await deps.usageReport(); } catch { /* ignore */ }
    }
    try { await writeJsonFile(deps.files, joinPath(deps.docsDir, "update_record.json"), record); } catch { /* update record persistence is best effort */ }
    return { outcome, record, tree: resultTree };
  };
  let oldGraph: Record<string, WikiNode>;
  let oldTree: ModuleTree;
  try {
    oldGraph = await loadGraph(deps.files, deps.oldGraphPath);
    oldTree = deps.oldTree ?? await loadModuleTree(deps.files, deps.docsDir);
    if (!(await deps.files.isFile(joinPath(deps.docsDir, "module_tree.json")))) throw new Error("module_tree.json is missing");
  } catch (error) {
    record.errors.push(error instanceof Error ? error.message : String(error));
    return finish("detector_failure", deps.oldTree ?? {});
  }
  let wholeRepo = Object.keys(oldTree).length === 0;
  if (wholeRepo) {
    oldTree = virtualWholeRepoTree(OVERVIEW_STEM, Object.keys(oldGraph).sort());
    record.detector_notes.push("whole-repository mode: one virtual leaf (overview)");
  }
  let referenceIndex: Record<string, ReferenceIndexEntry> | null = null;
  try {
    referenceIndex = JSON.parse(await deps.files.readText(joinPath(deps.docsDir, "temp", "reference_index.json"))) as Record<string, ReferenceIndexEntry>;
  } catch {
    referenceIndex = await buildRefIndex(deps.files, deps.docsDir, oldGraph, wholeRepo ? {} : oldTree);
    record.detector_notes.push("reference index rebuilt from pages (none saved by previous build)");
  }
  const diff = diffGraphs(oldGraph, deps.newGraph, { tau_ren: opts.tau_ren, max_diff_tokens: opts.max_diff_tokens });
  record.diff = {
    counts: diffCounts(diff),
    added: [...diff.added],
    deleted: [...diff.deleted],
    interface: [...diff.interface],
    body: [...diff.body],
    edge: [...diff.edge],
    renamed: { ...diff.renamed },
  };
  if (diffChangedIds(diff).length === 0) return finish("no_change", oldTree);

  const router: OrphanRouter | undefined = opts.use_routing_agent
    ? async (orphans, context) => {
      if (!deps.llm) return orphans.map((id) => ({ component_id: id, action: "untracked", reason: "no model configured" }));
      const prompt = formatRoutingPrompt(orphans, context.graph, context.tree, context.allowCreate);
      const text = await deps.llm.complete(prompt, "Route changed components into existing Wiki leaf modules. Return only JSON.") ?? "";
      const data = parseJsonBlock(text);
      const raw = Array.isArray(data?.decisions) ? data.decisions : [];
      return raw.map((item) => {
        const rec = item as Record<string, unknown>;
        return {
          component_id: String(rec.component_id ?? ""),
          action: String(rec.action ?? "untracked"),
          ...(typeof rec.leaf === "string" ? { leaf: rec.leaf } : {}),
          ...(typeof rec.new_leaf === "string" ? { new_leaf: rec.new_leaf } : {}),
          ...(typeof rec.parent === "string" ? { parent: rec.parent } : {}),
          ...(typeof rec.reason === "string" ? { reason: rec.reason } : {}),
        };
      });
    }
    : undefined;
  const wholeRepoRouter: OrphanRouter = async (orphans) => orphans.map((id) => ({ component_id: id, action: "place", leaf: OVERVIEW_STEM, reason: "whole-repository mode: single page" }));
  const trackedNew = new Set<string>([...deps.leafNodes, ...trackedIds(oldTree).filter((id) => Object.hasOwn(deps.newGraph, id))]);
  let repair: RepairResult;
  const repairStarted = deps.clock.nowMs();
  try {
    repair = await repairTree(oldTree, diff, deps.newGraph, trackedNew, opts, wholeRepo ? wholeRepoRouter : router);
  } catch (error) {
    record.errors.push(error instanceof Error ? error.message : String(error));
    return finish("detector_failure", oldTree);
  }
  if (deps.llm && !wholeRepo && repair.orphans.length > 0) {
    record.calls.push({ kind: "routing", target: `${repair.orphans.length} orphans`, seconds: (deps.clock.nowMs() - repairStarted) / 1000, usage: null, error: null });
  }
  const newTree = repair.tree;
  deletedNodes = repair.deleted_nodes;
  record.repair = repairToRecord(repair);
  const reclustered = new Set<string>();
  if (opts.use_growth_recluster && repair.growth_flagged.length > 0 && !wholeRepo) {
    const parents = [...new Set(repair.growth_flagged.filter((path) => path.length > 1).map((path) => path.slice(0, -1).join("/")))].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
    const done = new Set<string>();
    for (const parentKey of parents) {
      if ([...done].some((d) => parentKey === d || parentKey.startsWith(`${d}/`))) continue;
      const parentPath = parentKey.split("/");
      const info = moduleAt(newTree, parentPath);
      if (!info) continue;
      const comps = (info.components ?? []).filter((cid) => Object.hasOwn(deps.newGraph, cid) && trackedNew.has(cid));
      if (comps.length === 0) continue;
      const oldChildren = JSON.parse(JSON.stringify(info.children ?? {})) as ModuleTree;
      const oldComponents = [...(info.components ?? [])];
      const oldUnits = iterTreePaths(info.children ?? {}, parentPath).filter((entry) => isLeafModule(entry.info) || (entry.info.components?.length ?? 0) > 0).map((entry) => entry.path);
      const started = deps.clock.nowMs();
      let err: string | null = null;
      try {
        const sub = await clusterModules(comps, deps.newGraph, {
          min_token_per_module: deps.options.min_token_per_module,
          max_token_per_module: deps.options.max_token_per_module,
          max_token_per_leaf_module: deps.options.max_token_per_leaf_module,
          max_depth: deps.options.max_depth,
          max_tokens: deps.options.max_tokens,
          docs_dir: deps.docsDir,
          cluster_batch_cache: true,
          provider: "wiki",
          main_model: deps.llm?.model ?? "deterministic",
          cluster_model: null,
        }, {
          files: deps.files,
          repo_path: deps.options.repo_path,
          scope_files: componentFiles(comps, deps.newGraph),
          ...(deps.llm === undefined ? {} : { completer: async (prompt: string) => deps.llm!.complete(prompt, "Cluster components into sub-modules. Return only <GROUPED_COMPONENTS> JSON.") }),
        });
        if (Object.keys(sub).length === 0) {
          info.children = {};
          info.components = [...comps].sort();
        } else {
          info.children = sub;
          info.components = [...new Set([...comps, ...Object.values(sub).flatMap((child) => child.components ?? [])])].sort();
        }
      } catch (error) {
        err = error instanceof Error ? error.message : String(error);
        info.children = oldChildren;
        info.components = oldComponents;
        record.errors.push(`recluster ${parentKey}: ${err}`);
      }
      record.calls.push({ kind: "recluster", target: parentKey, seconds: (deps.clock.nowMs() - started) / 1000, usage: null, error: err });
      if (err) continue;
      done.add(parentKey);
      for (const oldPath of [...oldUnits, parentPath]) {
        const stem = oldPath[oldPath.length - 1]!;
        const rel = await findDoc(deps.files, deps.docsDir, stem, newTree, true);
        if (rel && await removeDocFile(deps.files, deps.docsDir, joinPath(deps.docsDir, ...rel.split("/")))) {
          removedPages.add(stem);
          record.pages_removed.push(stem);
        }
      }
      const newInfo = moduleAt(newTree, parentPath);
      if (newInfo) {
        for (const entry of iterTreePaths(newInfo.children ?? {}, parentPath)) if (isLeafModule(entry.info)) reclustered.add(entry.path.join("/"));
        if (isLeafModule(newInfo)) reclustered.add(parentKey);
      }
      record.reclustered.push(parentPath);
    }
  }
  const effectiveTree = wholeRepo ? newTree : newTree;
  const adopted = wholeRepo ? {} : await closeOwnership(diff, oldTree, effectiveTree, oldGraph, deps.newGraph, opts, router, repair);
  record.ownership = Object.entries(adopted).map(([component_id, value]) => ({
    component_id,
    rule: value.rule,
    leaf_path: [...value.leaf_path],
    ...(value.detail === undefined ? {} : { detail: value.detail }),
    ...(value.deleted === undefined ? {} : { deleted: value.deleted }),
  }));
  const reports = buildReports(diff, oldTree, effectiveTree, oldGraph, deps.newGraph, referenceIndex, repair, opts, reclustered, adopted);
  const activeSet = activeReports(reports);
  const activeReportSet = new Set(activeSet);
  record.reports = Object.fromEntries(Object.entries(reports).filter(([, report]) => activeReportSet.has(report)).map(([key, report]) => [key, reportToRecord(report)]));
  const ratios: Record<string, unknown> = { ...fallbackRatios(reports, effectiveTree, repair, reclustered) };
  if (wholeRepo) {
    const scope = deps.leafNodes.filter((cid) => Object.hasOwn(deps.newGraph, cid));
    const tokens = getModuleTokenCount(deps.newGraph);
    const leafTokens = clusteringInputTokenCount(scope, deps.newGraph);
    const threshold = deps.options.max_token_per_module;
    ratios.clustering_tokens = tokens;
    ratios.leaf_tokens = leafTokens;
    ratios.tau_cluster = threshold;
    if (tokens <= threshold) {
      ratios.tau_full = opts.tau_full;
      ratios.tau_tree = opts.tau_tree;
      ratios.fired = false;
      ratios.note = "whole-repository mode: scope still fits one page; fallback rule not applied";
    } else {
      ratios.tau_full = opts.tau_full;
      ratios.tau_tree = opts.tau_tree;
      ratios.fired = true;
      ratios.note = "whole-repository baseline but current scope exceeds the clustering threshold; a fresh build would cluster, so fall back to a full build";
      record.detector_notes.push(String(ratios.note));
    }
  } else {
    ratios.tau_full = opts.tau_full;
    ratios.tau_tree = opts.tau_tree;
    ratios.fired = (ratios.r_leaf as number) >= opts.tau_full || (ratios.r_tree as number) >= opts.tau_tree;
  }
  record.fallback = ratios;
  if (ratios.fired === true) return finish("full_fallback", oldTree);
  if (!wholeRepo) {
    await ensureDir(deps.files, deps.docsDir);
    await writeJsonFile(deps.files, joinPath(deps.docsDir, "module_tree.json"), effectiveTree);
    const scopes = record.reclustered.map((path) => clusteringCacheScope(path));
    if (scopes.length > 0) {
      const path = joinPath(deps.docsDir, "temp", "clustering_batch_cache.json");
      try {
        const raw = JSON.parse(await deps.files.readText(path)) as { version?: number; entries?: Record<string, { scope?: string }> };
        if (raw && typeof raw === "object" && raw.entries && typeof raw.entries === "object") {
          let changed = false;
          for (const [key, entry] of Object.entries(raw.entries)) {
            if (!entry || typeof entry !== "object" || typeof entry.scope !== "string") continue;
            if (scopes.some((scope) => entry.scope === scope || entry.scope!.startsWith(`${scope}/`))) { delete raw.entries[key]; changed = true; }
          }
          if (changed) {
            if (Object.keys(raw.entries).length === 0) await deps.files.remove(path, { force: true }).catch(() => undefined);
            else await writeJsonFile(deps.files, path, raw, 4);
          }
        }
      } catch { /* cache cleanup best effort */ }
    }
  }
  let active = activeSet;
  if (wholeRepo && active.length > 1) {
    active = [{
      leaf_path: [OVERVIEW_STEM],
      mode: "edit",
      own: active.flatMap((report) => report.own),
      adopted: {},
      up: active.flatMap((report) => report.up),
      context: [],
      refch: [],
      entered: [],
      left: active.flatMap((report) => report.left),
      children_added: [],
      children_removed: [],
      reclustered: false,
      page: OVERVIEW_STEM,
    }];
  }
  active = orderActive(active, effectiveTree, deps.newGraph);
  record.active = active.map((report, order) => ({ leaf: report.leaf_path.join("/"), page: report.page, mode: report.mode, order }));
  const dep = leafDependents(effectiveTree, deps.newGraph);
  const inv = inverseReferenceIndex(referenceIndex ?? {});
  const existingStems = new Set(Object.keys(await listDocFiles(deps.files, deps.docsDir, wholeRepo ? {} : effectiveTree)));
  const doomed = new Set(deletedNodes.map((path) => path[path.length - 1]!).filter((stem) => !active.some((report) => report.page === stem)));
  const writeRoles = (report: LeafReport): Record<string, string[]> => {
    const stem = report.page;
    const roles: Record<string, string[]> = {};
    if (report.mode !== "delete") roles[stem] = ["leaf"];
    for (const ancestor of ancestors(report.leaf_path)) roles[ancestor[ancestor.length - 1]!] = [...(roles[ancestor[ancestor.length - 1]!] ?? []), "ancestor"];
    if (stem !== OVERVIEW_STEM) roles.overview = [...(roles.overview ?? []), "ancestor"];
    const dependents = dep.get(report.leaf_path.join("/")) ?? new Set<string>();
    for (const dependent of [...dependents].sort()) {
      const userStem = dependent.split("/").pop()!;
      roles[userStem] = [...(roles[userStem] ?? []), "dependent"];
    }
    for (const page of [...(inv[stem] ?? [])].sort()) {
      roles[page] = [...(roles[page] ?? []), "referrer"];
    }
    const filtered: Record<string, string[]> = {};
    for (const [page, pageRoles] of Object.entries(roles)) {
      const keep = (existingStems.has(page) || (page === stem && report.mode !== "delete")) && !doomed.has(page);
      if (keep) filtered[page] = pageRoles;
    }
    return filtered;
  };
  const generationDeps = (): GenerationDeps => ({
    files: deps.files,
    clock: deps.clock,
    repoName,
    docsDir: deps.docsDir,
    layout: deps.layout,
    options: deps.options,
    components: deps.newGraph,
    leafNodes: deps.leafNodes,
    tree: effectiveTree,
    ...(deps.llm === undefined ? {} : { llm: deps.llm }),
    ...(deps.signal === undefined ? {} : { signal: deps.signal }),
    ...(deps.customInstructions === undefined ? {} : { customInstructions: deps.customInstructions }),
    ...(deps.artifactIndexText === undefined ? {} : { artifactIndexText: deps.artifactIndexText }),
    commitId: deps.revision.new_commit,
  });
  const populateChildDocs = async (modulePath: readonly string[]): Promise<Record<string, string>> => {
    const info = moduleAt(effectiveTree, modulePath);
    const childDocs: Record<string, string> = {};
    for (const child of Object.keys(info?.children ?? {}).sort()) {
      const childRel = moduleDocRelpath([...modulePath, child], deps.layout);
      const abs = joinPath(deps.docsDir, ...childRel.split("/"));
      if (await deps.files.isFile(abs)) childDocs[child] = await deps.files.readText(abs);
    }
    return childDocs;
  };
  const writeValidatedPage = async (rel: string, content: string): Promise<string> => {
    const validation = validateMermaidContent(content, true);
    const target = joinPath(deps.docsDir, ...rel.split("/"));
    await deps.files.mkdir(target.slice(0, target.lastIndexOf("/")) || deps.docsDir, true);
    await deps.files.writeTextAtomic(target, validation.content);
    return validation.content;
  };
  const regenerateLeaf = async (report: LeafReport, componentIds: string[], why: string): Promise<void> => {
    const pageStem = report.page;
    const leafRel = wholeRepo ? OVERVIEW_FILENAME : moduleDocRelpath(report.leaf_path, deps.layout);
    const existed = await findDoc(deps.files, deps.docsDir, pageStem, wholeRepo ? {} : effectiveTree, true);
    const started = deps.clock.nowMs();
    let content: string;
    try {
      if (wholeRepo) {
        const childDocs: Record<string, string> = {};
        const topRel = OVERVIEW_FILENAME;
        void topRel;
        content = await generateSingleModulePage(generationDeps(), {
          moduleName: repoName,
          modulePath: [],
          componentIds,
          childDocs,
          isRepo: true,
          forceOverview: true,
        });
      } else {
        const childDocs = await populateChildDocs(report.leaf_path);
        content = await generateSingleModulePage(generationDeps(), {
          moduleName: pageStem,
          modulePath: report.leaf_path,
          componentIds,
          childDocs,
        });
      }
      await writeValidatedPage(leafRel, content);
    } catch (error) {
      record.calls.push({ kind: existed ? "rewrite" : "create", target: pageStem, seconds: (deps.clock.nowMs() - started) / 1000, usage: null, error: error instanceof Error ? error.message : String(error) });
      record.errors.push(`regenerate ${pageStem}: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    record.calls.push({ kind: existed ? "rewrite" : "create", target: pageStem, seconds: (deps.clock.nowMs() - started) / 1000, usage: null, error: null });
    record.verdicts.push({ page: pageStem, verdict: existed ? "rewrite" : "create", reason: why, by_leaf: pageStem, changed_on_disk: true });
    if (!record.pages_written.includes(pageStem)) record.pages_written.push(pageStem);
  };
  for (const report of active) {
    const pageStem = wholeRepo ? OVERVIEW_STEM : report.page;
    const roles = writeRoles(report);
    const agentFor = (): UpdateAgentOptions => ({
      files: deps.files,
      clock: deps.clock,
      docsDir: deps.docsDir,
      layout: deps.layout,
      options: deps.options,
      ...(deps.llm === undefined ? {} : { llm: deps.llm }),
      ...(deps.signal === undefined ? {} : { signal: deps.signal }),
      ...(deps.customInstructions === undefined ? {} : { customInstructions: deps.customInstructions }),
      graph: deps.newGraph,
      tree: effectiveTree,
      record,
    });
    record.write_sets[pageStem] = Object.keys(roles).sort();
    const info = wholeRepo ? undefined : moduleAt(effectiveTree, report.leaf_path);
    const componentIds = wholeRepo ? deps.leafNodes.filter((cid) => Object.hasOwn(deps.newGraph, cid)) : (info?.components ?? []).filter((cid) => Object.hasOwn(deps.newGraph, cid));
    const relatedEntries = Object.fromEntries(Object.entries(roles).filter(([stem]) => stem !== pageStem));
    if (report.mode === "delete") {
      const existing = await findDoc(deps.files, deps.docsDir, pageStem, effectiveTree, true);
      if (existing) {
        await removeDocFile(deps.files, deps.docsDir, joinPath(deps.docsDir, ...existing.split("/")));
        record.pages_removed.push(pageStem);
        record.verdicts.push({ page: pageStem, verdict: "delete", reason: "module removed from the tree", by_leaf: pageStem, changed_on_disk: true });
      }
      if (Object.keys(relatedEntries).length > 0 && opts.agent_patches_related) {
        await runUpdateAgent(agentFor(), { leafName: pageStem, modulePath: report.leaf_path, mode: "delete", roles: relatedEntries, report, componentIds, kind: "leaf_agent" });
      } else if (Object.keys(relatedEntries).length > 0) {
        for (const [stem, pageRoles] of Object.entries(relatedEntries)) {
          if (!pageRoles.includes("ancestor")) continue;
          const rel = await findDoc(deps.files, deps.docsDir, stem, effectiveTree, true);
          if (rel && await removeDocFile(deps.files, deps.docsDir, joinPath(deps.docsDir, ...rel.split("/")))) {
            record.pages_removed.push(stem);
            record.verdicts.push({ page: stem, verdict: "delete", reason: "ancestor invalidated (rung 1)", by_leaf: pageStem, changed_on_disk: true });
          }
        }
      }
      continue;
    }
    const existingRel = await findDoc(deps.files, deps.docsDir, pageStem, wholeRepo ? {} : effectiveTree, true);
    const deterministicOnly = deps.llm === undefined;
    if (report.mode === "create" || existingRel === null) {
      await regenerateLeaf(report, componentIds, report.mode === "create" ? "new module page" : "missing module page");
      if (Object.keys(relatedEntries).length > 0 && opts.agent_patches_related) {
        if (deps.llm) await runUpdateAgent(agentFor(), { leafName: pageStem, modulePath: report.leaf_path, mode: "create", roles: relatedEntries, report, componentIds });
        else await updateRelatedDeterministically(relatedEntries);
      } else if (Object.keys(relatedEntries).length > 0) await legacyInvalidateRelated(relatedEntries, pageStem);
      continue;
    }
    if (!opts.agent_may_patch_leaf) {
      await regenerateLeaf(report, componentIds, "rewrite_always (ablation rung)");
      if (Object.keys(relatedEntries).length > 0 && opts.agent_patches_related) {
        if (deps.llm) await runUpdateAgent(agentFor(), { leafName: pageStem, modulePath: report.leaf_path, mode: "related_only", roles: relatedEntries, report, componentIds });
        else await updateRelatedDeterministically(relatedEntries);
      } else if (Object.keys(relatedEntries).length > 0) await legacyInvalidateRelated(relatedEntries, pageStem);
      continue;
    }
    if (deterministicOnly) {
      await regenerateLeaf(report, componentIds, wholeRepo ? "changed repository page" : "changed module page");
      if (opts.agent_patches_related && Object.keys(relatedEntries).length > 0) {
        const structuralRoles = Object.fromEntries(Object.entries(relatedEntries).filter(([, pageRoles]) => pageRoles.includes("ancestor")));
        if (Object.keys(structuralRoles).length > 0) await updateRelatedDeterministically(structuralRoles);
      }
      continue;
    }
    const allRoles: Record<string, string[]> = { ...relatedEntries, [pageStem]: ["leaf"] };
    const result = await runUpdateAgent(agentFor(), { leafName: pageStem, modulePath: report.leaf_path, mode: "edit", roles: allRoles, report, componentIds });
    const ownVerdict = result.verdicts[pageStem];
    if (ownVerdict?.verdict === "rewrite") {
      await regenerateLeaf(report, componentIds, ownVerdict.reason || "agent chose rewrite");
    }

    async function updateRelatedDeterministically(relation: Record<string, string[]>): Promise<void> {
      for (const [stem, pageRoles] of Object.entries(relation).sort(([a], [b]) => a.localeCompare(b))) {
        if (!pageRoles.includes("ancestor")) continue;
        const path = findTreePath(effectiveTree, stem);
        if (!path) continue;
        const rel = moduleDocRelpath(path, deps.layout);
        const abs = joinPath(deps.docsDir, ...rel.split("/"));
        const infoNode = moduleAt(effectiveTree, path);
        if (!infoNode) continue;
        const childDocs: Record<string, string> = {};
        for (const child of Object.keys(infoNode.children ?? {}).sort()) {
          const childRel = moduleDocRelpath([...path, child], deps.layout);
          const childAbs = joinPath(deps.docsDir, ...childRel.split("/"));
          if (await deps.files.isFile(childAbs)) childDocs[child] = await deps.files.readText(childAbs);
        }
        const content = renderDeterministicPage({
          moduleName: stem,
          modulePath: path,
          layout: deps.layout,
          componentIds: infoNode.components ?? [],
          components: deps.newGraph,
          tree: effectiveTree,
          ...(Object.keys(childDocs).length > 0 ? { childDocs } : {}),
        });
        const before = await deps.files.isFile(abs) ? await deps.files.readText(abs) : "";
        const validation = validateMermaidContent(content, true);
        if (validation.content !== before) {
          await deps.files.mkdir(abs.slice(0, abs.lastIndexOf("/")) || deps.docsDir, true);
          await deps.files.writeTextAtomic(abs, validation.content);
          record.verdicts.push({ page: stem, verdict: "patch", reason: "structural child change", by_leaf: pageStem, changed_on_disk: true });
          if (!record.pages_written.includes(stem)) record.pages_written.push(stem);
        }
      }
    }
    async function legacyInvalidateRelated(relation: Record<string, string[]>, byLeaf: string): Promise<void> {
      for (const [stem, pageRoles] of Object.entries(relation)) {
        if (!pageRoles.includes("ancestor")) continue;
        const rel = await findDoc(deps.files, deps.docsDir, stem, effectiveTree, true);
        if (rel && await removeDocFile(deps.files, deps.docsDir, joinPath(deps.docsDir, ...rel.split("/")))) {
          record.pages_removed.push(stem);
          record.verdicts.push({ page: stem, verdict: "delete", reason: "ancestor invalidated (rung 1)", by_leaf: byLeaf, changed_on_disk: true });
        }
      }
    }
  }
  // Step 6.1: generate any pages still missing (new parents, re-clustered subtrees, root).
  const beforeMissing = await pageHashes(deps.files, deps.docsDir);
  const missingStarted = deps.clock.nowMs();
  let missingError: string | null = null;
  try {
    const leafFirst: string[][] = [];
    const visit = (nodes: ModuleTree, prefix: string[]): void => {
      for (const name of Object.keys(nodes)) {
        const info = nodes[name]!;
        const path = [...prefix, name];
        if (info.children && Object.keys(info.children).length > 0) {
          visit(info.children, path);
          leafFirst.push(path);
        } else leafFirst.push(path);
      }
    };
    if (wholeRepo) leafFirst.length = 0;
    else visit(effectiveTree, []);
    for (const path of leafFirst) {
      const stem = path[path.length - 1]!;
      const rel = moduleDocRelpath(path, deps.layout);
      const abs = joinPath(deps.docsDir, ...rel.split("/"));
      if (await deps.files.isFile(abs)) continue;
      const info = moduleAt(effectiveTree, path);
      if (!info) continue;
      const isLeaf = isLeafModule(info);
      const componentIds = (info.components ?? []).filter((cid) => Object.hasOwn(deps.newGraph, cid));
      const childDocs = isLeaf ? {} : await populateChildDocs(path);
      const content = await generateSingleModulePage(generationDeps(), {
        moduleName: stem,
        modulePath: path,
        componentIds,
        childDocs,
        ...(isLeaf ? {} : { forceOverview: true }),
      });
      await writeValidatedPage(rel, content);
    }
    const overviewAbs = joinPath(deps.docsDir, OVERVIEW_FILENAME);
    if (wholeRepo || !(await deps.files.isFile(overviewAbs))) {
      const topDocs: Record<string, string> = {};
      for (const name of Object.keys(effectiveTree).sort()) {
        if (wholeRepo) break;
        const rel = moduleDocRelpath([name], deps.layout);
        const abs = joinPath(deps.docsDir, ...rel.split("/"));
        if (await deps.files.isFile(abs)) topDocs[name] = await deps.files.readText(abs);
      }
      const componentIds = wholeRepo ? deps.leafNodes.filter((cid) => Object.hasOwn(deps.newGraph, cid)) : collectModuleIds(effectiveTree);
      const content = await generateSingleModulePage(generationDeps(), {
        moduleName: repoName,
        modulePath: [],
        componentIds,
        childDocs: topDocs,
        isRepo: true,
        forceOverview: true,
      });
      await writeValidatedPage(OVERVIEW_FILENAME, content);
    }
  } catch (error) {
    missingError = `${error instanceof Error ? error.name : "Error"}: ${error instanceof Error ? error.message : String(error)}`;
    record.errors.push(`missing pages: ${missingError}`);
  }
  const afterMissing = await pageHashes(deps.files, deps.docsDir);
  const createdByMissing = changedPages(beforeMissing, afterMissing);
  record.calls.push({ kind: "missing_pages", target: [...createdByMissing].sort().join(",") || "-", seconds: (deps.clock.nowMs() - missingStarted) / 1000, usage: null, error: missingError });
  for (const stem of createdByMissing) {
    if (!record.pages_written.includes(stem)) record.pages_written.push(stem);
    if (!record.verdicts.some((verdict) => verdict.page === stem)) {
      const existedBefore = (await listDocFiles(deps.files, deps.docsDir, wholeRepo ? {} : effectiveTree)).hasOwnProperty(stem);
      void existedBefore;
      record.verdicts.push({ page: stem, verdict: "create", reason: "missing page generated", by_leaf: "missing_pages", changed_on_disk: true });
    }
  }
  // Step 6.2: stale scan on pages not written this round.
  if (opts.use_stale_scan) {
    const existingPages = new Set(Object.keys(await listDocFiles(deps.files, deps.docsDir, wholeRepo ? {} : effectiveTree)));
    const removedAll = new Set<string>([...record.pages_removed, ...removedPages]);
    const replacements: Record<string, string | null> = {};
    for (const stem of removedAll) replacements[stem] = await nearestPage(stem);
    const skip = new Set<string>(record.pages_written);
    const hits: Record<string, StaleItem[]> = {};
    const fixed: string[] = [];
    let scanned = 0;
    const agentFor = (): UpdateAgentOptions => ({
      files: deps.files,
      clock: deps.clock,
      docsDir: deps.docsDir,
      layout: deps.layout,
      options: deps.options,
      ...(deps.llm === undefined ? {} : { llm: deps.llm }),
      ...(deps.signal === undefined ? {} : { signal: deps.signal }),
      ...(deps.customInstructions === undefined ? {} : { customInstructions: deps.customInstructions }),
      graph: deps.newGraph,
      tree: effectiveTree,
      record,
    });
    for (const stem of [...existingPages].sort()) {
      if (skip.has(stem)) continue;
      const rel = await findDoc(deps.files, deps.docsDir, stem, wholeRepo ? {} : effectiveTree, true);
      if (!rel) continue;
      const abs = joinPath(deps.docsDir, ...rel.split("/"));
      const text = await deps.files.readText(abs);
      scanned += 1;
      const items = findStaleItems(text, diff, oldGraph, existingPages, removedAll, replacements);
      if (items.length === 0) continue;
      hits[stem] = items;
      if (deps.llm) {
        await runUpdateAgent(agentFor(), { leafName: stem, modulePath: [], mode: "stale_scan", roles: { [stem]: ["stale"] }, report: null, componentIds: [], kind: "stale_fix", staleItems: items });
        if (record.pages_written.includes(stem)) fixed.push(stem);
      } else {
        const next = deterministicStaleFix(text, items);
        if (next !== text) {
          const validation = validateMermaidContent(next, true);
          await deps.files.writeTextAtomic(abs, validation.content);
          record.verdicts.push({ page: stem, verdict: "patch", reason: "stale-name scan", by_leaf: "stale_scan", changed_on_disk: true });
          if (!record.pages_written.includes(stem)) record.pages_written.push(stem);
          fixed.push(stem);
        }
      }
    }
    record.stale_scan = { scanned, pages_with_hits: hits, fixed };
  }
  // Step 6.3: organize docs and rebuild reference index.
  if (!wholeRepo) await organizeDocs(deps.files, deps.docsDir, deps.layout, effectiveTree);
  try {
    await buildRefIndex(deps.files, deps.docsDir, deps.newGraph, wholeRepo ? {} : effectiveTree);
  } catch (error) {
    record.errors.push(`reference index: ${error instanceof Error ? error.message : String(error)}`);
  }
  void activeSet;
  return finish("incremental", effectiveTree);

  async function nearestPage(removedStem: string): Promise<string | null> {
    for (const entry of iterTreePaths(effectiveTree)) if (entry.path[entry.path.length - 1] === removedStem) return null;
    for (const path of deletedNodes) {
      if (path[path.length - 1] !== removedStem) continue;
      for (const ancestor of [...path.slice(0, -1)].reverse()) {
        if (await findDoc(deps.files, deps.docsDir, ancestor, effectiveTree, true)) return ancestor;
      }
    }
    return await findDoc(deps.files, deps.docsDir, OVERVIEW_STEM, effectiveTree, true) ? OVERVIEW_STEM : null;
  }
}
function findTreePath(tree: ModuleTree, stem: string): string[] | null {
  for (const entry of iterTreePaths(tree)) if (entry.path[entry.path.length - 1] === stem) return entry.path;
  return null;
}
