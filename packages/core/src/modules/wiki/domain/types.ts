/** Core Wiki graph, document and update contracts (CodeWiki-compatible schema). */
export interface WikiNode {
  id: string;
  name: string;
  component_type: string;
  file_path: string;
  relative_path: string;
  depends_on: string[];
  source_code?: string;
  start_line: number;
  end_line: number;
  has_docstring?: boolean;
  docstring?: string;
  parameters?: string[] | null;
  node_type?: string | null;
  base_classes?: string[] | null;
  class_name?: string | null;
  display_name?: string | null;
  component_id?: string | null;
  language?: string | null;
  qualified_name?: string | null;
  artifact_class?: string | null;
}

export interface CallRelationship {
  caller: string;
  callee: string;
  call_line?: number | null;
  is_resolved: boolean;
}

export interface WikiGraph {
  components: Record<string, WikiNode>;
  leaves: string[];
}

export interface ModuleNode {
  path?: string;
  components: string[];
  children: Record<string, ModuleNode>;
}

export type ModuleTree = Record<string, ModuleNode>;

export interface WikiSourceFile {
  relative_path: string;
  name: string;
  extension: string;
  language: string;
  size: number;
  content: string;
}

export interface FileTreeEntry {
  type: "file" | "directory";
  name: string;
  path: string;
  extension?: string;
  size?: number;
  children?: FileTreeEntry[];
}

export type WikiLayout = "hierarchical" | "flat";
export type WikiDocType = "api" | "architecture" | "user-guide" | "developer";

export interface WikiInstructions {
  include: string[];
  exclude: string[];
  artifact_exclude: string[];
  focus: string[];
  doc_type?: WikiDocType;
  custom_instructions?: string;
  language?: string;
}

export interface WikiOptions {
  repo_path: string;
  output_dir: string;
  include?: string[];
  exclude?: string[];
  focus?: string[];
  doc_type?: WikiDocType;
  instructions?: string;
  language?: string;
  use_gitignore: boolean;
  artifacts_enabled: boolean;
  artifact_token_budget: number;
  with_prose: boolean;
  artifact_exclude?: string[];
  layout: WikiLayout;
  max_tokens: number;
  min_token_per_module: number;
  max_token_per_module: number;
  max_token_per_leaf_module: number;
  max_depth: number;
  request_limit: number;
  agent_retries: number;
  prompt_caching: boolean;
  update: boolean;
  cluster_model?: string | null;
  update_options?: UpdateOptions;
  commit_id?: string | null;
}

export const UPDATE_RUNGS = ["0", "1", "2", "3", "3b"] as const;
export type WikiUpdateRung = (typeof UPDATE_RUNGS)[number];
export const DEFAULT_UPDATE_RUNG: WikiUpdateRung = "3";

export interface UpdateOptions {
  rung: string;
  tau_ren: number;
  max_diff_tokens: number;
  tau_nb: number;
  tau_grow: number;
  k_hop: number;
  tau_full: number;
  tau_tree: number;
  use_ownership_closure: boolean;
  use_routing_agent: boolean;
  use_growth_recluster: boolean;
  use_up: boolean;
  agent_may_patch_leaf: boolean;
  agent_patches_related: boolean;
  use_stale_scan: boolean;
}

export interface WikiClusteringConfig {
  docs_dir: string;
  cluster_batch_cache?: boolean;
  max_leaf_nodes_per_cluster: number;
  min_modules_for_super_grouping: number;
  min_token_per_module: number;
  max_token_per_module: number;
  max_token_per_leaf_module: number;
  max_depth: number;
  max_tokens: number;
  main_model: string;
  cluster_model: string | null;
  provider: string;
  llm_base_url: string;
  azure_deployment: string;
  api_version: string;
  aws_region: string;
  google_project: string;
  google_location: string;
}

export interface ArtifactOptions {
  enabled: boolean;
  token_budget: number;
  with_prose: boolean;
  exclude_patterns: string[];
  per_file_bytes: number;
  per_class_files: number;
  per_file_units: number;
}

export interface ArtifactIndexFile {
  path: string;
  bytes: number;
  truncated: boolean;
  loaded: boolean;
  units: string[];
}

export interface ArtifactIndex {
  token_budget: number;
  tokens_used: number;
  caps: {
    per_file_bytes: number;
    per_class_files: number;
    per_file_units: number;
  };
  with_prose: boolean;
  classes: Record<string, {
    files: ArtifactIndexFile[];
    omitted_by_class_cap: string[];
    not_loaded_budget: string[];
  }>;
  nodes: number;
  edges: number;
}

export interface ChangeRecord {
  component_id: string;
  change_class: "added" | "deleted" | "interface" | "body" | "edge" | "renamed";
  old_id?: string | null;
  new_id?: string | null;
  relative_path: string;
  component_type: string;
  old_signature?: unknown;
  new_signature?: unknown;
  diff: string;
  similarity?: number | null;
  signature_changed: boolean;
  edges_added: string[];
  edges_removed: string[];
}

export interface GraphDiff {
  added: string[];
  deleted: string[];
  interface: string[];
  body: string[];
  edge: string[];
  renamed: Record<string, string>;
  records: Record<string, ChangeRecord>;
}

export interface PageVerdict {
  page: string;
  verdict: "no-op" | "patch" | "rewrite" | "create" | "delete";
  reason: string;
  by_leaf: string;
  changed_on_disk?: boolean;
}

export interface CallCost {
  kind: string;
  target: string;
  seconds: number;
  usage?: Record<string, unknown> | null;
  error?: string | null;
}

export interface UpdateSummary {
  run_id: string;
  started_at: string;
  outcome: "incremental" | "no_change" | "full_fallback" | "detector_failure";
  finished_at: string;
  rung: string;
  revision: Record<string, unknown>;
  diff_counts: Record<string, number>;
  n_active: number;
  n_adopted: number;
  n_adopted_by_agent: number;
  fallback: Record<string, unknown>;
  n_calls: number;
  usage_total: Record<string, unknown>;
  usage_report?: Record<string, unknown>;
  pages_written: string[];
  pages_removed: string[];
  wall_seconds: number;
  previous_docs?: string;
}

export interface UpdateRecordData {
  run_id: string;
  started_at: string;
  finished_at: string;
  outcome: string;
  options: Record<string, unknown>;
  revision: Record<string, unknown>;
  diff: Record<string, unknown>;
  repair: Record<string, unknown>;
  reclustered: string[][];
  reports: Record<string, unknown>;
  ownership: Array<Record<string, unknown>>;
  active: Array<Record<string, unknown>>;
  write_sets: Record<string, string[]>;
  fallback: Record<string, unknown>;
  verdicts: PageVerdict[];
  pages_written: string[];
  pages_removed: string[];
  write_set_violations: Array<Record<string, unknown>>;
  stale_scan: Record<string, unknown>;
  calls: CallCost[];
  detector_notes: string[];
  errors: string[];
  wall_seconds: number;
  usage_report?: Record<string, unknown> | null;
}

export interface WikiGenerationMetadata {
  generation_info: {
    timestamp: string;
    provider: string;
    main_model: string;
    generator_version: string;
    repo_path: string;
    commit_id: string | null;
    language: string | null;
    layout: WikiLayout;
  };
  statistics: {
    total_components: number;
    leaf_nodes: number;
    max_depth: number;
  };
  files_generated: string[];
  usage: Record<string, unknown>;
  last_update?: UpdateSummary;
  update_history?: UpdateSummary[];
  previous_docs?: string;
}

export interface WikiGenerationResult {
  output_dir: string;
  files_generated: string[];
  module_count: number;
  components: number;
  leaf_nodes: number;
  metadata: WikiGenerationMetadata;
  update_record?: UpdateRecordData;
  usage: Record<string, unknown>;
  html_path?: string;
  techdocs?: TechDocsResult;
}

export interface TechDocsResult {
  out_dir: string;
  pages: number;
  commit: string | null;
}

export interface WikiSessionChange {
  has_previous: boolean;
  no_changes: boolean;
  method: "git" | "mtime";
  changed_files?: string[];
  affected_modules?: string[];
  cascade_modules?: string[];
  message?: string;
  hint?: string;
}

export interface ProcessingOrderEntry {
  module: string;
  path: string[];
  is_leaf: boolean;
  doc_path: string;
  components: string[];
  children?: string[];
}

export interface PromptTemplateSet {
  cluster: string;
  system_complex: string;
  system_leaf: string;
  user: string;
  overview_module: string;
  overview_repo: string;
}
