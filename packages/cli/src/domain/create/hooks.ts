import { InputError } from "../../core/errors.js";
import { HOOK_CATALOG } from "./catalog.js";
import type { HookName, HookSettingsGroup, HookSettingsSource } from "./types.js";

type JsonObject = Record<string, unknown>;

function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rewriteCommand(command: string): string {
  return command.replaceAll("${CLAUDE_PLUGIN_ROOT}/hooks/scripts/", "$CLAUDE_PROJECT_DIR/.claude/hooks/");
}

function hookCommand(entry: Record<string, unknown>): string | undefined {
  return typeof entry.command === "string" ? rewriteCommand(entry.command) : undefined;
}

/** Build Claude Code hook groups for only the selected hooks from repo hook configs. */
export function buildGeneratedHookSettings(
  configs: Readonly<Record<"guardrails" | "internal-leaks" | "plan-guard", HookSettingsSource>>,
  hooks: readonly HookName[],
): Record<string, HookSettingsGroup[]> {
  const result: Record<string, HookSettingsGroup[]> = {};
  const seenCommands = new Set<string>();
  for (const hookName of hooks) {
    const descriptor = HOOK_CATALOG[hookName];
    if (descriptor.settings === null) continue;
    const source = configs[descriptor.settings];
    for (const [event, groups] of Object.entries(source.hooks)) {
      if (!Array.isArray(groups)) continue;
      for (const group of groups) {
        if (!isRecord(group) || !Array.isArray(group.hooks)) continue;
        const matched: Record<string, unknown>[] = [];
        for (const entry of group.hooks) {
          if (!isRecord(entry)) continue;
          const command = hookCommand(entry);
          if (command === undefined) continue;
          if (!descriptor.scripts.some((script) => command.includes(script))) continue;
          if (seenCommands.has(command)) continue;
          seenCommands.add(command);
          matched.push({ ...entry, command });
        }
        if (matched.length === 0) continue;
        const groupsForEvent = result[event] ?? [];
        const matcher = typeof group.matcher === "string" ? group.matcher : undefined;
        const existing = groupsForEvent.find((entry) => entry.matcher === matcher);
        if (existing !== undefined) existing.hooks.push(...matched);
        else groupsForEvent.push({ ...(matcher === undefined ? {} : { matcher }), hooks: matched });
        result[event] = groupsForEvent;
      }
    }
  }
  return result;
}

export function parseSettingsObject(text: string): JsonObject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new InputError(
      "invalid-claude-settings",
      `.claude/settings.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      "Fix the existing settings file; wa create never replaces it.",
    );
  }
  if (!isRecord(parsed)) throw new InputError("invalid-claude-settings", ".claude/settings.json must be a JSON object");
  if (parsed.hooks !== undefined) validateHooks(parsed.hooks);
  return parsed;
}

function validateHooks(value: unknown): asserts value is JsonObject {
  if (!isRecord(value)) throw new InputError("invalid-claude-settings", "settings.hooks must be an object");
  for (const [event, groups] of Object.entries(value)) {
    if (!Array.isArray(groups)) {
      throw new InputError("invalid-claude-settings", `settings.hooks.${event} must be an array`);
    }
    for (const group of groups) {
      if (!isRecord(group) || !Array.isArray(group.hooks) || !group.hooks.every(isRecord)) {
        throw new InputError("invalid-claude-settings", `settings.hooks.${event} entries must contain a hooks array`);
      }
    }
  }
}

export interface MergeSettingsResult {
  text: string;
  changed: boolean;
}

function eventHasCommand(groups: unknown[], command: string): boolean {
  return groups.some((group) => {
    if (!isRecord(group) || !Array.isArray(group.hooks)) return false;
    return group.hooks.some((entry) => isRecord(entry) && entry.command === command);
  });
}

function appendGenerated(
  eventGroups: unknown[],
  generated: HookSettingsGroup,
): void {
  for (const entry of generated.hooks) {
    const command = entry.command;
    if (typeof command !== "string" || eventHasCommand(eventGroups, command)) continue;
    const target = eventGroups.find((group) =>
      isRecord(group) && group.matcher === generated.matcher && Array.isArray(group.hooks),
    ) as { hooks: unknown[] } | undefined;
    if (target !== undefined) {
      target.hooks.push(entry);
    } else {
      eventGroups.push({
        ...(generated.matcher === undefined ? {} : { matcher: generated.matcher }),
        hooks: [entry],
      });
    }
  }
}

/** Merge generated hooks into existing settings without replacing keys or duplicating commands. */
export function mergeSettings(
  existingText: string | undefined,
  generated: Record<string, HookSettingsGroup[]>,
): MergeSettingsResult {
  const base: JsonObject = existingText === undefined ? {} : parseSettingsObject(existingText);
  const cloned = JSON.parse(JSON.stringify(base)) as JsonObject;
  const hooks = isRecord(cloned.hooks) ? cloned.hooks : {};
  for (const [event, groups] of Object.entries(generated)) {
    const existingGroups = Array.isArray(hooks[event]) ? (hooks[event] as unknown[]) : [];
    for (const group of groups) appendGenerated(existingGroups, group);
    hooks[event] = existingGroups;
  }
  cloned.hooks = hooks;
  const text = `${JSON.stringify(cloned, null, 2)}\n`;
  const changed = existingText === undefined || JSON.stringify(base) !== JSON.stringify(cloned);
  return { text, changed };
}
