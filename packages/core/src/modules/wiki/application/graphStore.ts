import type { FileStore } from "../../../kernel/files.js";
import { joinPath } from "../../../kernel/paths.js";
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
  const raw = JSON.parse(await files.readText(path)) as unknown;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`Invalid dependency graph: ${path}`);
  const result: Record<string, WikiNode> = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== "object" || value === null) throw new Error(`Invalid graph node ${id}`);
    const node = value as Partial<WikiNode>;
    result[id] = {
      ...(node as WikiNode),
      id: typeof node.id === "string" ? node.id : id,
      depends_on: Array.isArray(node.depends_on) ? node.depends_on : [],
      source_code: typeof node.source_code === "string" ? node.source_code : "",
      file_path: typeof node.file_path === "string" ? node.file_path : "",
      relative_path: typeof node.relative_path === "string" ? node.relative_path : "",
      name: typeof node.name === "string" ? node.name : id,
      component_type: typeof node.component_type === "string"
        ? node.component_type
        : typeof node.node_type === "string" ? node.node_type : "function",
      start_line: typeof node.start_line === "number" ? node.start_line : 0,
      end_line: typeof node.end_line === "number" ? node.end_line : 0,
    };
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
