import { InputError } from "../../kernel/errors.js";
import {
  isConfigObject,
  rejectLiteralSecrets,
  rejectUnknownKeys,
  throwConfigIssues,
  type ConfigIssue,
  type ConfigLayerSnapshot,
  type ConfigObject,
  type ConfigRepository,
  type ConfigScope,
  type ConfigSection,
  type ConfigValidationIssue,
  type ConfigValidationReport,
  type LoadedConfig,
} from "./index.js";

const VERSION_KEY = "version";
const MAX_CONFIG_DEPTH = 32;
const USER_CACHE_KEY = "\u0000user";

function inspectStructure(
  value: unknown,
  path: string,
  depth: number,
  active: WeakSet<object>,
  issues: ConfigIssue[],
): void {
  if (depth > MAX_CONFIG_DEPTH) {
    issues.push({ path, message: `nesting exceeds the maximum depth of ${MAX_CONFIG_DEPTH}` });
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => inspectStructure(item, `${path}[${index}]`, depth + 1, active, issues));
    return;
  }
  if (!isConfigObject(value)) return;
  if (active.has(value)) {
    issues.push({ path, message: "must not contain cyclic references" });
    return;
  }
  active.add(value);
  for (const [key, item] of Object.entries(value)) inspectStructure(item, `${path}.${key}`, depth + 1, active, issues);
  active.delete(value);
}

function cloneConfigValue<T>(value: T, depth = 0, active = new WeakSet<object>()): T {
  if (depth > MAX_CONFIG_DEPTH) throw new InputError("config-depth", `Configuration nesting exceeds ${MAX_CONFIG_DEPTH}`);
  if (Array.isArray(value)) {
    if (active.has(value)) throw new InputError("config-cycle", "Configuration must not contain cyclic references");
    active.add(value);
    try {
      return value.map((item) => cloneConfigValue(item, depth + 1, active)) as T;
    } finally {
      active.delete(value);
    }
  }
  if (isConfigObject(value)) {
    if (active.has(value)) throw new InputError("config-cycle", "Configuration must not contain cyclic references");
    active.add(value);
    try {
      const copy: ConfigObject = {};
      for (const [key, item] of Object.entries(value)) copy[key] = cloneConfigValue(item, depth + 1, active);
      return copy as T;
    } finally {
      active.delete(value);
    }
  }
  return value;
}

/** Recursively merge mappings; project scalars and arrays replace user values. */
export function mergeConfigObjects(base: ConfigObject, override: ConfigObject, depth = 0): ConfigObject {
  if (depth > MAX_CONFIG_DEPTH) throw new InputError("config-depth", `Configuration nesting exceeds ${MAX_CONFIG_DEPTH}`);
  const merged: ConfigObject = cloneConfigValue(base);
  for (const [key, value] of Object.entries(override)) {
    const existing = merged[key];
    merged[key] = isConfigObject(existing) && isConfigObject(value)
      ? mergeConfigObjects(existing, value, depth + 1)
      : cloneConfigValue(value);
  }
  return merged;
}

function emptyLayer(scope: ConfigScope): ConfigLayerSnapshot {
  return { scope, exists: false, raw: {}, sections: {} };
}

export class ConfigService {
  private readonly cache = new Map<string, { fingerprint: string; loaded: LoadedConfig }>();

  constructor(
    private readonly repository: ConfigRepository,
    private readonly sections: ReadonlyMap<string, ConfigSection<unknown>>,
  ) {}

  private allowedKeys(): string[] {
    return [VERSION_KEY, ...this.sections.keys()];
  }

  private parseRaw(
    raw: ConfigObject,
    at: string,
    requireVersion: boolean,
    issues: ConfigIssue[],
  ): Record<string, unknown> {
    inspectStructure(raw, at, 0, new WeakSet(), issues);
    rejectUnknownKeys(raw, this.allowedKeys(), at, issues);
    rejectLiteralSecrets(raw, at, issues);
    if (requireVersion ? raw.version !== 1 : raw.version !== undefined && raw.version !== 1) {
      issues.push({ path: `${at}.version`, message: "must be 1" });
    }
    const parsed: Record<string, unknown> = {};
    for (const [key, section] of this.sections) {
      if (raw[key] === undefined) continue;
      try {
        parsed[key] = section.parse(raw[key], `${at}.${key}`, issues);
      } catch (error) {
        issues.push({ path: `${at}.${key}`, message: error instanceof Error ? error.message : String(error) });
      }
    }
    return parsed;
  }

  private analyzeLayer(raw: ConfigObject | undefined, scope: ConfigScope): { layer: ConfigLayerSnapshot; issues: ConfigValidationIssue[] } {
    if (raw === undefined) return { layer: emptyLayer(scope), issues: [] };
    if (!isConfigObject(raw)) {
      return {
        layer: { scope, exists: true, raw: {}, sections: {} },
        issues: [{ scope, path: `${scope}.config`, message: "must be a mapping" }],
      };
    }
    const issues: ConfigIssue[] = [];
    const parsedSections = this.parseRaw(raw, "config", false, issues);
    const normalized: ConfigObject = issues.length > 0
      ? {}
      : { ...cloneConfigValue(raw), version: raw.version ?? 1 };
    return {
      layer: { scope, exists: true, raw: normalized, sections: parsedSections },
      issues: issues.map((issue) => ({ ...issue, scope, path: `${scope}.${issue.path}` })),
    };
  }

  private readLayerRaw(scope: ConfigScope, cwd: string | undefined): Promise<ConfigObject | undefined> {
    if (scope === "user") return this.repository.loadUser();
    if (cwd === undefined || cwd.trim() === "") {
      throw new InputError("config-cwd", "Project configuration requires a working directory");
    }
    return this.repository.loadProject(cwd);
  }

  private async withLock<T>(cwd: string | undefined, operation: () => Promise<T>): Promise<T> {
    if (this.repository.withWriteLock !== undefined) return this.repository.withWriteLock(cwd, operation);
    return operation();
  }

  private async analyze(cwd?: string): Promise<{ loaded?: LoadedConfig; issues: ConfigValidationIssue[] }> {
    const cacheKey = cwd ?? USER_CACHE_KEY;
    const fingerprint = this.repository.fingerprint === undefined ? undefined : await this.repository.fingerprint(cwd);
    if (fingerprint !== undefined) {
      const cached = this.cache.get(cacheKey);
      if (cached !== undefined && cached.fingerprint === fingerprint) return { loaded: cached.loaded, issues: [] };
    }
    const issues: ConfigValidationIssue[] = [];
    const layers: Record<ConfigScope, ConfigLayerSnapshot> = {
      user: emptyLayer("user"),
      project: emptyLayer("project"),
    };
    const scopes: ConfigScope[] = cwd === undefined ? ["user"] : ["user", "project"];
    for (const scope of scopes) {
      let raw: ConfigObject | undefined;
      try {
        raw = await this.readLayerRaw(scope, cwd);
      } catch (error) {
        issues.push({
          scope,
          path: `${scope}.config`,
          message: error instanceof Error ? error.message : String(error),
        });
        continue;
      }
      const analyzed = this.analyzeLayer(raw, scope);
      issues.push(...analyzed.issues);
      layers[scope] = analyzed.layer;
    }
    if (issues.length > 0) return { issues };
    const mergedRaw = mergeConfigObjects(layers.user.raw, layers.project.raw);
    const effectiveRaw: ConfigObject = { version: 1, ...mergedRaw };
    const analyzedEffective = this.analyzeLayer(effectiveRaw, "user");
    if (analyzedEffective.issues.length > 0) {
      for (const issue of analyzedEffective.issues) {
        issues.push({ ...issue, scope: "effective", path: issue.path.replace(/^user\./, "effective.") });
      }
      return { issues };
    }
    const loaded: LoadedConfig = {
      version: 1,
      effective: effectiveRaw,
      sections: analyzedEffective.layer.sections,
      layers: { user: layers.user, project: layers.project },
    };
    if (fingerprint !== undefined) this.cache.set(cacheKey, { fingerprint, loaded });
    return { loaded, issues: [] };
  }

  async loadLayer(scope: ConfigScope, cwd?: string): Promise<ConfigLayerSnapshot> {
    const raw = await this.readLayerRaw(scope, cwd);
    const analyzed = this.analyzeLayer(raw, scope);
    if (analyzed.issues.length > 0) throwConfigIssues(analyzed.issues, scope);
    return analyzed.layer;
  }

  async load(cwd?: string): Promise<LoadedConfig> {
    const analyzed = await this.analyze(cwd);
    if (analyzed.loaded !== undefined) return analyzed.loaded;
    const scopes = new Set(analyzed.issues.map((issue) => issue.scope));
    const source = scopes.size === 1 ? [...scopes][0]! : "configuration";
    throwConfigIssues(analyzed.issues, source);
  }

  private async persist(scope: ConfigScope, value: ConfigObject, cwd?: string): Promise<void> {
    if (!isConfigObject(value)) throwConfigIssues([{ path: "config", message: "must be a mapping" }], scope);
    const issues: ConfigIssue[] = [];
    this.parseRaw(value, "config", true, issues);
    if (issues.length > 0) throwConfigIssues(issues, scope);
    const normalized = { version: 1, ...cloneConfigValue(value) };
    if (scope === "user") await this.repository.saveUser(normalized);
    else {
      if (cwd === undefined || cwd.trim() === "") {
        throw new InputError("config-cwd", "Project configuration requires a working directory");
      }
      await this.repository.saveProject(cwd, normalized);
    }
    this.cache.clear();
  }

  async save(scope: ConfigScope, value: ConfigObject, cwd?: string): Promise<void> {
    await this.withLock(cwd, () => this.persist(scope, value, cwd));
  }

  async saveUser(value: ConfigObject): Promise<void> {
    await this.save("user", value);
  }

  parseValue(raw: string): unknown {
    if (this.repository.parseValueText === undefined) {
      throw new InputError("config-codec", "Configuration repository does not support value parsing");
    }
    try {
      return this.repository.parseValueText(raw);
    } catch (error) {
      throw new InputError(
        "config-value",
        `Could not parse configuration value: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  formatValue(value: unknown): string {
    if (this.repository.formatValueText === undefined) {
      throw new InputError("config-codec", "Configuration repository does not support document formatting");
    }
    return this.repository.formatValueText(value);
  }

  async update(
    scope: ConfigScope,
    cwd: string | undefined,
    mutate: (raw: ConfigObject) => ConfigObject | void,
  ): Promise<ConfigObject> {
    return this.withLock(cwd, async () => {
      const current = await this.loadLayer(scope, cwd);
      const working = cloneConfigValue(current.raw);
      if (working.version === undefined) working.version = 1;
      const next = mutate(working) ?? working;
      await this.persist(scope, next, cwd);
      return { version: 1, ...cloneConfigValue(next) };
    });
  }

  async validate(cwd?: string, scope: ConfigScope | "effective" = "effective"): Promise<ConfigValidationReport> {
    if (scope === "effective") {
      const analyzed = await this.analyze(cwd);
      return { valid: analyzed.issues.length === 0, issues: analyzed.issues };
    }
    const issues: ConfigValidationIssue[] = [];
    let raw: ConfigObject | undefined;
    try {
      raw = await this.readLayerRaw(scope, cwd);
    } catch (error) {
      issues.push({
        scope,
        path: `${scope}.config`,
        message: error instanceof Error ? error.message : String(error),
      });
      return { valid: false, issues };
    }
    issues.push(...this.analyzeLayer(raw, scope).issues);
    return { valid: issues.length === 0, issues };
  }
}
