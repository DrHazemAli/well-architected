import { isRecord } from "../../../kernel/values.js";
import type { CallRelationship, ModuleNode, ModuleTree, UpdateSummary, WikiNode } from "./types.js";

/** Runtime validation for persisted and externally supplied Wiki domain records. */

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string");
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function nullableString(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" ? value : undefined;
}

function nullableStringArray(value: unknown): string[] | null | undefined {
  if (value === null) return null;
  return stringArray(value);
}

export function normalizeWikiNode(value: unknown, fallbackId = ""): WikiNode | null {
  if (!isRecord(value)) return null;
  const id = stringValue(value.id) ?? fallbackId;
  if (id === "") return null;
  const name = stringValue(value.name) ?? id.split("::").pop() ?? id;
  const componentType = stringValue(value.component_type) ?? stringValue(value.node_type) ?? "function";
  const relativePath = stringValue(value.relative_path) ?? stringValue(value.file_path) ?? id.split("::")[0] ?? "";
  const dependsOn = stringArray(value.depends_on) ?? [];
  const node: WikiNode = {
    id,
    name,
    component_type: componentType,
    file_path: stringValue(value.file_path) ?? relativePath,
    relative_path: relativePath,
    depends_on: dependsOn,
    source_code: stringValue(value.source_code) ?? "",
    start_line: numberValue(value.start_line) ?? 0,
    end_line: numberValue(value.end_line) ?? 0,
  };
  const hasDocstring = typeof value.has_docstring === "boolean" ? value.has_docstring : undefined;
  if (hasDocstring !== undefined) node.has_docstring = hasDocstring;
  const docstring = stringValue(value.docstring);
  if (docstring !== undefined) node.docstring = docstring;
  const parameters = nullableStringArray(value.parameters);
  if (parameters !== undefined) node.parameters = parameters;
  const nodeType = nullableString(value.node_type);
  if (nodeType !== undefined) node.node_type = nodeType;
  const baseClasses = nullableStringArray(value.base_classes);
  if (baseClasses !== undefined) node.base_classes = baseClasses;
  const className = nullableString(value.class_name);
  if (className !== undefined) node.class_name = className;
  const displayName = nullableString(value.display_name);
  if (displayName !== undefined) node.display_name = displayName;
  const componentId = nullableString(value.component_id);
  if (componentId !== undefined) node.component_id = componentId;
  const language = nullableString(value.language);
  if (language !== undefined) node.language = language;
  const qualifiedName = nullableString(value.qualified_name);
  if (qualifiedName !== undefined) node.qualified_name = qualifiedName;
  const artifactClass = nullableString(value.artifact_class);
  if (artifactClass !== undefined) node.artifact_class = artifactClass;
  return node;
}

export function normalizeWikiNodeMap(value: unknown): Record<string, WikiNode> {
  if (!isRecord(value)) return {};
  const result: Record<string, WikiNode> = {};
  for (const [id, raw] of Object.entries(value)) {
    const node = normalizeWikiNode(raw, id);
    if (node) result[id] = node;
  }
  return result;
}

export function normalizeModuleNode(value: unknown): ModuleNode | null {
  if (!isRecord(value)) return null;
  const componentsRaw = value.components;
  if (componentsRaw !== undefined && !Array.isArray(componentsRaw)) return null;
  const components = Array.isArray(componentsRaw)
    ? componentsRaw.filter((item): item is string => typeof item === "string")
    : [];
  if (Array.isArray(componentsRaw) && componentsRaw.some((item) => typeof item !== "string")) return null;
  const childrenRaw = value.children;
  if (childrenRaw !== undefined && !isRecord(childrenRaw)) return null;
  const children: ModuleTree = {};
  if (isRecord(childrenRaw)) {
    for (const [name, child] of Object.entries(childrenRaw)) {
      const normalized = normalizeModuleNode(child);
      if (!normalized) return null;
      children[name] = normalized;
    }
  }
  const node: ModuleNode = { components, children };
  const path = stringValue(value.path);
  if (path !== undefined) node.path = path;
  return node;
}

export function normalizeModuleTree(value: unknown): ModuleTree | null {
  if (!isRecord(value)) return null;
  const tree: ModuleTree = {};
  for (const [name, raw] of Object.entries(value)) {
    const node = normalizeModuleNode(raw);
    if (!node) return null;
    tree[name] = node;
  }
  return tree;
}

export function normalizeStringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const result: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (typeof raw === "string") result[key] = raw;
  }
  return result;
}

export function normalizeCallRelationships(value: unknown): CallRelationship[] {
  if (!Array.isArray(value)) return [];
  const result: CallRelationship[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) continue;
    const caller = stringValue(raw.caller);
    const callee = stringValue(raw.callee);
    if (caller === undefined || callee === undefined) continue;
    const line = numberValue(raw.call_line);
    result.push({
      caller,
      callee,
      ...(line === undefined ? {} : { call_line: line }),
      is_resolved: raw.is_resolved === true,
    });
  }
  return result;
}


export function normalizeUpdateSummary(value: unknown): UpdateSummary | null {
  if (!isRecord(value)) return null;
  const outcome = value.outcome;
  if (outcome !== "incremental" && outcome !== "no_change" && outcome !== "full_fallback" && outcome !== "detector_failure") return null;
  if (typeof value.run_id !== "string" || typeof value.started_at !== "string" || typeof value.finished_at !== "string") return null;
  if (typeof value.rung !== "string" || typeof value.wall_seconds !== "number" || !Number.isFinite(value.wall_seconds)) return null;
  const numericKeys = ["n_active", "n_adopted", "n_adopted_by_agent", "n_calls"] as const;
  for (const key of numericKeys) {
    if (typeof value[key] !== "number" || !Number.isFinite(value[key])) return null;
  }
  if (!isRecord(value.revision) || !isRecord(value.fallback) || !isRecord(value.usage_total)) return null;
  const diffCounts = isRecord(value.diff_counts) ? value.diff_counts : null;
  if (!diffCounts) return null;
  const normalizedDiffCounts: Record<string, number> = {};
  for (const [key, count] of Object.entries(diffCounts)) {
    if (typeof count !== "number" || !Number.isFinite(count)) return null;
    normalizedDiffCounts[key] = count;
  }
  const pagesWritten = stringArray(value.pages_written);
  const pagesRemoved = stringArray(value.pages_removed);
  if (!pagesWritten || !pagesRemoved) return null;
  const summary: UpdateSummary = {
    run_id: value.run_id,
    started_at: value.started_at,
    outcome,
    finished_at: value.finished_at,
    rung: value.rung,
    revision: value.revision,
    diff_counts: normalizedDiffCounts,
    n_active: value.n_active as number,
    n_adopted: value.n_adopted as number,
    n_adopted_by_agent: value.n_adopted_by_agent as number,
    fallback: value.fallback,
    n_calls: value.n_calls as number,
    usage_total: value.usage_total,
    pages_written: pagesWritten,
    pages_removed: pagesRemoved,
    wall_seconds: value.wall_seconds,
  };
  const usageReport = isRecord(value.usage_report) ? value.usage_report : undefined;
  if (usageReport !== undefined) summary.usage_report = usageReport;
  const previousDocs = stringValue(value.previous_docs);
  if (previousDocs !== undefined) summary.previous_docs = previousDocs;
  return summary;
}
