import { dirname, join, resolve } from "node:path";
import { parse, stringify } from "yaml";

import type { Clock, Scheduler } from "../../kernel/clock.js";
import { SystemClock, SystemScheduler } from "../clock.js";
import { InputError } from "../../kernel/errors.js";
import { sha256Hex } from "../../kernel/hash.js";
import type { Environment } from "../../platform/environment.js";
import { waConfigDir, waStateDir } from "../../platform/environment.js";
import type { FileStore } from "../../kernel/files.js";
import { DirectoryLock } from "../../platform/lock.js";
import { isConfigObject, type ConfigObject, type ConfigRepository } from "../../platform/config/index.js";

export const USER_CONFIG_FILENAME = "config.yaml";
export const PROJECT_CONFIG_DIR = ".well-architected";
export const PROJECT_CONFIG_FILENAME = "config.yaml";


export class YamlConfigRepository implements ConfigRepository {
  private readonly lock: DirectoryLock;

  constructor(
    private readonly files: FileStore,
    private readonly env: Environment,
    clock: Clock = new SystemClock(),
    scheduler: Scheduler = new SystemScheduler(),
  ) {
    this.lock = new DirectoryLock(files, clock, scheduler, { label: "Configuration", errorCode: "config-lock" });
  }

  path(): string {
    return join(waConfigDir(this.env), USER_CONFIG_FILENAME);
  }

  projectPath(cwd: string): string {
    return join(cwd, PROJECT_CONFIG_DIR, PROJECT_CONFIG_FILENAME);
  }

  private async resolveProjectRoot(cwd: string): Promise<string> {
    const start = resolve(cwd);
    let current = start;
    for (;;) {
      if (await this.files.exists(join(current, PROJECT_CONFIG_DIR, PROJECT_CONFIG_FILENAME))) return current;
      if (await this.files.exists(join(current, PROJECT_CONFIG_DIR))) return current;
      if (await this.files.exists(join(current, ".git"))) return current;
      const parent = dirname(current);
      if (parent === current) return start;
      current = parent;
    }
  }

  private async fileFingerprint(file: string): Promise<string> {
    try {
      const stat = await this.files.stat(file);
      return `${stat.size}:${stat.mtimeMs}`;
    } catch {
      return "missing";
    }
  }

  async fingerprint(cwd: string | undefined): Promise<string> {
    const user = await this.fileFingerprint(this.path());
    if (cwd === undefined) return `${user}|no-project`;
    const root = await this.resolveProjectRoot(cwd);
    const project = await this.fileFingerprint(this.projectPath(root));
    return `${user}|${root}|${project}`;
  }

  async withWriteLock<T>(cwd: string | undefined, operation: () => Promise<T>): Promise<T> {
    const key = cwd === undefined ? "user" : await this.resolveProjectRoot(cwd);
    const hash = sha256Hex(key).slice(0, 24);
    const lockPath = join(waStateDir(this.env), "config", "locks", `${hash}.lock`);
    const release = await this.lock.acquire(lockPath);
    try {
      return await operation();
    } finally {
      await release();
    }
  }

  private async loadFile(file: string): Promise<ConfigObject | undefined> {
    if (!(await this.files.exists(file))) return undefined;
    let text: string;
    try {
      text = await this.files.readText(file);
    } catch {
      throw new InputError("config-read", `Could not read configuration file ${file}`);
    }
    let value: unknown;
    try {
      value = parse(text);
    } catch (error) {
      throw new InputError("invalid-config", `Configuration is not valid YAML: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!isConfigObject(value)) {
      throw new InputError("invalid-config", "Configuration must be a mapping");
    }
    return value;
  }

  private async writeFile(file: string, value: ConfigObject): Promise<void> {
    try {
      await this.files.writeTextAtomic(file, stringify(value, { lineWidth: 100 }));
    } catch (error) {
      throw new InputError("config-write", `Could not write configuration: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  parseValueText(text: string): unknown {
    return parse(text);
  }

  formatValueText(value: unknown): string {
    return stringify(value, { lineWidth: 100 }).trimEnd();
  }

  async loadUser(): Promise<ConfigObject | undefined> {
    return this.loadFile(this.path());
  }

  async saveUser(value: ConfigObject): Promise<void> {
    await this.writeFile(this.path(), value);
  }

  async loadProject(cwd: string): Promise<ConfigObject | undefined> {
    const root = await this.resolveProjectRoot(cwd);
    return this.loadFile(this.projectPath(root));
  }

  async saveProject(cwd: string, value: ConfigObject): Promise<void> {
    const root = await this.resolveProjectRoot(cwd);
    await this.writeFile(this.projectPath(root), value);
  }
}
