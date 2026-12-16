export const PLAN_STATUSES = ["planned", "implementing", "verifying", "closed"] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export const PLAN_CHANGES = ["add", "replace", "remove", "keep"] as const;
export type PlanChange = (typeof PLAN_CHANGES)[number];

export const LIFECYCLE_STAGES = [
  "discover", "define", "architect", "build", "verify", "release", "operate", "retire",
] as const;
export type LifecycleStage = (typeof LIFECYCLE_STAGES)[number];

export interface PlanProof {
  id: string;
  kind: string;
  artifact?: string;
  result: "pass" | "fail" | "pending";
  observed?: string;
  owner?: string;
  fingerprint?: string;
  artifact_sha256?: string;
}

export interface PlanVerification {
  id: string;
  targets: string[];
  mode: "verification" | "validation";
  kind: string;
  stage: LifecycleStage;
  owner: string;
  method: "command" | "review";
  command?: string[];
  expect?: { exit_code: number; stdout_contains?: string[] };
  proof: string;
}

export interface PlanFile {
  path: string;
  change: PlanChange;
  reason: string;
  module?: string;
}

export interface PlanDecision {
  id: string;
  path: string;
  status: string;
  rule: string;
  reason: string;
  revisit_when: string;
}

export interface PlanBoundary {
  id: string;
  object: string;
  contract: string;
  authority: string;
  scope: string;
  evidence: string;
  recovery: string;
}

export interface PlanConstraint {
  id: string;
  kind: string;
  statement: string;
  source: string;
  owner: string;
  enforcement: string;
  proofs: string[];
}

export interface PlanRequirement {
  id: string;
  statement: string;
  source: string;
  owner: string;
}

export interface PlanDocument {
  schema_version: 1;
  id: string;
  status: PlanStatus;
  objective: string;
  definition_of_done: string[];
  out_of_scope: string[];
  architecture: {
    style: string;
    project_config?: string;
    manifests?: Array<{ kind: string; path: string }>;
    decisions: PlanDecision[];
    boundaries: PlanBoundary[];
    exemptions?: unknown[];
  };
  lifecycle: {
    manifest?: string;
    stage: LifecycleStage;
    gates: Array<{ stage: LifecycleStage; criteria: string[]; evidence: string[] }>;
    evidence: Record<string, string>;
    notes?: Record<string, string>;
    retirement?: { plan: string; owner?: string; reason?: string };
  };
  hard_constraints: PlanConstraint[];
  requirements: PlanRequirement[];
  verifications: PlanVerification[];
  files: PlanFile[];
  proofs: PlanProof[];
  raw: Record<string, unknown>;
}

export interface DriftSignal {
  rule: string;
  severity: "warn" | "fail";
  message: string;
  locator?: string;
  action?: "deny" | "ask" | "warn" | "block";
}

export type DriftStatus = "aligned" | "drifting" | "off_track" | "needs-evidence";

export interface DriftAssessment {
  status: DriftStatus;
  signals: DriftSignal[];
  semantic?: { status: DriftStatus; findings: Array<{ kind: string; plan_ref?: string; message: string }> };
}

export interface CheckFinding {
  rule: string;
  locator: string;
  severity: string;
  message: string;
}

export interface GuardConfig {
  enabled: boolean;
  plan: string;
  mode: "warn" | "enforce";
  pre_tool: {
    out_of_scope: "deny" | "ask" | "warn";
    protected_paths: string[];
    dependency_change: "deny" | "ask" | "warn" | "off";
    test_deletion: "deny" | "ask" | "warn" | "off";
  };
  post_tool_batch: { check: boolean; action: "warn" | "block" };
  stop: {
    check: boolean;
    action: "warn" | "block";
    require_verified: boolean;
    max_blocks_per_prompt: number;
    semantic: "off" | "on_signal" | "every_turn" | "every_n_turns";
    every_n_turns: number;
  };
  task_completed: { require_verified: boolean; action: "block" | "warn" };
  pre_compact: { preserve: boolean; block_on_drift: boolean };
  session_start: boolean;
  subagent_start: boolean;
  user_prompt: boolean;
  semantic_judge: {
    enabled: boolean;
    provider?: string;
    model?: string;
    api_base?: string;
    key_env?: string;
    timeout_seconds: number;
    on_drift: "warn" | "block";
    post_tool_batch: "off" | "on_signal" | "every_n_batches";
    every_n_batches: number;
    stop: "off" | "on_signal" | "every_turn" | "every_n_turns";
    every_n_turns: number;
  };
}

export interface GuardState {
  turns: number;
  batches: number;
  blocks: number;
  prompt_blocks: Record<string, number>;
  last_prompt_id?: string;
}
