export const LANGUAGES = ["typescript", "javascript", "python", "dotnet", "go"] as const;
export type Language = (typeof LANGUAGES)[number];

export const ARCHITECTURES = [
  "modular-monolith",
  "layered",
  "microservices",
  "event-driven",
  "web-queue-worker",
] as const;
export type ArchitectureName = (typeof ARCHITECTURES)[number];
export type ArchitectureChoice = ArchitectureName | "auto";

export const HOOK_NAMES = ["secret", "risky", "format", "leak", "gate", "plan"] as const;
export type HookName = (typeof HOOK_NAMES)[number];

export type Compliance = "none" | "regulated";
export type AgentsMode = "create" | "append" | "none";
export type FrameworkSource = "detected" | "flag" | "selected" | "default";
export type CreateAction = "created" | "updated" | "appended" | "skipped";

export interface Evidence {
  source: string;
  detail: string;
}

export interface ProjectInventory {
  files: string[];
  manifests: Record<string, string>;
}

export interface DetectionResult {
  detected: boolean;
  language?: Language;
  framework?: string;
  name?: string;
  evidence: Evidence[];
}

export interface FitAnswers {
  services: boolean;
  events: boolean;
  isolation: boolean;
  ops: boolean;
}

export interface CreateRequest {
  name: string | undefined;
  dir: string | undefined;
  description: string | undefined;
  teamSize: number | undefined;
  language: Language | undefined;
  framework: string | undefined;
  frameworkSourceHint: FrameworkSource | undefined;
  architecture: ArchitectureChoice | undefined;
  compliance: Compliance | undefined;
  hooks: HookName[] | undefined;
  agentsMd: AgentsMode | undefined;
  fit: FitAnswers;
  fitSpecified: FitAnswers;
  force: boolean;
  yes: boolean;
  json: boolean;
  configFile: string | undefined;
}

export interface CreateAnswers {
  name: string;
  targetDir: string;
  description: string;
  teamSize: number;
  language: Language;
  framework: string;
  frameworkSource: FrameworkSource;
  detected: boolean;
  detectionEvidence: Evidence[];
  architecture: ArchitectureName;
  architectureReason: string;
  compliance: Compliance;
  hooks: HookName[];
  agentsMd: AgentsMode;
  fit: FitAnswers;
  force: boolean;
}

export interface ProjectManifest {
  schema_version: 1;
  documents: Record<string, string>;
  fragments: Record<string, string>;
  architecture_roots: Record<string, string>;
  framework_roots: Record<string, string>;
}

export interface SkeletonFile {
  destination: string;
  templatePath: string;
}

export type WriteKind =
  | "document"
  | "skeleton"
  | "hook-script"
  | "settings"
  | "agents"
  | "gate"
  | "leak"
  | "precommit";

export interface PlannedWrite {
  kind: WriteKind;
  path: string;
  content: string;
  mode?: number;
}

export interface FinalWrite extends PlannedWrite {
  action: CreateAction;
}

export interface CreateSnapshot {
  targetExists: boolean;
  existingFiles: string[];
  agentsText: string | undefined;
  settingsText: string | undefined;
}

export interface TemplateSource {
  readManifest(): Promise<unknown>;
  read(relative: string): Promise<string>;
  listFiles(relativeDir: string): Promise<string[]>;
  readHookScript(name: string): Promise<string>;
  readScannerScript(): Promise<string>;
  readHookConfig(name: "guardrails" | "internal-leaks" | "plan-guard"): Promise<string>;
}

export interface ProjectInspectorPort {
  inspect(root: string, files: import("../../../kernel/files.js").FileStore): Promise<ProjectInventory>;
}

export interface CreateFileReport {
  path: string;
  action: CreateAction;
}

export interface CreateReport {
  schema_version: 1;
  tool: "create";
  ok: true;
  name: string;
  dir: string;
  answers: {
    description: string;
    team_size: number;
    language: Language;
    framework: string;
    framework_source: FrameworkSource;
    detected: boolean;
    detection_evidence: string[];
    architecture: ArchitectureName;
    architecture_reason: string;
    compliance: Compliance;
    hooks: HookName[];
    agents_md: AgentsMode;
  };
  next_steps: string[];
  files: CreateFileReport[];
}

export interface LoadedTemplates {
  manifest: ProjectManifest;
  documents: Record<string, string>;
  fragments: Record<string, string>;
}

export interface HookSettingsGroup {
  matcher?: string;
  hooks: Record<string, unknown>[];
}

export interface HookSettingsSource {
  hooks: Record<string, HookSettingsGroup[]>;
}
