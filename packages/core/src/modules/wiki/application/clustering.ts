import { sha256Hex } from "../../../kernel/hash.js";
import type { FileStore } from "../../../kernel/files.js";
import { joinPath } from "../../../kernel/paths.js";
import { ensureArtifactModule } from "../domain/artifacts.js";
import { CLUSTERING_BATCH_CACHE_FILENAME, TEMP_DIR } from "./docs.js";
import {
  coalesceSmallModules,
  commonPath,
  completeFileCandidates,
  componentFiles,
  fileTokenCounts,
  getModuleTokenCount,
  normalizeModulePartition,
  validateModuleFileCoverage,
} from "../domain/graph.js";
import type { ModuleNode, ModuleTree, WikiNode, WikiOptions } from "../domain/types.js";

export type WikiCompleter = (prompt: string) => Promise<string | null> | string | null;

export interface ClusterConfig {
  min_token_per_module: number;
  max_token_per_module: number;
  max_token_per_leaf_module: number;
  max_depth: number;
  max_tokens?: number;
  max_leaf_nodes_per_cluster?: number;
  cluster_batch_cache?: boolean;
  docs_dir?: string;
  provider?: string;
  cluster_model?: string | null;
  main_model?: string;
  llm_base_url?: string;
  azure_deployment?: string;
  api_version?: string;
  aws_region?: string;
  google_project?: string;
  google_location?: string;
  min_modules_for_super_grouping?: number;
}

export const DEFAULT_MAX_LEAF_NODES_PER_CLUSTER = 100;
export const DEFAULT_MIN_MODULES_FOR_SUPER_GROUPING = 3;
export const CACHE_VERSION = 4;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Python-style ast.literal_eval approximation for LLM tags (single quotes, bare keys). */
function parseLiteral(value: string): unknown {
  const trimmed = value.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    let text = "";
    let inSingle = false;
    let inDouble = false;
    let escaped = false;
    const chars = [...trimmed];
    for (let i = 0; i < chars.length; i += 1) {
      const ch = chars[i]!;
      if (inSingle) {
        if (escaped) { text += ch; escaped = false; continue; }
        if (ch === "\\") { escaped = true; text += ch; continue; }
        if (ch === "'") { text += '"'; inSingle = false; continue; }
        if (ch === '"') { text += '\\"'; continue; }
        text += ch;
        continue;
      }
      if (inDouble) {
        if (escaped) { text += ch; escaped = false; continue; }
        if (ch === "\\") { escaped = true; text += ch; continue; }
        if (ch === '"') { inDouble = false; }
        text += ch;
        continue;
      }
      if (ch === "'") { inSingle = true; text += '"'; continue; }
      if (ch === '"') { inDouble = true; text += ch; continue; }
      // Quote bare identifier keys after { or ,
      if (/[A-Za-z_]/.test(ch)) {
        const prevNonSpace = text.trimEnd();
        if (prevNonSpace === "" || prevNonSpace.endsWith("{") || prevNonSpace.endsWith(",")) {
          let j = i;
          while (j < chars.length && /[A-Za-z0-9_]/.test(chars[j]!)) j += 1;
          const word = chars.slice(i, j).join("");
          let k = j;
          while (k < chars.length && /\s/.test(chars[k]!)) k += 1;
          if (chars[k] === ":" && !["true", "false", "null", "None", "True", "False"].includes(word)) {
            text += `"${word}"`; i = j - 1; continue;
          }
        }
      }
      if (ch === "T" && chars.slice(i, i + 4).join("") === "True") { text += "true"; i += 3; continue; }
      if (ch === "F" && chars.slice(i, i + 5).join("") === "False") { text += "false"; i += 4; continue; }
      if (ch === "N" && chars.slice(i, i + 4).join("") === "None") { text += "null"; i += 3; continue; }
      text += ch;
    }
    // Convert Python tuples to arrays (best effort: ( ... ) not inside JSON strings; for our use lists are usual)
    try { return JSON.parse(text); } catch { return null; }
  }
}

export function parseGroupedComponents(response: string | null | undefined): Record<string, unknown> | null {
  if (!response || !response.includes("<GROUPED_COMPONENTS>") || !response.includes("</GROUPED_COMPONENTS>")) return null;
  const raw = response.split("<GROUPED_COMPONENTS>")[1]!.split("</GROUPED_COMPONENTS>")[0] ?? "";
  const parsed = parseLiteral(raw);
  return asRecord(parsed);
}

export function parseGroupedModules(response: string | null | undefined): Record<string, { modules?: unknown }> | null {
  if (!response || !response.includes("<GROUPED_MODULES>") || !response.includes("</GROUPED_MODULES>")) return null;
  const parseSuperGroupResponse = parseLiteral(response.split("<GROUPED_MODULES>")[1]!.split("</GROUPED_MODULES>")[0] ?? "");
  const record = asRecord(parseSuperGroupResponse);
  return record as Record<string, { modules?: unknown }> | null;
}

export { coalesceSmallModules };

export function partitionLeafNodesByStructure(
  leafNodes: readonly string[],
  components: Readonly<Record<string, WikiNode>>,
  fits: (ids: string[]) => boolean,
): string[][] {
  const valid = leafNodes.filter((id) => Object.hasOwn(components, id)).sort((a, b) => {
    const pa = components[a]!.relative_path;
    const pb = components[b]!.relative_path;
    return pa.localeCompare(pb) || a.localeCompare(b);
  });
  if (valid.length === 0 || fits(valid)) return [valid];
  const pathParts = (node: string): string[] => components[node]!.relative_path.replace(/^\/+|\/+$/g, "").split("/");
  const chunk = (nodes: string[]): string[][] => {
    let size = nodes.length;
    while (size > 1 && !fits(nodes.slice(0, size))) size = Math.ceil(size / 2);
    const slices: string[][] = [];
    for (let i = 0; i < nodes.length; i += size) slices.push(nodes.slice(i, i + size));
    return slices;
  };
  const split = (nodes: string[], depth: number): string[][] => {
    const byPrefix = new Map<string, string[]>();
    for (const node of nodes) {
      const key = pathParts(node).slice(0, depth).join("/");
      const list = byPrefix.get(key) ?? [];
      list.push(node);
      byPrefix.set(key, list);
    }
    const groups: string[][] = [];
    for (const prefix of [...byPrefix.keys()].sort()) {
      const sub = byPrefix.get(prefix)!;
      if (fits(sub)) groups.push(sub);
      else if (sub.some((node) => pathParts(node).length > depth)) groups.push(...split(sub, depth + 1));
      else groups.push(...chunk(sub));
    }
    return groups;
  };
  const batches: string[][] = [];
  let current: string[] = [];
  for (const group of split(valid, 1)) {
    if (current.length === 0) current = group;
    else if (fits([...current, ...group])) current.push(...group);
    else { batches.push(current); current = group; }
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

export function clusterBatchFits(nodeIds: readonly string[], config: Pick<ClusterConfig, "max_tokens" | "max_leaf_nodes_per_cluster">): boolean {
  const maxNodes = config.max_leaf_nodes_per_cluster ?? DEFAULT_MAX_LEAF_NODES_PER_CLUSTER;
  if (nodeIds.length > maxNodes) return false;
  const outputBudget = Math.max(2048, Math.floor((config.max_tokens ?? 8192) / 2));
  return Math.ceil(nodeIds.join("\n").length / 4) <= outputBudget;
}

export function formatPotentialCoreComponents(
  leafNodes: readonly string[],
  components: Readonly<Record<string, WikiNode>>,
): { idsOnly: string; withCode: string } {
  const byFile = new Map<string, string[]>();
  for (const id of leafNodes) {
    const node = components[id];
    if (!node) continue;
    const list = byFile.get(node.relative_path) ?? [];
    list.push(id);
    byFile.set(node.relative_path, list);
  }
  let idsOnly = "";
  let withCode = "";
  for (const file of [...byFile.keys()].sort()) {
    const fileNodes = byFile.get(file)!;
    let header = `# ${file}`;
    if (fileNodes.every((id) => components[id]?.component_type === "artifact")) {
      header += ` (artifact: ${components[fileNodes[0]!]?.artifact_class || "config"})`;
    }
    idsOnly += `${header}\n`;
    withCode += `${header}\n`;
    for (const id of fileNodes) {
      idsOnly += `\t${id}\n`;
      withCode += `\t${id}\n${components[id]?.source_code ?? ""}\n`;
    }
  }
  return { idsOnly, withCode };
}

export function clusteringInputTokenCount(leafNodes: readonly string[], components: Readonly<Record<string, WikiNode>>): number {
  return Math.ceil(formatPotentialCoreComponents(leafNodes, components).withCode.length / 4);
}

function mergeModuleTrees(target: ModuleTree, addition: ModuleTree): void {
  for (const [name, info] of Object.entries(addition)) {
    if (!(name in target)) {
      target[name] = JSON.parse(JSON.stringify(info)) as ModuleNode;
      continue;
    }
    const existing = target[name]!;
    const seen = new Set(existing.components ?? []);
    const merged = [...(existing.components ?? [])];
    for (const component of info.components ?? []) {
      if (!seen.has(component)) { seen.add(component); merged.push(component); }
    }
    existing.components = merged;
    const paths = [existing.path ?? "", info.path ?? ""];
    existing.path = paths.every((path) => path !== "") ? commonPath(paths) : "";
  }
}

function batchFallbackName(batch: readonly string[], components: Readonly<Record<string, WikiNode>>, existing: ModuleTree): string {
  const prefix = commonPath(batch.map((id) => components[id]?.relative_path ?? "").filter(Boolean));
  const base = prefix ? prefix.replaceAll("/", "_") : "root";
  const taken = new Set(Object.keys(existing));
  if (!taken.has(base)) return base;
  let suffix = 2;
  while (taken.has(`${base}_${suffix}`)) suffix += 1;
  return `${base}_${suffix}`;
}

export function structuralFallback(
  candidates: readonly string[],
  components: Readonly<Record<string, WikiNode>>,
  threshold: number,
  minTokens = 1000,
): ModuleTree {
  const byFile = new Map<string, string[]>();
  for (const id of candidates) {
    const node = components[id];
    if (!node) continue;
    const list = byFile.get(node.relative_path) ?? [];
    list.push(id);
    byFile.set(node.relative_path, list);
  }
  const sizes = fileTokenCounts(components);
  const groups: string[][] = [];
  let current: string[] = [];
  let currentTokens = 0;
  for (const path of [...byFile.keys()].sort()) {
    if (current.length > 0 && currentTokens + (sizes.get(path) ?? 0) > threshold) {
      groups.push(current); current = []; currentTokens = 0;
    }
    current.push(...(byFile.get(path) ?? []));
    currentTokens += sizes.get(path) ?? 0;
  }
  if (current.length > 0) groups.push(current);
  let tree: ModuleTree = {};
  for (const group of groups) {
    const name = batchFallbackName(group, components, tree);
    tree[name] = {
      path: commonPath([...componentFiles(group, components)].sort()),
      components: group,
      children: {},
    };
  }
  tree = coalesceSmallModules(tree, components, minTokens, threshold).tree;
  return Object.keys(tree).length > 1 ? tree : {};
}

export function clusteringCacheScope(modulePath: readonly string[]): string {
  return modulePath.length === 0 ? "__root__" : modulePath.join("/");
}

export function batchEntryKey(scope: string, batchIndex: number, nodeIds: readonly string[], requestFingerprint: string): string {
  const canonical = JSON.stringify([...nodeIds].sort());
  const digest = sha256Hex(canonical).slice(0, 16);
  return `${scope}|${batchIndex}|${digest}|${requestFingerprint}`;
}

export function clusteringRequestFingerprint(
  repoPath: string,
  options: Partial<WikiOptions> & Partial<ClusterConfig>,
  prompt: string,
  config?: Partial<ClusterConfig>,
): string {
  const routing = {
    provider: config?.provider ?? null,
    cluster_model: config?.cluster_model ?? null,
    main_model: config?.main_model ?? null,
    llm_base_url: config?.llm_base_url ?? null,
    azure_deployment: config?.azure_deployment ?? null,
    api_version: config?.api_version ?? null,
    aws_region: config?.aws_region ?? null,
    google_project: config?.google_project ?? null,
    google_location: config?.google_location ?? null,
    max_tokens: config?.max_tokens ?? options.max_tokens ?? null,
  };
  return sha256Hex(JSON.stringify({ repo: repoPath, routing, prompt }));
}

export function clusteringBatchCachePath(docsDir: string): string {
  return joinPath(docsDir, TEMP_DIR, CLUSTERING_BATCH_CACHE_FILENAME);
}

interface CacheEntry {
  scope: string;
  request_fingerprint: string;
  batch_index: number;
  node_ids: string[];
  partial_tree: ModuleTree;
}

function validCacheEntry(entry: unknown): entry is CacheEntry {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return false;
  const record = entry as Record<string, unknown>;
  if (typeof record.scope !== "string" || typeof record.request_fingerprint !== "string" || record.request_fingerprint === "") return false;
  if (typeof record.batch_index !== "number" || !Number.isInteger(record.batch_index) || record.batch_index <= 0) return false;
  if (!Array.isArray(record.node_ids) || !record.node_ids.every((id) => typeof id === "string")) return false;
  const partial = asRecord(record.partial_tree);
  if (!partial || Object.keys(partial).length === 0) return false;
  const ids = new Set(record.node_ids as string[]);
  for (const [name, infoRaw] of Object.entries(partial)) {
    if (typeof name !== "string") return false;
    const info = asRecord(infoRaw);
    if (!info) return false;
    if (typeof (info.path ?? "") !== "string") return false;
    if (!Array.isArray(info.components) || !info.components.every((id) => typeof id === "string" && ids.has(id))) return false;
  }
  return true;
}

export class ClusterBatchCache {
  private readonly path: string;
  private data: { version: number; entries: Record<string, CacheEntry> } = { version: CACHE_VERSION, entries: {} };
  private readonly enabled: boolean;
  constructor(private readonly files: FileStore, docsDir: string, enabled = true) {
    this.enabled = enabled && docsDir !== "";
    this.path = this.enabled ? clusteringBatchCachePath(docsDir) : "";
  }
  async load(): Promise<void> {
    if (!this.enabled) return;
    try {
      if (!(await this.files.isFile(this.path))) return;
      const raw = asRecord(JSON.parse(await this.files.readText(this.path)));
      if (!raw || raw.version !== CACHE_VERSION) return;
      const entries = asRecord(raw.entries);
      if (!entries) return;
      const filtered: Record<string, CacheEntry> = {};
      for (const [key, entry] of Object.entries(entries)) if (validCacheEntry(entry)) filtered[key] = entry;
      this.data = { version: CACHE_VERSION, entries: filtered };
    } catch {
      // unreadable cache is a miss
    }
  }
  entryCount(): number { return Object.keys(this.data.entries).length; }
  scopeEntryCount(scope: string): number { return Object.values(this.data.entries).filter((entry) => entry.scope === scope).length; }
  async save(): Promise<boolean> {
    if (!this.enabled) return false;
    try {
      await this.files.writeTextAtomic(this.path, `${JSON.stringify(this.data, null, 4)}\n`);
      return true;
    } catch {
      return false;
    }
  }
  async deleteScopes(scopes: readonly string[]): Promise<void> {
    if (!this.enabled || scopes.length === 0) return;
    const selected = new Set(scopes);
    const remaining: Record<string, CacheEntry> = {};
    let changed = false;
    for (const [key, entry] of Object.entries(this.data.entries)) {
      const remove = [...selected].some((scope) => entry.scope === scope || entry.scope.startsWith(`${scope}/`));
      if (remove) changed = true; else remaining[key] = entry;
    }
    if (!changed) return;
    this.data.entries = remaining;
    if (Object.keys(remaining).length > 0) await this.save();
    else await this.files.remove(this.path, { force: true }).catch(() => undefined);
  }
  lookup(scope: string, batchIndex: number, nodeIds: readonly string[], requestFingerprint: string): ModuleTree | null {
    if (!this.enabled) return null;
    const key = batchEntryKey(scope, batchIndex, nodeIds, requestFingerprint);
    const entry = this.data.entries[key];
    if (!entry || !validCacheEntry(entry)) return null;
    if (JSON.stringify(entry.node_ids) !== JSON.stringify([...nodeIds].sort())) return null;
    if (entry.scope !== scope || entry.batch_index !== batchIndex || entry.request_fingerprint !== requestFingerprint) return null;
    return JSON.parse(JSON.stringify(entry.partial_tree)) as ModuleTree;
  }
  async store(scope: string, batchIndex: number, nodeIds: readonly string[], partialTree: ModuleTree, requestFingerprint: string): Promise<void> {
    if (!this.enabled || Object.keys(partialTree).length === 0) return;
    const key = batchEntryKey(scope, batchIndex, nodeIds, requestFingerprint);
    const entry: CacheEntry = {
      scope,
      batch_index: batchIndex,
      node_ids: [...nodeIds].sort(),
      request_fingerprint: requestFingerprint,
      partial_tree: JSON.parse(JSON.stringify(partialTree)) as ModuleTree,
    };
    if (!validCacheEntry(entry)) return;
    this.data.entries[key] = entry;
    await this.save();
  }
}

export async function deleteClusteringBatchCache(files: FileStore, docsDir: string, scopes?: readonly string[]): Promise<void> {
  if (!docsDir) return;
  const path = clusteringBatchCachePath(docsDir);
  if (scopes !== undefined) {
    if (scopes.length === 0) return;
    const cache = new ClusterBatchCache(files, docsDir);
    await cache.load();
    await cache.deleteScopes(scopes);
    return;
  }
  if (await files.exists(path)) await files.remove(path, { force: true }).catch(() => undefined);
}

function structuralGroups(candidates: readonly string[], components: Readonly<Record<string, WikiNode>>, maxTokens: number, minTokens: number): ModuleTree {
  return structuralFallback(candidates, components, maxTokens, minTokens);
}

function buildClusterPrompt(
  candidates: readonly string[],
  components: Readonly<Record<string, WikiNode>>,
  tree: ModuleTree,
  moduleName: string | null,
): string {
  const { idsOnly } = formatPotentialCoreComponents(candidates, components);
  if (moduleName !== null) {
    return [
      `Cluster the files below into sub-modules of \`${moduleName}\`.`,
      "Return only <GROUPED_COMPONENTS>{JSON object moduleName: {path, components:[ids]}}</GROUPED_COMPONENTS>.",
      `<MODULE_TREE>${JSON.stringify(tree)}</MODULE_TREE>`,
      `<POTENTIAL_CORE_COMPONENTS>\n${idsOnly}</POTENTIAL_CORE_COMPONENTS>`,
    ].join("\n");
  }
  return [
    "Group every component below into cohesive architecture modules.",
    "Return only <GROUPED_COMPONENTS>{JSON object moduleName: {path, components:[ids]}}</GROUPED_COMPONENTS>.",
    `<POTENTIAL_CORE_COMPONENTS>\n${idsOnly}</POTENTIAL_CORE_COMPONENTS>`,
  ].join("\n");
}

export interface ClusterInvocationOptions {
  files?: FileStore;
  current_module_tree?: ModuleTree;
  current_module_path?: readonly string[];
  current_module_name?: string | null;
  scope_files?: ReadonlySet<string>;
  completer?: WikiCompleter;
  repo_path?: string;
}

export async function clusterModules(
  leafNodes: readonly string[],
  components: Readonly<Record<string, WikiNode>>,
  config: ClusterConfig,
  options: ClusterInvocationOptions = {},
): Promise<ModuleTree> {
  const currentModuleTree = options.current_module_tree ?? {};
  const currentModulePath = [...(options.current_module_path ?? [])];
  const scopeFiles = options.scope_files ?? (options.current_module_name ? componentFiles(leafNodes, components) : componentFiles(Object.keys(components), components));
  const leaves = leafNodes.filter((id) => Object.hasOwn(components, id) && scopeFiles.has(components[id]!.relative_path));
  const candidates = completeFileCandidates(leaves, components, scopeFiles);
  const inputTokens = getModuleTokenCount(components, scopeFiles);
  const threshold = config.max_token_per_module;
  const minimum = config.min_token_per_module;
  if (inputTokens <= threshold || inputTokens < 2 * minimum) return {};
  if (scopeFiles.size <= 1) return {};
  const batches = partitionLeafNodesByStructure(candidates, components, (ids) => clusterBatchFits(ids, config));
  let moduleTree: ModuleTree = {};
  if (batches.length === 1) {
    const response = options.completer ? await Promise.resolve(options.completer(buildClusterPrompt(batches[0]!, components, currentModuleTree, options.current_module_name ?? null))).catch(() => null) : null;
    const parsed = parseGroupedComponents(response);
    if (parsed) moduleTree = normalizeModulePartition(parsed, batches[0]!, components);
  } else {
    moduleTree = await clusterBatches(batches, components, config, currentModuleTree, currentModulePath, options);
  }
  moduleTree = normalizeModulePartition(moduleTree, candidates, components);
  if (Object.keys(moduleTree).length <= 1) {
    moduleTree = structuralGroups(candidates, components, threshold, minimum);
  }
  moduleTree = coalesceSmallModules(moduleTree, components, minimum, threshold).tree;
  if (Object.keys(moduleTree).length < 2) return {};
  if (Object.keys(currentModuleTree).length === 0) {
    for (const [moduleName, moduleInfo] of Object.entries(moduleTree)) {
      const subFiles = componentFiles(moduleInfo.components ?? [], components);
      const subLeaves = leaves.filter((id) => subFiles.has(components[id]!.relative_path));
      const nested = await clusterModules(subLeaves, components, config, {
        current_module_tree: { [moduleName]: moduleInfo },
        current_module_path: [moduleName],
        current_module_name: moduleName,
        scope_files: subFiles,
        ...(options.completer === undefined ? {} : { completer: options.completer }),
        ...(options.files === undefined ? {} : { files: options.files }),
        ...(options.repo_path === undefined ? {} : { repo_path: options.repo_path }),
      });
      moduleInfo.children = nested[moduleName]?.children ?? {};
      moduleInfo.components = [...new Set([...(moduleInfo.components ?? []), ...Object.values(moduleInfo.children).flatMap((child) => child.components ?? [])])].sort();
    }
    validateModuleFileCoverage(moduleTree, components, scopeFiles);
    return moduleTree;
  }
  // Nested invocation: merge into given current tree at current path.
  const nestedForEach: ModuleTree = {};
  for (const [moduleName, moduleInfo] of Object.entries(moduleTree)) {
    const subFiles = componentFiles(moduleInfo.components ?? [], components);
    const subLeaves = leaves.filter((id) => subFiles.has(components[id]!.relative_path));
    const nested = await clusterModules(subLeaves, components, config, {
      current_module_tree: { [moduleName]: moduleInfo },
      current_module_path: [moduleName],
      current_module_name: moduleName,
      scope_files: subFiles,
      ...(options.completer === undefined ? {} : { completer: options.completer }),
      ...(options.files === undefined ? {} : { files: options.files }),
      ...(options.repo_path === undefined ? {} : { repo_path: options.repo_path }),
    });
    moduleInfo.children = nested[moduleName]?.children ?? {};
    moduleInfo.components = [...new Set([...(moduleInfo.components ?? []), ...Object.values(moduleInfo.children).flatMap((child) => child.components ?? [])])].sort();
    nestedForEach[moduleName] = moduleInfo;
  }
  void currentModulePath;
  validateModuleFileCoverage(nestedForEach, components, scopeFiles);
  return nestedForEach;
}

async function clusterBatches(
  batches: readonly string[][],
  components: Readonly<Record<string, WikiNode>>,
  config: ClusterConfig,
  currentTree: ModuleTree,
  currentPath: readonly string[],
  options: ClusterInvocationOptions,
): Promise<ModuleTree> {
  const useCache = config.cluster_batch_cache !== false && Boolean(config.docs_dir) && options.files !== undefined;
  let batchCache: ClusterBatchCache | null = null;
  const cacheScope = clusteringCacheScope(currentPath);
  if (useCache && config.docs_dir && options.files) {
    batchCache = new ClusterBatchCache(options.files, config.docs_dir);
    await batchCache.load();
  }
  const merged: ModuleTree = {};
  for (let index = 0; index < batches.length; index += 1) {
    const batch = batches[index]!;
    const prompt = buildClusterPrompt(batch, components, currentTree, options.current_module_name ?? null);
    const fingerprint = clusteringRequestFingerprint(options.repo_path ?? ".", {}, prompt, config);
    if (batchCache) {
      const cached = batchCache.lookup(cacheScope, index + 1, batch, fingerprint);
      if (cached) { mergeModuleTrees(merged, cached); continue; }
    }
    let response: string | null = null;
    if (options.completer) response = await Promise.resolve(options.completer(prompt));
    const partial = normalizeModulePartition(parseGroupedComponents(response), batch, components);
    if (batchCache && Object.keys(partial).length > 0) await batchCache.store(cacheScope, index + 1, batch, partial, fingerprint);
    if (Object.keys(partial).length === 0) {
      const name = batchFallbackName(batch, components, merged);
      merged[name] = {
        path: commonPath(batch.map((id) => components[id]?.relative_path ?? "").filter(Boolean)),
        components: [...batch],
        children: {},
      };
    } else mergeModuleTrees(merged, partial);
  }
  return merged;
}

export async function superGroupModules(
  tree: ModuleTree,
  config: ClusterConfig,
  completer?: WikiCompleter,
): Promise<ModuleTree> {
  const minModules = config.min_modules_for_super_grouping ?? DEFAULT_MIN_MODULES_FOR_SUPER_GROUPING;
  if (minModules <= 0) return tree;
  if (Object.keys(tree).length <= minModules) return tree;
  const prompt = [
    "Group these top-level modules into architectural subsystems.",
    "Return only <GROUPED_MODULES>{JSON object subsystem: {modules:[names]}}</GROUPED_MODULES>.",
    ...Object.entries(tree).map(([name, node]) => `${name}\tpath=${node.path ?? ""}\tcomponents=${(node.components ?? []).join(", ")}`),
  ].join("\n");
  const response = completer ? await Promise.resolve(completer(prompt)).catch(() => null) : null;
  const grouping = parseGroupedModules(response);
  if (!grouping) return tree;
  const assigned = new Set<string>();
  const subsystems: Array<[string, string[]]> = [];
  for (const [subsystemName, info] of Object.entries(grouping)) {
    const members = Array.isArray(info?.modules) ? info.modules : null;
    if (!members) continue;
    const valid: string[] = [];
    for (const member of members) {
      if (typeof member !== "string" || !Object.hasOwn(tree, member)) continue;
      if (assigned.has(member)) continue;
      assigned.add(member);
      valid.push(member);
    }
    if (valid.length > 0) subsystems.push([subsystemName, valid]);
  }
  const unassigned = Object.keys(tree).filter((name) => !assigned.has(name));
  if (subsystems.length <= 1 || subsystems.length + unassigned.length >= Object.keys(tree).length) return tree;
  const result: ModuleTree = {};
  for (const [subsystemName, members] of subsystems) {
    if (members.length === 1) { result[members[0]!] = tree[members[0]!]!; continue; }
    const components: string[] = [];
    const seen = new Set<string>();
    for (const member of members) for (const component of tree[member]?.components ?? []) {
      if (!seen.has(component)) { seen.add(component); components.push(component); }
    }
    const children: Record<string, ModuleNode> = {};
    for (const member of members) children[member] = tree[member]!;
    result[subsystemName] = {
      path: commonPath(members.map((member) => tree[member]?.path ?? "").filter(Boolean)),
      components,
      children,
    };
  }
  for (const name of unassigned) result[name] = tree[name]!;
  return result;
}

export async function ensureArtifactModuleWithOptions(
  tree: ModuleTree,
  leafNodes: readonly string[],
  components: Readonly<Record<string, WikiNode>>,
  minTokens: number,
): Promise<ModuleTree> {
  return ensureArtifactModule(tree, leafNodes, components, minTokens);
}
