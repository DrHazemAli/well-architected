import { InputError } from "../../../kernel/errors.js";
import { ARCHITECTURE_CATALOG, HOOK_CATALOG, LANGUAGE_CATALOG } from "./catalog.js";
import { frameworkFragment } from "./catalogLookup.js";
import type { CreateAnswers, HookSettingsSource, LoadedTemplates } from "./types.js";

export const AGENTS_START = "<!-- wa:create:agents:start -->";
export const AGENTS_END = "<!-- wa:create:agents:end -->";

const PLACEHOLDER = /\{\{([A-Za-z0-9_.-]+)\}\}/g;

export function renderTemplate(template: string, context: Record<string, string>): string {
  return template.replace(PLACEHOLDER, (_match, rawKey: string) => {
    const value = context[rawKey];
    if (value === undefined) {
      throw new InputError("invalid-template", `Template placeholder {{${rawKey}}} has no value`);
    }
    return value;
  });
}

function renderFragment(templates: LoadedTemplates, id: string, context: Record<string, string>): string {
  const template = templates.fragments[id];
  if (template === undefined) {
    throw new InputError("invalid-template", `Template fragment "${id}" is missing`);
  }
  return renderTemplate(template, context).trim();
}

function hooksYaml(hooks: readonly string[]): string {
  return `[${hooks.join(", ")}]`;
}

function injectionGlobsYaml(globs: readonly string[]): string {
  return globs.map((glob) => `      - "${glob}"`).join("\n");
}

function baseContext(answers: CreateAnswers): Record<string, string> {
  return {
    name: answers.name,
    description: answers.description,
    language: answers.language,
    framework: answers.framework,
    architecture: answers.architecture,
    architecture_reason: answers.architectureReason,
    compliance: answers.compliance,
    team_size: String(answers.teamSize),
    hooks_list: answers.hooks.length === 0 ? "none" : answers.hooks.join(", "),
    hooks_yaml: hooksYaml(answers.hooks),
    agents_start: AGENTS_START,
    agents_end: AGENTS_END,
  };
}

function policyRuleContext(
  answers: CreateAnswers,
  templates: LoadedTemplates,
  base: Record<string, string>,
): Record<string, string> {
  const hookFragment = answers.hooks.length === 0 ? "policy.hooks.none" : "policy.hooks.selected";
  return {
    framework_rule: renderFragment(templates, `policy.framework.${answers.language}`, base),
    language_rule: renderFragment(templates, `policy.language.${answers.language}`, base),
    compliance_rule: renderFragment(templates, `policy.compliance.${answers.compliance}`, base),
    hook_rule: renderFragment(templates, hookFragment, base),
    plan_rule: renderFragment(templates, "policy.plan", base),
  };
}

function noteContext(
  answers: CreateAnswers,
  templates: LoadedTemplates,
  base: Record<string, string>,
): Record<string, string> {
  const hookNotes = answers.hooks
    .map((hook) => renderFragment(templates, HOOK_CATALOG[hook].fragment, base))
    .join("\n");
  return {
    architecture_notes: renderFragment(templates, ARCHITECTURE_CATALOG[answers.architecture].fragment, base),
    framework_notes: renderFragment(templates, frameworkFragment(answers.language, answers.framework), base),
    language_notes: renderFragment(templates, LANGUAGE_CATALOG[answers.language].fragment, base),
    compliance_notes: renderFragment(templates, `compliance.${answers.compliance}`, base),
    hooks_notes: hookNotes === "" ? renderFragment(templates, "hook.none", base) : hookNotes,
  };
}

export function buildRenderContext(
  answers: CreateAnswers,
  templates: LoadedTemplates,
): Record<string, string> {
  const base = baseContext(answers);
  const context = { ...base, ...policyRuleContext(answers, templates, base) };
  const language = LANGUAGE_CATALOG[answers.language];
  return {
    ...context,
    ...noteContext(answers, templates, context),
    injection_globs_yaml: injectionGlobsYaml(language.injectionGlobs),
    gate_leak_block: "",
  };
}

export function renderDocument(
  templates: LoadedTemplates,
  id: string,
  context: Record<string, string>,
): string {
  const template = templates.documents[id];
  if (template === undefined) {
    throw new InputError("invalid-template", `Template document "${id}" is missing`);
  }
  return renderTemplate(template, context);
}

export function withGateLeakBlock(
  templates: LoadedTemplates,
  context: Record<string, string>,
  leakSelected: boolean,
): Record<string, string> {
  if (!leakSelected) return context;
  const template = templates.documents.gate_leak;
  if (template === undefined) {
    throw new InputError("invalid-template", 'Template document "gate_leak" is missing');
  }
  return { ...context, gate_leak_block: renderTemplate(template, context).trimEnd() };
}

export function parseHookSettings(
  name: "guardrails" | "internal-leaks" | "plan-guard",
  text: string,
): HookSettingsSource {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new InputError("invalid-template", `${name} hook config is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new InputError("invalid-template", `${name} hook config must be an object`);
  }
  const hooks = (parsed as Record<string, unknown>).hooks;
  if (typeof hooks !== "object" || hooks === null || Array.isArray(hooks)) {
    throw new InputError("invalid-template", `${name} hook config has no hooks object`);
  }
  return { hooks: hooks as HookSettingsSource["hooks"] };
}
