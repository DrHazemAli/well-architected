import type { FileStore } from "../../../kernel/files.js";
import { joinPath } from "../../../kernel/paths.js";
import { isRecord } from "../../../kernel/values.js";
import { normalizeWikiNode } from "../domain/schema.js";
import type { WikiNode } from "../domain/types.js";

export const PREV_SUFFIX = ".prev.json";

export function sanitizeRepoName(repoPath: string): string {
  const base = repoPath.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "repo";
  return base.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "repo";
}

export function graphFilePaths(repoPath: string, dependencyGraphDir: string): { current: string; previous: string } {
  const stem = sanitizeRepoName(repoPath);
  return {
    current: joinPath(dependencyGraphDir, `${stem}_dependency_graph.json`),
    previous: joinPath(dependencyGraphDir, `${stem}_dependency_graph.prev.json`),
  };
}

export function serializeGraph(graph: Readonly<Record<string, WikiNode>>): Record<string, WikiNode> {
  const result: Record<string, WikiNode> = {};
  for (const id of Object.keys(graph).sort()) {
    const node = graph[id]!;
    result[id] = { ...node, depends_on: [...node.depends_on].sort() };
  }
  return result;
}

export async function saveGraph(files: FileStore, graph: Readonly<Record<string, WikiNode>>, path: string): Promise<void> {
  await files.writeTextAtomic(path, `${JSON.stringify(serializeGraph(graph), null, 2)}\n`);
}

export async function loadGraph(files: FileStore, path: string): Promise<Record<string, WikiNode>> {
  const raw: unknown = JSON.parse(await files.readText(path));
  if (!isRecord(raw)) throw new Error(`Invalid dependency graph: ${path}`);
  const result: Record<string, WikiNode> = {};
  for (const [id, value] of Object.entries(raw)) {
    const node = normalizeWikiNode(value, id);
    if (!node) continue;
    result[id] = node;
  }
  return result;
}

export async function listGraphFiles(files: FileStore, dir: string): Promise<string[]> {
  if (!(await files.exists(dir))) return [];
  const entries = await files.readdir(dir);
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith("_dependency_graph.json") && !entry.name.endsWith(PREV_SUFFIX))
    .map((entry) => joinPath(dir, entry.name))
    .sort();
}

/** Pick the previous build's graph even when the checkout was renamed. */
export async function findAnyGraphFile(files: FileStore, dir: string): Promise<string | null> {
  const candidates = await listGraphFiles(files, dir);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0]!;
  let newest = candidates[0]!;
  let newestMtime = -Infinity;
  for (const candidate of candidates) {
    const mtime = await files.stat(candidate).then((stat) => stat.mtimeMs).catch(() => -Infinity);
    if (mtime > newestMtime) { newest = candidate; newestMtime = mtime; }
  }
  return newest;
}

export async function snapshotOldGraph(files: FileStore, dir: string, repoPath: string): Promise<string | null> {
  const paths = graphFilePaths(repoPath, dir);
  let source: string | null = (await files.isFile(paths.current)) ? paths.current : null;
  if (source === null) source = await findAnyGraphFile(files, dir);
  if (source === null) {
    source = (await files.isFile(paths.previous)) ? paths.previous : null;
  }
  if (source === null) return null;
  await files.writeTextAtomic(paths.previous, await files.readText(source));
  return paths.previous;
}

export async function pruneSupersededGraphs(files: FileStore, dir: string, keep: string): Promise<string[]> {
  const removed: string[] = [];
  for (const path of await listGraphFiles(files, dir)) {
    if (path === keep) continue;
    await files.remove(path, { force: true });
    removed.push(path);
  }
  return removed;
}
