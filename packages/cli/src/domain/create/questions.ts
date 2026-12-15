import { LANGUAGES, type AgentsMode, type Compliance, type HookName } from "./types.js";

export const PROJECT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
export const MAX_TEAM_SIZE = 10000;

export function validateProjectName(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === "") return "Name is required.";
  if (!PROJECT_NAME_PATTERN.test(trimmed)) {
    return "Use letters, digits, dots, underscores or hyphens, starting with a letter or digit.";
  }
  return null;
}

export function parseTeamSize(raw: string): number | null {
  if (!/^\d+$/.test(raw.trim())) return null;
  const value = Number(raw.trim());
  if (!Number.isInteger(value) || value < 1 || value > MAX_TEAM_SIZE) return null;
  return value;
}

export function yesNo(raw: string, fallback: boolean): boolean | null {
  const value = raw.trim().toLowerCase();
  if (value === "") return fallback;
  if (["y", "yes", "true", "1"].includes(value)) return true;
  if (["n", "no", "false", "0"].includes(value)) return false;
  return null;
}

export function parseLanguageChoice(raw: string, fallback: string): string {
  const value = raw.trim().toLowerCase();
  return value === "" ? fallback : value;
}

export function parseComplianceChoice(raw: string, fallback: Compliance): Compliance | null {
  const value = raw.trim().toLowerCase();
  if (value === "") return fallback;
  if (value === "none" || value === "regulated") return value;
  return null;
}

export function parseAgentsChoice(raw: string, fallback: AgentsMode): AgentsMode | null {
  const value = raw.trim().toLowerCase();
  if (value === "") return fallback;
  if (value === "create" || value === "append" || value === "none") return value;
  return null;
}

export function parseHooksChoice(
  raw: string,
  fallback: HookName[],
  parse: (values: readonly string[]) => HookName[],
): HookName[] | null {
  const value = raw.trim().toLowerCase();
  if (value === "") return fallback;
  try {
    return parse(value.split(","));
  } catch {
    return null;
  }
}

export const LANGUAGE_CHOICES = LANGUAGES;
