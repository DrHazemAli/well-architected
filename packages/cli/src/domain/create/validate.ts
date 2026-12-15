import { parse as parseYaml } from "yaml";

import { InputError } from "../../core/errors.js";
import { parseGateConfig } from "../gate/index.js";
import { isSafeRelativePath } from "./templates.js";

type JsonObject = Record<string, unknown>;

function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseYamlObject(text: string, label: string): JsonObject {
  let parsed: unknown;
  try {
    parsed = parseYaml(text);
  } catch (error) {
    throw new InputError("invalid-template", `${label} is not valid YAML: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(parsed)) throw new InputError("invalid-template", `${label} must be a mapping`);
  return parsed;
}

export function validateRenderedGate(text: string): void {
  const parsed = parseYamlObject(text, ".well-architected/gate.yaml");
  parseGateConfig(parsed);
}

export function validateRenderedLeakManifest(text: string): void {
  const parsed = parseYamlObject(text, ".well-architected/internal-leaks.yaml");
  const allowed = new Set(["version", "paths", "keys", "values", "patterns", "allow", "min_value_length"]);
  const unknown = Object.keys(parsed).filter((key) => !allowed.has(key));
  if (unknown.length > 0) {
    throw new InputError("invalid-template", `internal-leaks.yaml has unknown keys: ${unknown.sort().join(", ")}`);
  }
  if (parsed.version !== 1) throw new InputError("invalid-template", "internal-leaks.yaml version must be 1");
  const lists: string[][] = [];
  for (const key of ["paths", "keys", "values"]) {
    const raw = parsed[key];
    if (raw === undefined) {
      lists.push([]);
      continue;
    }
    if (!Array.isArray(raw) || !raw.every((item) => typeof item === "string" && item.trim() !== "")) {
      throw new InputError("invalid-template", `internal-leaks.yaml ${key} must be a list of strings`);
    }
    lists.push(raw as string[]);
  }
  const values = lists[2] ?? [];
  const minimum = typeof parsed.min_value_length === "number" ? parsed.min_value_length : 4;
  if (values.some((value) => value.length < minimum)) {
    throw new InputError("invalid-template", `internal-leaks.yaml values must be at least ${minimum} characters`);
  }
  const patterns = parsed.patterns;
  if (patterns !== undefined && !Array.isArray(patterns)) {
    throw new InputError("invalid-template", "internal-leaks.yaml patterns must be a list");
  }
  const hasPatterns = Array.isArray(patterns) && patterns.length > 0;
  const hasRules = lists.some((list) => list.length > 0) || hasPatterns;
  if (!hasRules) throw new InputError("invalid-template", "internal-leaks.yaml must define at least one rule");
  const allow = parsed.allow;
  if (allow !== undefined) {
    if (!Array.isArray(allow) || !allow.every((entry) => isRecord(entry)
      && typeof entry.path === "string" && typeof entry.reason === "string" && entry.reason.trim() !== "")) {
      throw new InputError("invalid-template", "internal-leaks.yaml allow entries need path and reason");
    }
  }
}

export function validateRenderedYaml(text: string, label: string): void {
  parseYamlObject(text, label);
}

export function ensureSafeWritePath(path: string): void {
  if (!isSafeRelativePath(path)) {
    throw new InputError("unsafe-path", `Refusing to write outside the target directory: ${path}`);
  }
}
