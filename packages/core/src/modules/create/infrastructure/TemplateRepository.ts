import { InputError } from "../../../kernel/errors.js";
import type { FileStore } from "../../../kernel/files.js";
import { isSafeRelativePath } from "../domain/templates.js";
import type { TemplateSource } from "../domain/types.js";
import type { AssetLocator } from "../../../infrastructure/assets/AssetLocator.js";

const IGNORED = new Set([".DS_Store", "__pycache__"]);

function ignored(name: string): boolean {
  return IGNORED.has(name) || name.endsWith(".pyc");
}

/** Async template asset adapter backed by the bundled or checkout assets. */
export class TemplateRepository implements TemplateSource {
  constructor(
    private readonly assets: AssetLocator,
    private readonly files: FileStore,
  ) {}

  async readManifest(): Promise<unknown> {
    const text = await this.read("manifest.json");
    try {
      return JSON.parse(text) as unknown;
    } catch (error) {
      throw new InputError(
        "invalid-template",
        `templates/project/manifest.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async read(relative: string): Promise<string> {
    if (!isSafeRelativePath(relative)) {
      throw new InputError("invalid-template", `Unsafe template path: ${relative}`);
    }
    try {
      return await this.files.readText(await this.assets.projectFile(relative, this.files));
    } catch (error) {
      if (error instanceof InputError) throw error;
      throw new InputError(
        "invalid-template",
        `Cannot read template ${relative}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async listFiles(relativeDir: string): Promise<string[]> {
    if (!isSafeRelativePath(relativeDir)) {
      throw new InputError("invalid-template", `Unsafe template directory: ${relativeDir}`);
    }
    const root = await this.assets.projectFile(relativeDir, this.files);
    const result: string[] = [];
    await this.walk(root, "", result, 0);
    return result.sort();
  }

  private async walk(absolute: string, prefix: string, result: string[], depth: number): Promise<void> {
    if (depth > 8) throw new InputError("invalid-template", "Template directory is nested too deeply");
    const entries = await this.files.readdir(absolute);
    for (const entry of entries) {
      if (ignored(entry.name)) continue;
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        await this.walk(`${absolute}/${entry.name}`, relative, result, depth + 1);
      } else if (entry.isFile()) {
        result.push(relative);
      }
    }
  }

  async readHookScript(name: string): Promise<string> {
    if (!isSafeRelativePath(name)) throw new InputError("invalid-template", `Unsafe hook script: ${name}`);
    return this.readHookPath(`scripts/${name}`);
  }

  async readScannerScript(): Promise<string> {
    try {
      const path = await this.assets.skillFileAsync(
        "skills/software-engineering/internal-leak-scan/scripts/internal_leak_scan.py",
        this.files,
      );
      return await this.files.readText(path);
    } catch (error) {
      throw new InputError(
        "invalid-template",
        `Cannot read the internal leak scanner: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async readHookConfig(name: "guardrails" | "internal-leaks" | "plan-guard"): Promise<string> {
    return this.readHookPath(`${name}.json`);
  }

  private async readHookPath(relative: string): Promise<string> {
    try {
      return await this.files.readText(await this.assets.hookFile(relative, this.files));
    } catch (error) {
      throw new InputError(
        "invalid-template",
        `Cannot read hook asset ${relative}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
