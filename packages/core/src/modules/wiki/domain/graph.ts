import type { ModuleNode, ModuleTree, WikiNode } from "./types.js";
import { filterLeafNodes, computeValidLeafTypes } from "./analyzers/languages.js";

export function wikiEstimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function fileTokenCounts(components: Readonly<Record<string, WikiNode>>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const node of Object.values(components)) {
    counts.set(node.relative_path, (counts.get(node.relative_path) ?? 0) + wikiEstimateTokens(node.source_code ?? ""));
  }
  return counts;
}

export function buildGraphFromComponents(components: Readonly<Record<string, WikiNode>>): Map<string, Set<string>> {
  const graph = new Map<string, Set<string>>();
  for (const [id, node] of Object.entries(components)) {
    const deps = new Set<string>();
    for (const dep of node.depends_on) if (Object.hasOwn(components, dep)) deps.add(dep);
    graph.set(id, deps);
  }
  return graph;
}

/** Tarjan SCCs; used for cycle detection and update diagnostics. */
export function detectCycles(graph: ReadonlyMap<string, Set<string>>): string[][] {
  let index = 0;
  const indices = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const sccs: string[][] = [];
  const strong = (node: string): void => {
    indices.set(node, index);
    low.set(node, index);
    index += 1;
    stack.push(node);
    onStack.add(node);
    for (const dep of graph.get(node) ?? []) {
      if (!graph.has(dep)) continue;
      if (!indices.has(dep)) {
        strong(dep);
        low.set(node, Math.min(low.get(node)!, low.get(dep)!));
      } else if (onStack.has(dep)) {
        low.set(node, Math.min(low.get(node)!, indices.get(dep)!));
      }
    }
    if (low.get(node) === indices.get(node)) {
      const component: string[] = [];
      while (true) {
        const item = stack.pop()!;
        onStack.delete(item);
        component.push(item);
        if (item === node) break;
      }
      if (component.length > 1) sccs.push(component);
    }
  };
  for (const node of graph.keys()) if (!indices.has(node)) strong(node);
  return sccs;
}

export function resolveCycles(graph: ReadonlyMap<string, Set<string>>): Map<string, Set<string>> {
  const copy = new Map<string, Set<string>>();
  for (const [node, deps] of graph) copy.set(node, new Set(deps));
  for (const cycle of detectCycles(graph)) {
    for (let i = 0; i + 1 < cycle.length; i += 1) {
      const from = cycle[i]!;
      const to = cycle[i + 1]!;
      if (copy.get(from)?.delete(to)) break;
    }
  }
  return copy;
}

/** Dependency-first ordering. Edges point from consumer to dependency. */
export function topologicalSort(graph: ReadonlyMap<string, Set<string>>): string[] {
  const acyclic = resolveCycles(graph);
  const dependents = new Map<string, Set<string>>();
  const remainingDeps = new Map<string, number>();
  for (const [node, deps] of acyclic) {
    dependents.set(node, dependents.get(node) ?? new Set());
    remainingDeps.set(node, deps.size);
  }
  for (const [node, deps] of acyclic) {
    for (const dep of deps) {
      if (!acyclic.has(dep)) continue;
      dependents.get(dep)!.add(node);
    }
  }
  const queue = [...acyclic.keys()].filter((node) => (remainingDeps.get(node) ?? 0) === 0).sort();
  const result: string[] = [];
  let head = 0;
  while (head < queue.length) {
    const node = queue[head++]!;
    result.push(node);
    for (const dependent of [...(dependents.get(node) ?? [])].sort()) {
      const left = (remainingDeps.get(dependent) ?? 0) - 1;
      remainingDeps.set(dependent, left);
      if (left === 0) queue.push(dependent);
    }
  }
  if (result.length !== acyclic.size) {
    const emitted = new Set(result);
    for (const node of [...acyclic.keys()].sort()) if (!emitted.has(node)) result.push(node);
  }
  return result;
}

export function dependencyFirstDfs(graph: ReadonlyMap<string, Set<string>>): string[] {
  const acyclic = resolveCycles(graph);
  const incoming = new Set<string>();
  for (const deps of acyclic.values()) for (const dep of deps) incoming.add(dep);
  const roots = [...acyclic.keys()].filter((node) => !incoming.has(node)).sort();
  const starts = roots.length > 0 ? roots : [...acyclic.keys()].sort().slice(0, 1);
  const visited = new Set<string>();
  const result: string[] = [];
  const visit = (node: string): void => {
    if (visited.has(node)) return;
    visited.add(node);
    for (const dep of [...(acyclic.get(node) ?? [])].sort()) visit(dep);
    result.push(node);
  };
  for (const root of starts) visit(root);
  for (const node of [...acyclic.keys()].sort()) visit(node);
  return result;
}

const LEAF_REDUCTION_THRESHOLD = 400;

export function getLeafNodes(graph: ReadonlyMap<string, Set<string>>, components: Readonly<Record<string, WikiNode>>): string[] {
  const acyclic = resolveCycles(graph);
  const leafNodes = new Set<string>(acyclic.keys());
  const validTypes = computeValidLeafTypes(components);
  const conciseNode = (): string[] => {
    const concise = new Set<string>();
    for (const node of leafNodes) {
      if (node.endsWith("__init__")) concise.add(node.replace(/\.__init__$/, ""));
      else concise.add(node);
    }
    return filterLeafNodes([...concise], components, validTypes);
  };
  let concise = conciseNode();
  if (concise.length >= LEAF_REDUCTION_THRESHOLD) {
    for (const [node, deps] of acyclic) {
      const owner = components[node];
      if (owner?.component_type === "artifact") continue;
      for (const dep of deps) leafNodes.delete(dep);
    }
    concise = conciseNode();
  }
  return concise;
}

export function isLeafModule(info: ModuleNode): boolean {
  return Object.keys(info.children ?? {}).length === 0;
}

export function iterTreePaths(tree: ModuleTree, prefix: readonly string[] = []): Array<{ path: string[]; info: ModuleNode }> {
  const result: Array<{ path: string[]; info: ModuleNode }> = [];
  for (const name of Object.keys(tree)) {
    const info = tree[name]!;
    const path = [...prefix, name];
    result.push({ path, info });
    result.push(...iterTreePaths(info.children ?? {}, path));
  }
  return result;
}

export function moduleAt(tree: ModuleTree, path: readonly string[]): ModuleNode | undefined {
  let nodes = tree;
  let found: ModuleNode | undefined;
  for (const part of path) {
    found = nodes[part];
    if (!found) return undefined;
    nodes = found.children ?? {};
  }
  return found;
}

/** Deepest node that lists each component id. */
export function ownerMap(tree: ModuleTree): Map<string, string[]> {
  const owners = new Map<string, string[]>();
  for (const entry of iterTreePaths(tree)) {
    for (const id of entry.info.components ?? []) {
      const previous = owners.get(id);
      if (previous === undefined || entry.path.length > previous.length) owners.set(id, entry.path);
    }
  }
  return owners;
}

export function resolveOwner(owner: ReadonlyMap<string, string[]>, componentId: string): string[] | null {
  if (owner.has(componentId)) return owner.get(componentId)!;
  if (!componentId.includes("::")) return null;
  const separator = componentId.indexOf("::");
  const file = componentId.slice(0, separator);
  let name = componentId.slice(separator + 2);
  while (name.includes(".")) {
    name = name.slice(0, name.lastIndexOf("."));
    const parent = `${file}::${name}`;
    if (owner.has(parent)) return owner.get(parent)!;
  }
  return null;
}

export function leafPaths(tree: ModuleTree): string[][] {
  return iterTreePaths(tree).filter((entry) => isLeafModule(entry.info)).map((entry) => entry.path);
}

export function ownedDirectly(tree: ModuleTree): Map<string, string[]> {
  const owner = ownerMap(tree);
  const result = new Map<string, string[]>();
  for (const entry of iterTreePaths(tree)) {
    const key = entry.path.join("/");
    const mine = (entry.info.components ?? []).filter((id) => (owner.get(id) ?? []).join("/") === key);
    if (mine.length > 0 || isLeafModule(entry.info)) result.set(key, mine);
  }
  return result;
}

export function unitPaths(tree: ModuleTree): string[][] {
  const direct = ownedDirectly(tree);
  const result: string[][] = [];
  for (const entry of iterTreePaths(tree)) {
    if (direct.has(entry.path.join("/"))) result.push(entry.path);
  }
  return result;
}

export function ancestors(path: readonly string[]): string[][] {
  const result: string[][] = [];
  for (let i = path.length - 1; i >= 1; i -= 1) result.push(path.slice(0, i));
  return result;
}

export function trackedIds(tree: ModuleTree): string[] {
  return [...ownerMap(tree).keys()].sort();
}

export function addComponent(tree: ModuleTree, path: readonly string[], id: string): void {
  const node = moduleAt(tree, path);
  if (!node) throw new Error(`Module not found: ${path.join("/")}`);
  node.components = [...(node.components ?? [])];
  if (!node.components.includes(id)) node.components.push(id);
  for (const ancestor of ancestors(path)) {
    if (ancestor.length === 0) continue;
    const parent = moduleAt(tree, ancestor);
    if (!parent || !Array.isArray(parent.components)) continue;
    if (!parent.components.includes(id)) parent.components.push(id);
  }
}

export function removeComponent(tree: ModuleTree, id: string): string[][] {
  const touched: string[][] = [];
  for (const entry of iterTreePaths(tree)) {
    if (entry.info.components?.includes(id)) {
      entry.info.components = entry.info.components.filter((item) => item !== id);
      touched.push(entry.path);
    }
  }
  return touched;
}

export function renameComponent(tree: ModuleTree, oldId: string, newId: string): string[][] {
  const touched: string[][] = [];
  for (const entry of iterTreePaths(tree)) {
    if (entry.info.components?.includes(oldId)) {
      entry.info.components = [...new Set(entry.info.components.map((id) => (id === oldId ? newId : id)))].sort();
      touched.push(entry.path);
    }
  }
  return touched;
}

export function pruneEmpty(tree: ModuleTree): string[][] {
  const removed: string[][] = [];
  const prune = (nodes: ModuleTree, prefix: string[]): void => {
    for (const name of Object.keys(nodes)) {
      const path = [...prefix, name];
      const node = nodes[name]!;
      if (node.children && Object.keys(node.children).length > 0) prune(node.children, path);
      if (Object.keys(node.children ?? {}).length === 0 && (node.components ?? []).length === 0) {
        delete nodes[name];
        removed.push(path);
      }
    }
  };
  prune(tree, []);
  return removed;
}

export function insertLeaf(
  tree: ModuleTree,
  parentPath: readonly string[],
  name: string,
  components: readonly string[],
  pathHint?: string,
): string[] {
  const parent = parentPath.length === 0 ? undefined : moduleAt(tree, parentPath);
  const target = parent ? (parent.children ??= {}) : tree;
  if (Object.hasOwn(target, name)) throw new Error(`Module exists: ${[...parentPath, name].join("/")}`);
  target[name] = {
    ...(pathHint ? { path: pathHint } : {}),
    components: [...components],
    children: {},
  };
  const path = [...parentPath, name];
  for (const id of components) addComponent(tree, path, id);
  return path;
}

export function copyTree(tree: ModuleTree): ModuleTree {
  return JSON.parse(JSON.stringify(tree)) as ModuleTree;
}

export function collectModuleIds(tree: ModuleTree): string[] {
  const ids = new Set<string>();
  for (const entry of iterTreePaths(tree)) for (const id of entry.info.components ?? []) ids.add(id);
  return [...ids].sort();
}

export function collectModuleTreeComponentIds(tree: ModuleTree): Set<string> {
  return new Set(collectModuleIds(tree));
}

export function commonDirectory(paths: readonly string[]): string {
  return commonPath(paths.map((path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "")));
}

export function commonPath(paths: readonly string[]): string {
  if (paths.length === 0) return "";
  const split = paths.map((path) => path.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean));
  const output: string[] = [];
  for (let index = 0; ; index += 1) {
    const value = split[0]![index];
    if (value === undefined || split.some((parts) => parts[index] !== value)) break;
    output.push(value);
  }
  return output.join("/");
}

export interface LeafSelectionStats {
  validTypes: Set<string>;
}

export function componentFiles(ids: readonly string[], components: Readonly<Record<string, WikiNode>>): Set<string> {
  const files = new Set<string>();
  for (const id of ids) {
    const node = components[id];
    if (node) files.add(node.relative_path);
  }
  return files;
}

/** Sum source tokens across indexed components, optionally by file scope. */
export function getModuleTokenCount(
  components: Readonly<Record<string, WikiNode>>,
  idsOrFiles?: readonly string[] | ReadonlySet<string>,
  scopeFiles?: ReadonlySet<string>,
): number {
  let files: ReadonlySet<string> | undefined = scopeFiles;
  if (files === undefined) {
    if (idsOrFiles === undefined) files = undefined;
    else if (typeof (idsOrFiles as ReadonlySet<string>).has === "function") files = idsOrFiles as ReadonlySet<string>;
    else files = componentFiles(idsOrFiles as readonly string[], components);
  }
  let total = 0;
  for (const node of Object.values(components)) {
    if (files === undefined || files.has(node.relative_path)) total += wikiEstimateTokens(node.source_code ?? "");
  }
  return total;
}

export function canSplitModule(
  components: Readonly<Record<string, WikiNode>>,
  ids: readonly string[],
  config: { min_token_per_module: number; max_token_per_leaf_module: number; max_depth: number },
  depth: number,
  maxDepth?: number,
): boolean {
  const files = componentFiles(ids, components);
  const limit = maxDepth ?? config.max_depth;
  if (files.size <= 1 || depth >= limit) return false;
  const tokens = getModuleTokenCount(components, files);
  return tokens >= Math.max(2 * config.min_token_per_module, config.max_token_per_leaf_module * depth);
}

export function nearestModule(
  files: ReadonlySet<string>,
  groups: Readonly<Record<string, ReadonlySet<string>>> | ReadonlyMap<string, ReadonlySet<string>>,
  loads: Readonly<Record<string, number>> | ReadonlyMap<string, number>,
  options: { tokens?: number; maxTokens?: number } = {},
): string {
  const groupMap = new Map<string, ReadonlySet<string>>();
  if (groups instanceof Map) for (const [key, value] of groups) groupMap.set(key, value);
  else for (const [key, value] of Object.entries(groups as Readonly<Record<string, ReadonlySet<string>>>)) groupMap.set(key, value);
  const loadMap = new Map<string, number>();
  if (loads instanceof Map) for (const [key, value] of loads) loadMap.set(key, value);
  else for (const [key, value] of Object.entries(loads as Readonly<Record<string, number>>)) loadMap.set(key, value);
  const entries: Array<[string, ReadonlySet<string>]> = [...groupMap.entries()];
  const getLoad = (name: string): number => loadMap.get(name) ?? 0;
  const getFiles = (name: string): ReadonlySet<string> | undefined => groupMap.get(name);
  const proximity = (left: string, right: string): number => {
    const a = left.split("/").slice(0, -1);
    const b = right.split("/").slice(0, -1);
    let depth = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
      if (a[i] !== b[i]) break;
      depth += 1;
    }
    return depth;
  };
  const scored = entries.map(([name]) => {
    const targetFiles = getFiles(name) ?? new Set<string>();
    let bestProximity = 0;
    for (const left of files) for (const right of targetFiles) bestProximity = Math.max(bestProximity, proximity(left, right));
    const load = getLoad(name);
    const overflow = options.maxTokens !== undefined && load + (options.tokens ?? 0) > options.maxTokens ? 1 : 0;
    return { name, overflow, proximity: bestProximity, load };
  });
  scored.sort((a, b) => a.overflow - b.overflow || b.proximity - a.proximity || a.load - b.load || a.name.localeCompare(b.name));
  return scored[0]?.name ?? "";
}

export interface CoalesceResult {
  tree: ModuleTree;
  rejected: Record<string, string>;
}

export function coalesceSmallModules(
  tree: ModuleTree,
  components: Readonly<Record<string, WikiNode>>,
  minTokens: number,
  maxTokens?: number,
): CoalesceResult {
  const result: ModuleTree = {};
  for (const [name, info] of Object.entries(tree)) {
    result[name] = { ...info, components: [...(info.components ?? [])], children: { ...(info.children ?? {}) } };
  }
  const sizes = fileTokenCounts(components);
  const files = new Map<string, Set<string>>();
  const loads = new Map<string, number>();
  for (const [name, info] of Object.entries(result)) {
    const fileSet = componentFiles(info.components ?? [], components);
    files.set(name, fileSet);
    let load = 0;
    for (const file of fileSet) load += sizes.get(file) ?? 0;
    loads.set(name, load);
  }
  const merged = new Map<string, { tokens: number; target: string }>();
  while (Object.keys(result).length > 1) {
    let donor = "";
    let bestLoad = Number.POSITIVE_INFINITY;
    for (const name of Object.keys(result)) {
      const load = loads.get(name) ?? 0;
      if (load < bestLoad || (load === bestLoad && name.localeCompare(donor) < 0)) { donor = name; bestLoad = load; }
    }
    if (donor === "" || bestLoad >= minTokens) break;
    const otherFiles = new Map<string, Set<string>>();
    const otherLoads = new Map<string, number>();
    for (const name of Object.keys(result)) {
      if (name === donor) continue;
      otherFiles.set(name, new Set(files.get(name) ?? []));
      otherLoads.set(name, loads.get(name) ?? 0);
    }
    const target = nearestModule(files.get(donor) ?? new Set(), otherFiles, otherLoads, { tokens: bestLoad, ...(maxTokens === undefined ? {} : { maxTokens }) });
    if (!target) break;
    merged.set(donor, { tokens: bestLoad, target });
    for (const file of files.get(donor) ?? []) files.get(target)!.add(file);
    files.delete(donor);
    loads.set(target, (loads.get(target) ?? 0) + bestLoad);
    loads.delete(donor);
    const targetNode = result[target]!;
    const donorNode = result[donor]!;
    targetNode.components = [...new Set([...(targetNode.components ?? []), ...(donorNode.components ?? [])])]
      .sort((a, b) => (components[a]?.relative_path ?? "").localeCompare(components[b]?.relative_path ?? "") || a.localeCompare(b));
    targetNode.path = commonDirectory([...files.get(target)!].sort());
    delete result[donor];
  }
  const rejected: Record<string, string> = {};
  for (const [donor, info] of merged) {
    let target = info.target;
    while (merged.has(target)) target = merged.get(target)!.target;
    rejected[donor] = `${info.tokens} code tokens below minimum ${minTokens}; merged into '${target}'`;
  }
  return { tree: result, rejected };
}

/** Keep entry points and add one stable representative per uncovered file. */
export function completeFileCandidates(
  ids: readonly string[],
  components: Readonly<Record<string, WikiNode>>,
  scopeFiles?: ReadonlySet<string>,
): string[] {
  const scope = scopeFiles ?? new Set(Object.values(components).map((node) => node.relative_path));
  const selected = new Set<string>();
  for (const id of ids) if (components[id] && scope.has(components[id]!.relative_path)) selected.add(id);
  const covered = componentFiles([...selected], components);
  for (const id of Object.keys(components).sort()) {
    const node = components[id]!;
    if (!scope.has(node.relative_path)) continue;
    if (!covered.has(node.relative_path) || node.component_type === "file") {
      selected.add(id);
      covered.add(node.relative_path);
    }
  }
  return [...selected].sort((a, b) => (components[a]?.relative_path ?? "").localeCompare(components[b]?.relative_path ?? "") || a.localeCompare(b));
}

/** Turn untrusted flat grouping into a complete, disjoint file partition. */
export function normalizeModulePartition(
  proposed: unknown,
  candidates: readonly string[],
  components: Readonly<Record<string, WikiNode>>,
): ModuleTree {
  if (typeof proposed !== "object" || proposed === null || Array.isArray(proposed)) return {};
  const known = new Set(candidates);
  const byFile = new Map<string, string[]>();
  for (const id of candidates) {
    const node = components[id];
    if (!node) continue;
    const list = byFile.get(node.relative_path) ?? [];
    list.push(id);
    byFile.set(node.relative_path, list);
  }
  const votes = new Map<string, Map<string, number>>();
  const entries = Object.entries(proposed as Record<string, unknown>);
  for (const [name, raw] of entries) {
    if (typeof raw !== "object" || raw === null) continue;
    const componentsRaw = (raw as { components?: unknown }).components;
    if (!Array.isArray(componentsRaw)) continue;
    for (const id of new Set(componentsRaw)) {
      if (typeof id !== "string" || !known.has(id)) continue;
      const node = components[id]!;
      if (!byFile.has(node.relative_path)) continue;
      const fileVotes = votes.get(node.relative_path) ?? new Map<string, number>();
      fileVotes.set(name, (fileVotes.get(name) ?? 0) + 1);
      votes.set(node.relative_path, fileVotes);
    }
  }
  if (votes.size === 0) return {};
  const assigned = new Map<string, string[]>();
  const assignedNames: string[] = [];
  const sizes = fileTokenCounts(components);
  const loads = new Map<string, number>();
  const addAssigned = (name: string, path: string): void => {
    if (!assigned.has(name)) { assigned.set(name, []); assignedNames.push(name); loads.set(name, 0); }
    assigned.get(name)!.push(path);
    loads.set(name, (loads.get(name) ?? 0) + (sizes.get(path) ?? 0));
  };
  for (const path of [...votes.keys()].sort()) {
    const fileVotes = votes.get(path)!;
    let winner = "";
    let bestVotes = -1;
    for (const [name, count] of fileVotes) {
      if (count > bestVotes || (count === bestVotes && name.localeCompare(winner) < 0)) { winner = name; bestVotes = count; }
    }
    addAssigned(winner, path);
  }
  const assignedOrder = [...assignedNames].sort();
  for (const path of [...byFile.keys()].filter((p) => !votes.has(p)).sort()) {
    const namesForScore = assignedOrder.filter((name) => loads.has(name));
    // Compute score ignoring overflow (overflow flag false) with tokens 0: (-proximity, load, name).
    let winner = "";
    let bestKey: [number, number, string] | undefined;
    for (const name of namesForScore) {
      const targetPaths = assigned.get(name) ?? [];
      let maxProx = 0;
      for (const target of targetPaths) {
        const a = path.split("/").slice(0, -1);
        const b = target.split("/").slice(0, -1);
        let depth = 0;
        for (let i = 0; i < Math.min(a.length, b.length); i += 1) { if (a[i] !== b[i]) break; depth += 1; }
        maxProx = Math.max(maxProx, depth);
      }
      const key: [number, number, string] = [-maxProx, loads.get(name) ?? 0, name];
      if (!bestKey || key[0] < bestKey[0] || (key[0] === bestKey[0] && (key[1] < bestKey[1] || (key[1] === bestKey[1] && key[2].localeCompare(bestKey[2]) < 0)))) {
        bestKey = key;
        winner = name;
      }
    }
    if (winner !== "") addAssigned(winner, path);
  }
  const tree: ModuleTree = {};
  for (const [name, paths] of assigned) {
    if (paths.length === 0) continue;
    tree[name] = {
      path: commonDirectory([...paths].sort()),
      components: [...paths].sort().flatMap((path) => [...new Set(byFile.get(path) ?? [])].sort()),
      children: {},
    };
  }
  return tree;
}

export function moduleFileOwners(tree: ModuleTree, components: Readonly<Record<string, WikiNode>>): Map<string, string[]> {
  const owners = new Map<string, string[]>();
  for (const entry of iterTreePaths(tree)) {
    if (!isLeafModule(entry.info)) continue;
    for (const file of componentFiles(entry.info.components ?? [], components)) {
      const list = owners.get(file) ?? [];
      list.push(entry.path.join("/"));
      owners.set(file, list);
    }
  }
  return owners;
}

export function validateModuleFileCoverage(
  tree: ModuleTree,
  components: Readonly<Record<string, WikiNode>>,
  scopeFiles?: ReadonlySet<string>,
): void {
  if (Object.keys(tree).length === 0) return;
  const expected = scopeFiles ?? componentFiles(Object.keys(components), components);
  const owners = moduleFileOwners(tree, components);
  const missing = [...expected].filter((file) => !owners.has(file)).sort();
  const duplicates = [...owners.entries()].filter(([, modules]) => modules.length > 1).map(([file, modules]) => `${file}:${modules.join(",")}`).sort();
  const outside = [...owners.keys()].filter((file) => !expected.has(file)).sort();
  if (missing.length > 0 || duplicates.length > 0 || outside.length > 0) {
    throw new Error(`Invalid module file coverage: missing=${missing.join(",")} duplicate_owners=${duplicates.join(",")} outside_scope=${outside.join(",")}`);
  }
}

export function prepareSubmodulePartition(
  specs: Record<string, string[]>,
  parentIds: readonly string[],
  components: Readonly<Record<string, WikiNode>>,
  existingChildren: ModuleTree,
): Record<string, string[]> {
  const locked = new Set<string>();
  const owners = moduleFileOwners(existingChildren, components);
  for (const file of owners.keys()) locked.add(file);
  const parentFiles = componentFiles(parentIds, components);
  const scope = new Set([...parentFiles].filter((file) => !locked.has(file)));
  const candidates = completeFileCandidates(parentIds, components, scope);
  const proposed: Record<string, { components: string[] }> = {};
  for (const [name, ids] of Object.entries(specs)) proposed[name] = { components: ids };
  const normalized = normalizeModulePartition(proposed, candidates, components);
  const result: Record<string, string[]> = {};
  for (const [name, info] of Object.entries(normalized)) result[name] = info.components;
  return result;
}

export function prepareSizedSubmodulePartition(
  specs: Record<string, string[]>,
  parentIds: readonly string[],
  components: Readonly<Record<string, WikiNode>>,
  existingChildren: ModuleTree,
  minTokens: number,
  maxTokens?: number,
): { partition: Record<string, string[]>; rejected: Record<string, string> } {
  const partition = prepareSubmodulePartition(specs, parentIds, components, existingChildren);
  const proposedTree: ModuleTree = {};
  for (const [name, ids] of Object.entries(partition)) proposedTree[name] = { components: ids, children: {} };
  const coalesced = coalesceSmallModules(proposedTree, components, minTokens, maxTokens);
  const rejected = coalesced.rejected;
  for (const name of Object.keys(specs)) {
    if (!(name in partition)) rejected[name] = "no unassigned files in the current module scope";
  }
  if (Object.keys(coalesced.tree).length < 2) {
    for (const name of Object.keys(partition)) {
      const tokens = getModuleTokenCount(components, componentFiles(partition[name] ?? [], components));
      const detail = tokens < minTokens ? `${tokens} code tokens below minimum ${minTokens}; ` : "";
      rejected[name] = `${detail}partition has fewer than two viable children after applying the ${minTokens}-token minimum; no child pages created, write these files directly in the parent`;
    }
    return { partition: {}, rejected };
  }
  const result: Record<string, string[]> = {};
  for (const [name, info] of Object.entries(coalesced.tree)) result[name] = info.components;
  return { partition: result, rejected };
}

export function virtualWholeRepoTree(repoName: string, tracked: readonly string[]): ModuleTree {
  return { [repoName]: { components: [...tracked].sort(), children: {} } };
}

export function leafDependents(
  tree: ModuleTree,
  graph: Readonly<Record<string, WikiNode>>,
  owner = ownerMap(tree),
): Map<string, Set<string>> {
  const units = unitPaths(tree);
  const result = new Map<string, Set<string>>();
  const byKey = new Map(units.map((path) => [path.join("/"), path]));
  for (const path of units) result.set(path.join("/"), new Set());
  for (const [user, node] of Object.entries(graph)) {
    const userLeaf = resolveOwner(owner, user);
    if (!userLeaf) continue;
    const userKey = userLeaf.join("/");
    for (const used of node.depends_on ?? []) {
      const usedLeaf = resolveOwner(owner, used);
      if (!usedLeaf) continue;
      const usedKey = usedLeaf.join("/");
      if (usedKey !== userKey && byKey.has(usedKey)) {
        if (!result.has(usedKey)) result.set(usedKey, new Set());
        result.get(usedKey)!.add(userKey);
      }
    }
  }
  return result;
}
