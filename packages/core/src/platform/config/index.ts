import { InputError, UsageError } from "../../kernel/errors.js";
import { detectCredentialKinds, redactText } from "../../kernel/text.js";

export interface ConfigIssue {
  path: string;
  message: string;
}

export type ConfigObject = Record<string, unknown>;

export type ConfigScope = "user" | "project";

export interface ConfigSection<T> {
  key: string;
  parse(value: unknown, path: string, issues: ConfigIssue[]): T;
}

export interface ConfigRepository {
  loadUser(): Promise<ConfigObject | undefined>;
  saveUser(value: ConfigObject): Promise<void>;
  loadProject(cwd: string): Promise<ConfigObject | undefined>;
  saveProject(cwd: string, value: ConfigObject): Promise<void>;
  /** Optional content fingerprint used to cache parsed snapshots safely. */
  fingerprint?(cwd: string | undefined): Promise<string>;
  /** Optional cross-process write lock around config read-modify-write. */
  withWriteLock?<T>(cwd: string | undefined, operation: () => Promise<T>): Promise<T>;
  /** Optional document codec used by config-editing surfaces shareable across hosts. */
  parseValueText?(text: string): unknown;
  formatValueText?(value: unknown): string;
}

export interface ConfigValidationIssue extends ConfigIssue {
  scope: ConfigScope | "effective";
}

export interface ConfigValidationReport {
  valid: boolean;
  issues: ConfigValidationIssue[];
}

export interface ConfigLayerSnapshot {
  scope: ConfigScope;
  exists: boolean;
  raw: ConfigObject;
  sections: Record<string, unknown>;
}

export interface LoadedConfig {
  version: 1;
  effective: ConfigObject;
  sections: Record<string, unknown>;
  layers: {
    user: ConfigLayerSnapshot;
    project: ConfigLayerSnapshot;
  };
}

export function isConfigObject(value: unknown): value is ConfigObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function rejectUnknownKeys(value: ConfigObject, allowed: readonly string[], at: string, issues: ConfigIssue[]): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    issues.push({ path: at, message: `unknown config key${unknown.length === 1 ? "" : "s"} ${unknown.sort().join(", ")}` });
  }
}

export function configString(value: unknown, path: string, issues: ConfigIssue[], nonEmpty = true): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || (nonEmpty && value.trim() === "")) {
    issues.push({ path, message: nonEmpty ? "must be a non-empty string" : "must be a string" });
    return undefined;
  }
  return value.trim();
}

export function configNumber(value: unknown, path: string, issues: ConfigIssue[], options: { integer?: boolean; min?: number; max?: number } = {}): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    issues.push({ path, message: "must be a finite number" });
    return undefined;
  }
  if (options.integer === true && !Number.isInteger(value)) {
    issues.push({ path, message: "must be an integer" });
    return undefined;
  }
  if (options.min !== undefined && value < options.min) {
    issues.push({ path, message: `must be >= ${options.min}` });
    return undefined;
  }
  if (options.max !== undefined && value > options.max) {
    issues.push({ path, message: `must be <= ${options.max}` });
    return undefined;
  }
  return value;
}

export function configBoolean(value: unknown, path: string, issues: ConfigIssue[]): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") {
    issues.push({ path, message: "must be true or false" });
    return undefined;
  }
  return value;
}

export function rejectLiteralSecrets(value: unknown, path: string, issues: ConfigIssue[]): void {
  if (typeof value === "string") {
    const kinds = detectCredentialKinds(value);
    if (kinds.length > 0) {
      issues.push({ path, message: `looks like a literal credential (${kinds.join(", ")}); use an environment variable name instead` });
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => rejectLiteralSecrets(item, `${path}[${index}]`, issues));
    return;
  }
  if (isConfigObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (/^(api[_-]?key|secret|token|password|credential(?!Env)|credentialEnvValue)$/i.test(key)) {
        issues.push({ path: `${path}.${key}`, message: "secret values are not allowed in config; use an environment variable name" });
      }
      rejectLiteralSecrets(item, `${path}.${key}`, issues);
    }
  }
}

export function formatConfigIssues(issues: readonly ConfigIssue[]): string {
  return redactText(issues.map((issue) => `${issue.path}: ${issue.message}`).join("; "));
}

export function throwConfigIssues(issues: readonly ConfigIssue[], source: string): never {
  throw new InputError("invalid-config", `Invalid ${source} configuration: ${formatConfigIssues(issues)}`);
}

/** Set one validated dotted config path without allowing prototype traversal. */
export function setConfigPath(target: ConfigObject, key: string, value: unknown): void {
  const parts = key.split(".").map((part) => part.trim());
  if (parts.length === 0 || parts.some((part) => part === "")) {
    throw new UsageError("Configuration keys must be non-empty dotted paths");
  }
  if (parts.some((part) => part === "__proto__" || part === "constructor" || part === "prototype")) {
    throw new UsageError("Configuration keys cannot use prototype property names");
  }
  let cursor = target;
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index]!;
    const next = cursor[part];
    if (next === undefined) {
      cursor[part] = {};
    } else if (!isConfigObject(next)) {
      throw new InputError("config-path", `Cannot set ${key}: ${parts.slice(0, index + 1).join(".")} is not a mapping`);
    }
    cursor = cursor[part] as ConfigObject;
  }
  cursor[parts[parts.length - 1]!] = value;
}
