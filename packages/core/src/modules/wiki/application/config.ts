import { InputError } from "../../../kernel/errors.js";
import {
  configBoolean,
  configNumber,
  configString,
  isConfigObject,
  rejectUnknownKeys,
  type ConfigIssue,
  type ConfigSection,
} from "../../../platform/config/index.js";
import { UPDATE_RUNGS, type WikiDocType, type WikiLayout } from "../domain/types.js";

export const WIKI_DEFAULTS = Object.freeze({
  outputDir: ".well-architected/wiki",
  artifactTokenBudget: 200_000,
  maxTokens: 32768,
  minTokenPerModule: 1000,
  maxTokenPerModule: 36369,
  maxTokenPerLeafModule: 8000,
  maxDepth: 2,
  requestLimit: 100,
  agentRetries: 3,
});
export const DEFAULT_WIKI_OUTPUT_DIR = WIKI_DEFAULTS.outputDir;

export interface WikiSettings {
  enabled?: boolean;
  output_dir?: string;
  language?: string;
  layout?: WikiLayout;
  use_gitignore?: boolean;
  artifacts?: boolean;
  with_prose?: boolean;
  artifact_token_budget?: number;
  max_tokens?: number;
  min_token_per_module?: number;
  max_token_per_module?: number;
  max_token_per_leaf_module?: number;
  max_depth?: number;
  request_limit?: number;
  agent_retries?: number;
  include?: string[];
  exclude?: string[];
  focus?: string[];
  doc_type?: WikiDocType;
  instructions?: string;
  update_rung?: string;
  cluster_model?: string;
}

const WIKI_KEYS = [
  "enabled", "output_dir", "language", "layout", "use_gitignore", "artifacts", "with_prose",
  "artifact_token_budget", "max_tokens", "min_token_per_module", "max_token_per_module",
  "max_token_per_leaf_module", "max_depth", "request_limit", "agent_retries", "include",
  "exclude", "focus", "doc_type", "instructions", "update_rung", "cluster_model",
] as const;

const DOC_TYPES = new Set(["api", "architecture", "user-guide", "developer"]);
const RUNGS = new Set<string>(UPDATE_RUNGS);

function stringList(value: unknown, path: string, issues: ConfigIssue[]): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && item.trim() !== "")) {
    issues.push({ path, message: "must be a list of non-empty strings" });
    return undefined;
  }
  return value.map((item) => (item as string).trim());
}

export function parseWikiSettings(value: unknown, path: string, issues: ConfigIssue[]): WikiSettings {
  if (!isConfigObject(value)) {
    issues.push({ path, message: "must be a mapping" });
    return {};
  }
  rejectUnknownKeys(value, WIKI_KEYS, path, issues);
  const result: WikiSettings = {};
  const enabled = configBoolean(value.enabled, `${path}.enabled`, issues);
  if (enabled !== undefined) result.enabled = enabled;
  const outputDir = configString(value.output_dir, `${path}.output_dir`, issues);
  if (outputDir !== undefined) result.output_dir = outputDir;
  const language = configString(value.language, `${path}.language`, issues, false);
  if (language !== undefined) result.language = language;
  const clusterModel = configString(value.cluster_model, `${path}.cluster_model`, issues);
  if (clusterModel !== undefined) result.cluster_model = clusterModel;
  if (value.layout !== undefined) {
    if (value.layout !== "flat" && value.layout !== "hierarchical") issues.push({ path: `${path}.layout`, message: "must be flat or hierarchical" });
    else result.layout = value.layout;
  }
  for (const key of ["use_gitignore", "artifacts", "with_prose"] as const) {
    const parsed = configBoolean(value[key], `${path}.${key}`, issues);
    if (parsed !== undefined) result[key] = parsed;
  }
  const tokenBudget = configNumber(value.artifact_token_budget, `${path}.artifact_token_budget`, issues, { integer: true, min: 1000 });
  if (tokenBudget !== undefined) result.artifact_token_budget = tokenBudget;
  const numeric: Array<[keyof WikiSettings, string, { integer?: boolean; min?: number }]> = [
    ["max_tokens", "max_tokens", { integer: true, min: 1 }],
    ["min_token_per_module", "min_token_per_module", { integer: true, min: 1 }],
    ["max_token_per_module", "max_token_per_module", { integer: true, min: 1 }],
    ["max_token_per_leaf_module", "max_token_per_leaf_module", { integer: true, min: 1 }],
    ["max_depth", "max_depth", { integer: true, min: 0 }],
    ["request_limit", "request_limit", { integer: true, min: 1 }],
    ["agent_retries", "agent_retries", { integer: true, min: 0 }],
  ];
  for (const [field, key, options] of numeric) {
    const parsed = configNumber(value[key], `${path}.${key}`, issues, options);
    if (parsed !== undefined) (result as Record<string, unknown>)[field] = parsed;
  }
  for (const key of ["include", "exclude", "focus"] as const) {
    const parsed = stringList(value[key], `${path}.${key}`, issues);
    if (parsed !== undefined) result[key] = parsed;
  }
  if (value.doc_type !== undefined) {
    if (typeof value.doc_type !== "string" || !DOC_TYPES.has(value.doc_type)) {
      issues.push({ path: `${path}.doc_type`, message: "must be api, architecture, user-guide or developer" });
    } else result.doc_type = value.doc_type as WikiDocType;
  }
  const instructions = configString(value.instructions, `${path}.instructions`, issues, false);
  if (instructions !== undefined) result.instructions = instructions;
  if (value.update_rung !== undefined) {
    if (typeof value.update_rung !== "string" || !RUNGS.has(value.update_rung)) {
      issues.push({ path: `${path}.update_rung`, message: "must be 0, 1, 2, 3 or 3b" });
    } else result.update_rung = value.update_rung;
  }
  return result;
}

export function wikiConfigSections(): Map<string, ConfigSection<unknown>> {
  return new Map([
    ["wiki", { key: "wiki", parse: parseWikiSettings as ConfigSection<unknown>["parse"] }],
  ]);
}

export function requireWikiSettings(value: unknown): WikiSettings {
  const issues: ConfigIssue[] = [];
  const parsed = parseWikiSettings(value, "wiki", issues);
  if (issues.length > 0) throw new InputError("invalid-wiki-config", issues.map((issue) => `${issue.path}: ${issue.message}`).join("; "));
  return parsed;
}
