import { existsSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export class AssetLocator {
  private cachedRoot: string | undefined;

  /** Directory that contains `index.json` and the skill folders. */
  skillRoot(): string {
    if (this.cachedRoot !== undefined) return this.cachedRoot;

    const moduleDir = dirname(fileURLToPath(import.meta.url));
    const bundled = resolve(moduleDir, "..", "skills");
    if (existsSync(join(bundled, "index.json"))) {
      this.cachedRoot = bundled;
      return bundled;
    }

    // A source checkout can run compiled output before assets are copied.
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
}
