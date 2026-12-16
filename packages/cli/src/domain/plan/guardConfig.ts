import { InputError } from "../../core/errors.js";
import type { GuardConfig } from "./types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function object(value: unknown, where: string): Record<string, unknown> {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new InputError("invalid-plan-guard-config", `${where} must be a mapping`);
  return value;
}

function unknownKeys(value: Record<string, unknown>, allowed: readonly string[], where: string): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new InputError("invalid-plan-guard-config", `${where} has unknown key(s): ${unknown.sort().join(", ")}`);
  }
}

function boolean(value: unknown, fallback: boolean, where: string): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new InputError("invalid-plan-guard-config", `${where} must be true or false`);
  return value;
}

function string(value: unknown, fallback: string, where: string): string {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || value.trim() === "") {
    throw new InputError("invalid-plan-guard-config", `${where} must be a non-empty string`);
  }
  return value.trim();
}

function choice<T extends string>(value: unknown, allowed: readonly T[], fallback: T, where: string): T {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new InputError("invalid-plan-guard-config", `${where} must be one of ${allowed.join(", ")}`);
  }
  return value as T;
}

function positiveInt(value: unknown, fallback: number, where: string): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new InputError("invalid-plan-guard-config", `${where} must be a positive integer`);
  }
  return value;
}

function stringList(value: unknown, where: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && item.trim() !== "")) {
    throw new InputError("invalid-plan-guard-config", `${where} must be a list of non-empty strings`);
  }
  return value.map((item) => String(item).trim());
}

export function defaultGuardConfig(): GuardConfig {
  return {
    enabled: true,
    plan: "auto",
    mode: "enforce",
    pre_tool: {
      out_of_scope: "deny",
      protected_paths: [],
      dependency_change: "deny",
      test_deletion: "deny",
    },
    post_tool_batch: { check: true, action: "warn" },
    stop: {
      check: true,
      action: "block",
      require_verified: true,
      max_blocks_per_prompt: 1,
      semantic: "on_signal",
      every_n_turns: 1,
    },
    task_completed: { require_verified: true, action: "block" },
    pre_compact: { preserve: true, block_on_drift: false },
    session_start: true,
    subagent_start: true,
    user_prompt: true,
    semantic_judge: {
      enabled: false,
      timeout_seconds: 30,
      on_drift: "warn",
      post_tool_batch: "off",
      every_n_batches: 1,
      stop: "off",
      every_n_turns: 1,
    },
  };
}

export function parseGuardConfig(value: unknown): GuardConfig {
  const defaults = defaultGuardConfig();
  const root = object(value, "config");
  unknownKeys(root, [
    "schema_version", "enabled", "plan", "mode", "pre_tool", "post_tool_batch", "stop",
    "task_completed", "pre_compact", "session_start", "subagent_start", "user_prompt", "semantic_judge",
  ], "config");
  if (root.schema_version !== undefined && root.schema_version !== 1) {
    throw new InputError("invalid-plan-guard-config", "schema_version must be 1");
  }
  const pre = object(root.pre_tool, "pre_tool");
  unknownKeys(pre, ["out_of_scope", "protected_paths", "dependency_change", "test_deletion"], "pre_tool");
  const post = object(root.post_tool_batch, "post_tool_batch");
  unknownKeys(post, ["check", "action"], "post_tool_batch");
  const stop = object(root.stop, "stop");
  unknownKeys(stop, ["check", "action", "require_verified", "max_blocks_per_prompt", "semantic", "every_n_turns"], "stop");
  const task = object(root.task_completed, "task_completed");
  unknownKeys(task, ["require_verified", "action"], "task_completed");
  const compact = object(root.pre_compact, "pre_compact");
  unknownKeys(compact, ["preserve", "block_on_drift"], "pre_compact");
  const judge = object(root.semantic_judge, "semantic_judge");
  unknownKeys(judge, [
    "enabled", "provider", "model", "api_base", "key_env", "timeout_seconds", "on_drift",
    "post_tool_batch", "every_n_batches", "stop", "every_n_turns",
  ], "semantic_judge");
  return {
    enabled: boolean(root.enabled, defaults.enabled, "enabled"),
    plan: string(root.plan, defaults.plan, "plan"),
    mode: choice(root.mode, ["warn", "enforce"] as const, defaults.mode, "mode"),
    pre_tool: {
      out_of_scope: choice(pre.out_of_scope, ["deny", "ask", "warn"] as const, defaults.pre_tool.out_of_scope, "pre_tool.out_of_scope"),
      protected_paths: stringList(pre.protected_paths, "pre_tool.protected_paths"),
      dependency_change: choice(pre.dependency_change, ["deny", "ask", "warn", "off"] as const, defaults.pre_tool.dependency_change, "pre_tool.dependency_change"),
      test_deletion: choice(pre.test_deletion, ["deny", "ask", "warn", "off"] as const, defaults.pre_tool.test_deletion, "pre_tool.test_deletion"),
    },
    post_tool_batch: {
      check: boolean(post.check, defaults.post_tool_batch.check, "post_tool_batch.check"),
      action: choice(post.action, ["warn", "block"] as const, defaults.post_tool_batch.action, "post_tool_batch.action"),
    },
    stop: {
      check: boolean(stop.check, defaults.stop.check, "stop.check"),
      action: choice(stop.action, ["warn", "block"] as const, defaults.stop.action, "stop.action"),
      require_verified: boolean(stop.require_verified, defaults.stop.require_verified, "stop.require_verified"),
      max_blocks_per_prompt: positiveInt(stop.max_blocks_per_prompt, defaults.stop.max_blocks_per_prompt, "stop.max_blocks_per_prompt"),
      semantic: choice(stop.semantic, ["off", "on_signal", "every_turn", "every_n_turns"] as const, defaults.stop.semantic, "stop.semantic"),
      every_n_turns: positiveInt(stop.every_n_turns, defaults.stop.every_n_turns, "stop.every_n_turns"),
    },
    task_completed: {
      require_verified: boolean(task.require_verified, defaults.task_completed.require_verified, "task_completed.require_verified"),
      action: choice(task.action, ["block", "warn"] as const, defaults.task_completed.action, "task_completed.action"),
    },
    pre_compact: {
      preserve: boolean(compact.preserve, defaults.pre_compact.preserve, "pre_compact.preserve"),
      block_on_drift: boolean(compact.block_on_drift, defaults.pre_compact.block_on_drift, "pre_compact.block_on_drift"),
    },
    session_start: boolean(root.session_start, defaults.session_start, "session_start"),
    subagent_start: boolean(root.subagent_start, defaults.subagent_start, "subagent_start"),
    user_prompt: boolean(root.user_prompt, defaults.user_prompt, "user_prompt"),
    semantic_judge: {
      enabled: boolean(judge.enabled, defaults.semantic_judge.enabled, "semantic_judge.enabled"),
      ...(judge.provider === undefined ? {} : { provider: string(judge.provider, "openai", "semantic_judge.provider") }),
      ...(judge.model === undefined ? {} : { model: string(judge.model, "", "semantic_judge.model") }),
      ...(judge.api_base === undefined ? {} : { api_base: string(judge.api_base, "", "semantic_judge.api_base") }),
      ...(judge.key_env === undefined ? {} : { key_env: string(judge.key_env, "", "semantic_judge.key_env") }),
      timeout_seconds: positiveInt(judge.timeout_seconds, defaults.semantic_judge.timeout_seconds, "semantic_judge.timeout_seconds"),
      on_drift: choice(judge.on_drift, ["warn", "block"] as const, defaults.semantic_judge.on_drift, "semantic_judge.on_drift"),
      post_tool_batch: choice(judge.post_tool_batch, ["off", "on_signal", "every_n_batches"] as const, defaults.semantic_judge.post_tool_batch, "semantic_judge.post_tool_batch"),
      every_n_batches: positiveInt(judge.every_n_batches, defaults.semantic_judge.every_n_batches, "semantic_judge.every_n_batches"),
      stop: choice(judge.stop, ["off", "on_signal", "every_turn", "every_n_turns"] as const, defaults.semantic_judge.stop, "semantic_judge.stop"),
      every_n_turns: positiveInt(judge.every_n_turns, defaults.semantic_judge.every_n_turns, "semantic_judge.every_n_turns"),
    },
  };
}
