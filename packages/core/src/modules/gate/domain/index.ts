import { parse as parseYaml } from "yaml";

import { isRecord } from "../../../kernel/values.js";
import { InputError } from "../../../kernel/errors.js";

export const GATE_MODES = ["commit", "branch", "scope"] as const;
export type GateMode = (typeof GATE_MODES)[number];

export interface GateCheckConfig {
  skill: string;
  check: string;
  paths?: string[];
  args?: string[];
  files?: boolean;
  modes?: GateMode[];
  timeoutMs?: number;
}

export interface GateSmokeConfig {
  id: string;
  command: string[];
  paths?: string[];
  modes?: GateMode[];
  timeoutMs?: number;
  expectStdout?: string[];
}

export interface GateConfig {
  version: 1;
  mode?: GateMode;
  base?: string;
  paths?: string[];
  checks: GateCheckConfig[];
  smoke: GateSmokeConfig[];
}

export interface GateFinding {
  rule: string;
  locator: string;
  severity: string;
  message: string;
}

type JsonObject = Record<string, unknown>;


function fail(at: string, message: string): never {
  throw new InputError("invalid-gate-config", `${at}: ${message}`);
}

function assertKeys(value: JsonObject, allowed: readonly string[], at: string): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) fail(at, `unknown key${unknown.length === 1 ? "" : "s"} ${unknown.sort().join(", ")}`);
}

function requiredString(value: JsonObject, key: string, at: string): string {
  const raw = value[key];
  if (typeof raw !== "string" || raw.trim() === "") fail(`${at}.${key}`, "must be a non-empty string");
  return raw.trim();
}

function optionalString(value: JsonObject, key: string, at: string): string | undefined {
  if (value[key] === undefined) return undefined;
  return requiredString(value, key, at);
}

function stringList(value: JsonObject, key: string, at: string, nonEmpty = true): string[] | undefined {
  const raw = value[key];
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || (nonEmpty && raw.length === 0) || !raw.every((item) => typeof item === "string" && item.trim() !== "")) {
    fail(`${at}.${key}`, `must be ${nonEmpty ? "a non-empty " : "a "}list of strings`);
  }
  return raw.map((item) => (item as string).trim());
}

function positiveInt(value: JsonObject, key: string, at: string): number | undefined {
  const raw = value[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw <= 0) {
    fail(`${at}.${key}`, "must be a positive integer");
  }
  return raw;
}

function parseMode(raw: unknown, at: string): GateMode {
  if (typeof raw !== "string" || !GATE_MODES.includes(raw as GateMode)) {
    fail(at, `must be one of ${GATE_MODES.join(", ")}`);
  }
  return raw as GateMode;
}

function parseModes(value: JsonObject, at: string): GateMode[] | undefined {
  const raw = value.modes;
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length === 0) fail(`${at}.modes`, "must be a non-empty list of modes");
  const modes = raw.map((item, index) => parseMode(item, `${at}.modes[${index}]`));
  return [...new Set(modes)];
}

function parseCheck(raw: unknown, index: number): GateCheckConfig {
  const at = `checks[${index}]`;
  if (!isRecord(raw)) fail(at, "must be a mapping");
  assertKeys(raw, ["skill", "check", "paths", "args", "files", "modes", "timeout_ms"], at);
  const paths = stringList(raw, "paths", at);
  const args = stringList(raw, "args", at, false);
  const modes = parseModes(raw, at);
  const timeoutMs = positiveInt(raw, "timeout_ms", at);
  if (raw.files !== undefined && typeof raw.files !== "boolean") fail(`${at}.files`, "must be true or false");
  return {
    skill: requiredString(raw, "skill", at),
    check: requiredString(raw, "check", at),
    ...(paths === undefined ? {} : { paths }),
    ...(args === undefined ? {} : { args }),
    ...(raw.files === undefined ? {} : { files: raw.files }),
    ...(modes === undefined ? {} : { modes }),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  };
}

function parseSmoke(raw: unknown, index: number, seen: Set<string>): GateSmokeConfig {
  const at = `smoke[${index}]`;
  if (!isRecord(raw)) fail(at, "must be a mapping");
  assertKeys(raw, ["id", "command", "paths", "modes", "timeout_ms", "expect_stdout"], at);
  const id = requiredString(raw, "id", at);
  if (seen.has(id)) fail(`${at}.id`, `duplicate smoke id "${id}"`);
  seen.add(id);
  const command = stringList(raw, "command", at);
  if (command === undefined) fail(`${at}.command`, "is required");
  const paths = stringList(raw, "paths", at);
  const modes = parseModes(raw, at);
  const timeoutMs = positiveInt(raw, "timeout_ms", at);
  const expectStdout = stringList(raw, "expect_stdout", at, false);
  return {
    id,
    command,
    ...(paths === undefined ? {} : { paths }),
    ...(modes === undefined ? {} : { modes }),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(expectStdout === undefined ? {} : { expectStdout }),
  };
}

/** Validate a parsed `.well-architected/gate.yaml` document. */
export function parseGateConfig(value: unknown): GateConfig {
  if (!isRecord(value)) fail("config", "must be a mapping");
  assertKeys(value, ["version", "mode", "base", "paths", "checks", "smoke"], "config");
  if (value.version !== 1) fail("version", "must be 1");
  const mode = value.mode === undefined ? undefined : parseMode(value.mode, "mode");
  const base = optionalString(value, "base", "config");
  const paths = stringList(value, "paths", "config");

  const rawChecks = value.checks ?? [];
  if (!Array.isArray(rawChecks)) fail("checks", "must be a list");
  const checks = rawChecks.map((item, index) => parseCheck(item, index));

  const rawSmoke = value.smoke ?? [];
  if (!Array.isArray(rawSmoke)) fail("smoke", "must be a list");
  const seen = new Set<string>();
  const smoke = rawSmoke.map((item, index) => parseSmoke(item, index, seen));

  if (checks.length === 0 && smoke.length === 0) {
    fail("config", "define at least one check or smoke entry");
  }
  return {
    version: 1,
    ...(mode === undefined ? {} : { mode }),
    ...(base === undefined ? {} : { base }),
    ...(paths === undefined ? {} : { paths }),
    checks,
    smoke,
  };
}

export function parseGateConfigYaml(text: string, label = "gate config"): GateConfig {
  let parsed: unknown;
  try {
    parsed = parseYaml(text);
  } catch (error) {
    throw new InputError(
      "invalid-gate-config",
      `${label}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return parseGateConfig(parsed);
}

export function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
}

/** Convert a path glob (`*`, `?`, `**`) to an anchored regular expression. */
export function globToRegExp(pattern: string): RegExp {
  const source = normalizePath(pattern);
  let out = "^";
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === "*") {
      if (source[index + 1] === "*") {
        if (source[index + 2] === "/") {
          out += "(?:.*/)?";
          index += 2;
        } else {
          out += ".*";
          index += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (char === "?") {
      out += "[^/]";
    } else {
      out += (char ?? "").replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`${out}$`);
}

export function filterFiles(files: readonly string[], patterns: readonly string[] | undefined): string[] {
  if (patterns === undefined || patterns.length === 0) return [...files];
  const matchers = patterns.map(globToRegExp);
  return files.filter((file) => matchers.some((matcher) => matcher.test(file)));
}

/** True when a tracked path falls inside an explicit scope root or glob. */
export function isInScope(file: string, scope: string): boolean {
  const normalized = normalizePath(scope);
  if (normalized === "" || normalized === ".") return true;
  if (/[*?]/.test(normalized)) return globToRegExp(normalized).test(file);
  return file === normalized || file.startsWith(`${normalized}/`);
}

export interface SelectedCheck {
  check: GateCheckConfig;
  files: string[];
}

export function selectChecks(
  checks: readonly GateCheckConfig[],
  mode: GateMode,
  files: readonly string[],
): SelectedCheck[] {
  const selected: SelectedCheck[] = [];
  for (const check of checks) {
    if (check.modes !== undefined && !check.modes.includes(mode)) continue;
    const matched = filterFiles(files, check.paths);
    if (matched.length === 0) continue;
    selected.push({ check, files: matched });
  }
  return selected;
}

export function selectSmoke(
  smoke: readonly GateSmokeConfig[],
  mode: GateMode,
  files: readonly string[],
): GateSmokeConfig[] {
  return smoke.filter((entry) => {
    if (entry.modes !== undefined && !entry.modes.includes(mode)) return false;
    return filterFiles(files, entry.paths).length > 0;
  });
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** Normalize a finding from any check into rule, locator, severity and message. */
export function normalizeFinding(value: unknown): GateFinding | null {
  if (!isRecord(value)) return null;
  const rule = text(value.rule) ?? text(value.kind) ?? "unnamed";
  let locator = text(value.locator);
  const file = text(value.file);
  const line = value.line;
  if (locator === undefined && file !== undefined && line !== undefined && line !== null && line !== "" && line !== 0) {
    locator = `${file}:${String(line)}`;
  }
  locator ??= text(value.where) ?? text(value.metric) ?? text(value.workload) ?? text(value.example) ?? text(value.path) ?? "";
  return {
    rule,
    locator,
    severity: text(value.severity) ?? "FAIL",
    message: text(value.message) ?? "",
  };
}

/** Collect normalized findings from a check's `--json` payload. */
export function findingsFromPayload(payload: unknown): GateFinding[] {
  if (!isRecord(payload)) return [];
  const findings: GateFinding[] = [];
  for (const key of ["findings", "gate_findings"]) {
    const list = payload[key];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const finding = normalizeFinding(item);
      if (finding !== null) findings.push(finding);
    }
  }
  return findings;
}

export function gateTemplate(mode: GateMode): string {
  return `# .well-architected/gate.yaml
# wa gate check --mode commit | branch | scope
#
# commit  checks staged, unstaged and untracked files (wire to a pre-commit hook)
# branch  checks the diff from base plus working changes (wire to CI or pre-push)
# scope   checks --path, or config paths, or every tracked file
version: 1
mode: ${mode}

# Scope mode uses these roots when --path is not passed.
paths:
  - "."

checks:
  - skill: injection-defense
    check: injection-scan
    paths:
      - "**/*.py"
      - "**/*.js"
      - "**/*.ts"
    files: true
    modes: [commit, branch, scope]

  - skill: schema-migrations
    check: migration-lint
    paths:
      - "**/migrations/**/*.sql"
    files: true
    args: ["--dialect", "postgres"]
    modes: [commit, branch, scope]

# Runtime smoke tests are separate from deterministic checks. Uncomment and
# replace the command with something that proves the running artifact.
# smoke:
#   - id: cli-version
#     command: ["your-command", "--version"]
#     modes: [branch]
`;
}
