import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import type { FileStore } from "../../kernel/files.js";

function inside(root: string, relative: string, label: string): string {
  if (isAbsolute(relative) || relative.includes("\0")) {
    throw new Error(`${label} path escaped its root: ${relative}`);
  }
  const candidate = resolve(root, relative);
  const base = resolve(root);
  if (candidate !== base && !candidate.startsWith(`${base}${sep}`)) {
    throw new Error(`${label} path escaped its root: ${relative}`);
  }
  return candidate;
}

export class AssetLocator {
  private cachedRoot: string | undefined;
  private cachedProjectRoot: string | undefined;
  private cachedHooksRoot: string | undefined;
  private cachedSkillRootAsync: string | undefined;

  /** Directory that contains `index.json` and the skill folders. */
  skillRoot(): string {
    if (this.cachedRoot !== undefined) return this.cachedRoot;
    const moduleDir = dirname(fileURLToPath(import.meta.url));
    const bundled = resolve(moduleDir, "..", "skills");
    if (existsSync(join(bundled, "index.json"))) {
      this.cachedRoot = bundled;
      return bundled;
    }
    let current = moduleDir;
    for (let depth = 0; depth < 8; depth += 1) {
      const candidate = join(current, "skills");
      if (existsSync(join(candidate, "index.json"))) {
        this.cachedRoot = candidate;
        return candidate;
      }
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
    throw new Error("Bundled skill index is missing. Reinstall the package.");
  }

  skillIndexPath(): string {
    return join(this.skillRoot(), "index.json");
  }

  /** Resolve an index path such as `skills/software-design/api-design/SKILL.md`. */
  skillFile(indexPath: string): string {
    const prefix = `skills${sep}`;
    if (!indexPath.startsWith(prefix) && !indexPath.startsWith("skills/")) {
      throw new Error(`Skill path escaped the skill root: ${indexPath}`);
    }
    const relative = indexPath.replace(/^skills[\\/]/, "");
    const candidate = resolve(this.skillRoot(), relative);
    const root = resolve(this.skillRoot());
    if (candidate !== root && !candidate.startsWith(`${root}${sep}`)) {
      throw new Error(`Skill path escaped the skill root: ${indexPath}`);
    }
    return candidate;
  }

  /** Async, non-blocking asset lookup for project templates. */
  async projectFile(relative: string, files: FileStore): Promise<string> {
    const root = await this.projectRoot(files);
    return inside(root, relative, "Template");
  }

  async projectRoot(files: FileStore): Promise<string> {
    if (this.cachedProjectRoot !== undefined) return this.cachedProjectRoot;
    const moduleDir = dirname(fileURLToPath(import.meta.url));
    const roots = [resolve(moduleDir, "..", "project")];
    let current = moduleDir;
    for (let depth = 0; depth < 8; depth += 1) {
      roots.push(join(current, "project"));
      roots.push(join(current, "templates", "project"));
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
    for (const candidate of roots) {
      if (await files.isFile(join(candidate, "manifest.json"))) {
        this.cachedProjectRoot = candidate;
        return candidate;
      }
    }
    throw new Error("Bundled project templates are missing. Reinstall the package.");
  }

  async hookFile(relative: string, files: FileStore): Promise<string> {
    const root = await this.hooksRoot(files);
    return inside(root, relative, "Hook asset");
  }

  async hooksRoot(files: FileStore): Promise<string> {
    if (this.cachedHooksRoot !== undefined) return this.cachedHooksRoot;
    const moduleDir = dirname(fileURLToPath(import.meta.url));
    const roots = [resolve(moduleDir, "..", "hooks")];
    let current = moduleDir;
    for (let depth = 0; depth < 8; depth += 1) {
      roots.push(join(current, "hooks"));
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
    for (const candidate of roots) {
      if (await files.isFile(join(candidate, "guardrails.json"))) {
        this.cachedHooksRoot = candidate;
        return candidate;
      }
    }
    throw new Error("Bundled hook assets are missing. Reinstall the package.");
  }

  async skillFileAsync(indexPath: string, files: FileStore): Promise<string> {
    const root = await this.skillRootAsync(files);
    const relative = indexPath.replace(/^skills[\\/]/, "");
    return inside(root, relative, "Skill");
  }

  async skillRootAsync(files: FileStore): Promise<string> {
    if (this.cachedSkillRootAsync !== undefined) return this.cachedSkillRootAsync;
    const moduleDir = dirname(fileURLToPath(import.meta.url));
    const roots = [resolve(moduleDir, "..", "skills")];
    let current = moduleDir;
    for (let depth = 0; depth < 8; depth += 1) {
      roots.push(join(current, "skills"));
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
    for (const candidate of roots) {
      if (await files.isFile(join(candidate, "index.json"))) {
        this.cachedSkillRootAsync = candidate;
        return candidate;
      }
    }
    throw new Error("Bundled skill index is missing. Reinstall the package.");
  }
}
