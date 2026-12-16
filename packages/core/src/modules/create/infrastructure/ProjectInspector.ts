import { InputError } from "../../../kernel/errors.js";
import type { FileStore } from "../../../kernel/files.js";
import type { ProjectInventory } from "../domain/types.js";

const SKIP_DIRS = new Set([
  "node_modules", ".git", "dist", "build", ".venv", "venv", "__pycache__",
  ".next", ".nuxt", ".turbo", "coverage", "bin", "obj", "target", "out",
]);
const MAX_FILES = 5000;
const MAX_DEPTH = 8;
const MAX_MANIFEST_BYTES = 512 * 1024;

function isManifestPath(path: string): boolean {
  const name = path.split("/").pop() ?? path;
  return name === "package.json" || name === "tsconfig.json" || name === "pyproject.toml"
    || /^requirements.*\.txt$/.test(name) || path.endsWith(".csproj")
    || path.endsWith(".sln") || name === "go.mod";
}

/** Async bounded project inventory used by framework detection and collision checks. */
export class ProjectInspector {
  async inspect(root: string, files: FileStore): Promise<ProjectInventory> {
    let stats;
    try {
      stats = await files.stat(root);
    } catch {
      return { files: [], manifests: {} };
    }
    if (!stats.isDirectory) return { files: [], manifests: {} };
    const paths: string[] = [];
    await this.walk(root, "", paths, 0, files);
    paths.sort();
    const manifests: Record<string, string> = {};
    for (const path of paths) {
      if (!isManifestPath(path)) continue;
      manifests[path] = await this.readManifest(root, path, files);
    }
    return { files: paths, manifests };
  }

  private async readManifest(root: string, relative: string, files: FileStore): Promise<string> {
    const absolute = `${root}/${relative}`;
    try {
      const stats = await files.stat(absolute);
      if (!stats.isFile || stats.size > MAX_MANIFEST_BYTES) return "";
      return await files.readText(absolute);
    } catch {
      return "";
    }
  }

  private async walk(
    root: string,
    prefix: string,
    result: string[],
    depth: number,
    files: FileStore,
  ): Promise<void> {
    if (depth > MAX_DEPTH || result.length >= MAX_FILES) return;
    let entries;
    try {
      entries = await files.readdir(root === "" ? "." : root);
    } catch (error) {
      if (depth === 0) {
        throw new InputError(
          "inspection-failed",
          `Cannot inspect ${root}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return;
    }
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      if (result.length >= MAX_FILES) return;
      if (entry.name === ".DS_Store") continue;
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        const child = root.endsWith("/") ? `${root}${entry.name}` : `${root}/${entry.name}`;
        await this.walk(child, relative, result, depth + 1, files);
      } else if (entry.isFile()) {
        result.push(relative);
      }
    }
  }
}
