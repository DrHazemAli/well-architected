import type { FileStore } from "../../../kernel/files.js";
import { dirnamePath, joinPath } from "../../../kernel/paths.js";
import { pageTitleFromMarkdown, docRelpaths, moduleDocRelpath, normalizeLayout, rewritePageLinks, OVERVIEW_STEM, OVERVIEW_FILENAME, LAYOUTS } from "../domain/layout.js";
import { collectModuleTreeNames } from "../domain/naming.js";
import { iterTreePaths } from "../domain/graph.js";
import { normalizeModuleTree } from "../domain/schema.js";
import type { ModuleTree, WikiLayout } from "../domain/types.js";

export const METADATA_FILENAME = "metadata.json";
export const TEMP_DIR = "temp";
export const MODULE_TREE_FILENAME = "module_tree.json";
export const FIRST_MODULE_TREE_FILENAME = "first_module_tree.json";
export const UPDATE_RECORD_FILENAME = "update_record.json";
export const REFERENCE_INDEX_FILENAME = "reference_index.json";
export const ARTIFACT_INDEX_FILENAME = "artifact_index.json";
export const CLUSTERING_BATCH_CACHE_FILENAME = "clustering_batch_cache.json";
export const DEPENDENCY_GRAPHS_DIR = "dependency_graphs";

export async function ensureDir(files: FileStore, path: string): Promise<void> {
  await files.mkdir(path, true);
}

export async function readJsonFile<T>(files: FileStore, path: string): Promise<T | null> {
  try {
    if (!(await files.isFile(path))) return null;
    return JSON.parse(await files.readText(path)) as T;
  } catch {
    return null;
  }
}

export async function writeJsonFile(files: FileStore, path: string, value: unknown, indent = 2): Promise<void> {
  await files.writeTextAtomic(path, `${JSON.stringify(value, null, indent)}\n`);
}

export async function loadModuleTree(files: FileStore, docsDir: string): Promise<ModuleTree> {
  const raw = await readJsonFile<unknown>(files, joinPath(docsDir, MODULE_TREE_FILENAME));
  return normalizeModuleTree(raw) ?? {};
}

export async function readLayout(files: FileStore, docsDir: string): Promise<WikiLayout> {
  const metadata = await readJsonFile<Record<string, unknown>>(files, joinPath(docsDir, METADATA_FILENAME));
  const info = metadata?.generation_info;
  if (typeof info === "object" && info !== null && "layout" in info) {
    const layout = (info as { layout?: unknown }).layout;
    if (layout === "flat" || layout === "hierarchical") return layout;
  }
  const pages = await listDocFiles(files, docsDir);
  if (Object.values(pages).some((rel) => rel.includes("/"))) return "hierarchical";
  return "flat";
}

export async function docsLayout(files: FileStore, docsDir: string): Promise<WikiLayout> {
  if (!(await files.isFile(joinPath(docsDir, METADATA_FILENAME)))) return "hierarchical";
  return readLayout(files, docsDir);
}

function treePathRels(tree: ModuleTree): Array<{ name: string; path: string[] }> {
  return iterTreePaths(tree).map((entry) => ({ name: entry.path[entry.path.length - 1]!, path: entry.path }));
}

export async function listDocFiles(
  files: FileStore,
  docsDir: string,
  tree?: ModuleTree,
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const entries = await files.readdir(docsDir).catch(() => []);
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith(".md") && !entry.name.startsWith(".")) {
      result[entry.name.slice(0, -3)] = entry.name;
    }
  }
  const moduleTree = tree ?? await loadModuleTree(files, docsDir);
  for (const { name, path } of treePathRels(moduleTree)) {
    const rel = moduleDocRelpath(path, "hierarchical");
    if (!rel.includes("/")) continue;
    if (await files.isFile(joinPath(docsDir, ...rel.split("/")))) result[name] = rel;
  }
  return result;
}

function candidateRelpaths(name: string, tree: ModuleTree): string[] {
  if (name === OVERVIEW_STEM) return [OVERVIEW_FILENAME];
  const result: string[] = [];
  for (const entry of treePathRels(tree)) {
    if (entry.name === name) { result.push(moduleDocRelpath(entry.path, "hierarchical")); break; }
  }
  if (!result.includes(`${name}.md`)) result.push(`${name}.md`);
  return result;
}

export async function resolveModuleDocPath(
  files: FileStore,
  docsDir: string,
  name: string,
  tree?: ModuleTree,
  search = false,
): Promise<string | null> {
  const moduleTree = tree ?? await loadModuleTree(files, docsDir);
  for (const rel of candidateRelpaths(name, moduleTree)) {
    const path = joinPath(docsDir, ...rel.split("/"));
    if (await files.isFile(path)) return rel;
  }
  if (search && name !== OVERVIEW_STEM) {
    const target = `${name}.md`;
    const walk = async (relativeDir: string): Promise<string | null> => {
      const entries = await files.readdir(relativeDir === "" ? docsDir : joinPath(docsDir, relativeDir)).catch(() => []);
      const dirs = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== TEMP_DIR).map((entry) => entry.name).sort();
      for (const entry of entries) if (entry.isFile() && entry.name === target) return relativeDir === "" ? target : `${relativeDir}/${target}`;
      for (const dir of dirs) {
        const found = await walk(relativeDir === "" ? dir : `${relativeDir}/${dir}`);
        if (found) return found;
      }
      return null;
    };
    return walk("");
  }
  return null;
}

export async function findDoc(
  files: FileStore,
  docsDir: string,
  name: string,
  tree?: ModuleTree,
  search = false,
): Promise<string | null> {
  return resolveModuleDocPath(files, docsDir, name, tree, search);
}

export async function docPathMap(files: FileStore, docsDir: string, tree?: ModuleTree): Promise<Record<string, string>> {
  const moduleTree = tree ?? await loadModuleTree(files, docsDir);
  const paths = docRelpaths(moduleTree, await readLayout(files, docsDir));
  const actual = await listDocFiles(files, docsDir, moduleTree);
  return { ...paths, ...actual };
}

export function targetDocPath(docsDir: string, name: string, layout: WikiLayout, tree?: ModuleTree): string {
  if (name === OVERVIEW_STEM) return joinPath(docsDir, OVERVIEW_FILENAME);
  if (tree) {
    for (const entry of iterTreePaths(tree)) {
      if (entry.path[entry.path.length - 1] === name) return joinPath(docsDir, ...moduleDocRelpath(entry.path, layout).split("/"));
    }
  }
  return joinPath(docsDir, `${name}.md`);
}

export async function pagePath(files: FileStore, docsDir: string, stem: string, tree?: ModuleTree): Promise<string> {
  const existing = await findDoc(files, docsDir, stem, tree, true);
  if (existing !== null) return joinPath(docsDir, ...existing.split("/"));
  const layout = await readLayout(files, docsDir);
  return targetDocPath(docsDir, stem, layout, tree);
}

async function removeEmptyParents(files: FileStore, docsDir: string, path: string): Promise<void> {
  const root = docsDir.replace(/\/+$/, "");
  let parent = dirnamePath(path);
  while (parent !== root && parent.startsWith(`${root}/`)) {
    try {
      const entries = await files.readdir(parent);
      if (entries.length > 0) break;
      await files.rmdir(parent);
    } catch { break; }
    parent = dirnamePath(parent);
  }
}

export async function removeDocFile(files: FileStore, docsDir: string, path: string): Promise<boolean> {
  if (!(await files.isFile(path))) return false;
  await files.remove(path, { force: true });
  await removeEmptyParents(files, docsDir, path);
  return true;
}

export async function relocateDocs(files: FileStore, docsDir: string, tree: ModuleTree, layout: WikiLayout): Promise<string[]> {
  const moved: string[] = [];
  for (const entry of treePathRels(tree)) {
    const targetRel = moduleDocRelpath(entry.path, layout);
    const target = joinPath(docsDir, ...targetRel.split("/"));
    if (await files.isFile(target)) continue;
    for (const rel of [moduleDocRelpath(entry.path, "hierarchical"), moduleDocRelpath(entry.path, "flat")]) {
      if (rel === targetRel) continue;
      const source = joinPath(docsDir, ...rel.split("/"));
      if (await files.isFile(source)) {
        await files.mkdir(dirnamePath(target), true);
        const content = await files.readText(source);
        await files.writeTextAtomic(target, content);
        await files.remove(source, { force: true });
        await removeEmptyParents(files, docsDir, source);
        moved.push(targetRel);
        break;
      }
    }
  }
  return moved;
}

export async function organizeDocs(files: FileStore, docsDir: string, layout: WikiLayout, tree?: ModuleTree): Promise<void> {
  const moduleTree = tree ?? await loadModuleTree(files, docsDir);
  if (Object.keys(moduleTree).length === 0) return;
  await relocateDocs(files, docsDir, moduleTree, normalizeLayout(layout));
  const relpaths = docRelpaths(moduleTree, layout);
  const pages = await listDocFiles(files, docsDir, moduleTree);
  for (const [stem, rel] of Object.entries(pages)) if (!(stem in relpaths)) relpaths[stem] = rel;
  for (const rel of [...new Set(Object.values(pages))].sort()) {
    const path = joinPath(docsDir, ...rel.split("/"));
    if (!(await files.isFile(path))) continue;
    const before = await files.readText(path);
    const after = rewritePageLinks(before, rel, relpaths);
    if (after !== before) await files.writeTextAtomic(path, after);
  }
}

export async function pageHashes(files: FileStore, docsDir: string): Promise<Map<string, string>> {
  const pages = await listDocFiles(files, docsDir);
  const result = new Map<string, string>();
  for (const [stem, rel] of Object.entries(pages)) {
    try { result.set(stem, await files.readText(joinPath(docsDir, ...rel.split("/")))); } catch { /* ignore */ }
  }
  return result;
}

export function changedPages(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): Set<string> {
  const result = new Set<string>();
  for (const key of new Set([...before.keys(), ...after.keys()])) if (before.get(key) !== after.get(key)) result.add(key);
  return result;
}

export async function extractPageTitles(files: FileStore, docsDir: string, tree?: ModuleTree): Promise<Record<string, string>> {
  const moduleTree = tree ?? await loadModuleTree(files, docsDir);
  const result: Record<string, string> = {};
  for (const name of [OVERVIEW_STEM, ...[...collectModuleTreeNames(moduleTree)].sort()]) {
    const rel = await resolveModuleDocPath(files, docsDir, name, moduleTree);
    if (!rel) continue;
    try {
      const title = pageTitleFromMarkdown(await files.readText(joinPath(docsDir, ...rel.split("/"))));
      if (title) result[name] = title;
    } catch { /* ignore */ }
  }
  return result;
}

export async function findMissingModuleDocs(files: FileStore, docsDir: string, tree: ModuleTree, overviewRequired = true): Promise<string[]> {
  const missing: string[] = [];
  for (const name of [...collectModuleTreeNames(tree)].sort()) {
    if ((await resolveModuleDocPath(files, docsDir, name, tree)) === null) missing.push(name);
  }
  if (overviewRequired && !(await files.isFile(joinPath(docsDir, OVERVIEW_FILENAME)))) missing.push(OVERVIEW_STEM);
  return missing;
}

export function normalizePageName(name: string): string {
  return name.endsWith(".md") ? name.slice(0, -3) : name;
}

export function normalizeLayoutValue(value: string | undefined): WikiLayout {
  return normalizeLayout(value);
}

export { LAYOUTS };
