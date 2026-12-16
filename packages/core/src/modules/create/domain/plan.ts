import { InputError } from "../../../kernel/errors.js";
import { HOOK_CATALOG } from "./catalog.js";
import { buildGeneratedHookSettings } from "./hooks.js";
import {
  buildRenderContext,
  parseHookSettings,
  renderDocument,
  renderTemplate,
  withGateLeakBlock,
} from "./render.js";
import { loadSkeletonFiles, readSkeletonContents } from "./templates.js";
import type {
  CreateAnswers,
  HookSettingsGroup,
  HookSettingsSource,
  LoadedTemplates,
  PlannedWrite,
  TemplateSource,
} from "./types.js";
import { validateRenderedGate, validateRenderedLeakManifest, validateRenderedYaml } from "./validate.js";

function document(
  templates: LoadedTemplates,
  id: string,
  context: Record<string, string>,
  path: string,
  kind: PlannedWrite["kind"] = "document",
): PlannedWrite {
  return { kind, path, content: renderDocument(templates, id, context) };
}

async function hookWrites(source: TemplateSource, answers: CreateAnswers): Promise<PlannedWrite[]> {
  const writes: PlannedWrite[] = [];
  for (const hook of answers.hooks) {
    for (const script of HOOK_CATALOG[hook].scripts) {
      const content = script === "internal_leak_scan.py"
        ? await source.readScannerScript()
        : await source.readHookScript(script);
      writes.push({ kind: "hook-script", path: `.claude/hooks/${script}`, content });
    }
  }
  return writes;
}

function configDocumentWrites(
  templates: LoadedTemplates,
  context: Record<string, string>,
  answers: CreateAnswers,
): PlannedWrite[] {
  const writes: PlannedWrite[] = [
    document(templates, "readme", context, "README.md"),
    document(templates, "cookbook", context, "docs/cookbook.md"),
    document(templates, "adr", context, "docs/adr/0001-architecture-choice.md"),
    document(templates, `gitignore.${answers.language}`, context, ".gitignore"),
    document(templates, "project", context, ".well-architected/project.yaml"),
    document(templates, "policies", context, ".well-architected/policies.yaml"),
  ];
  for (const write of writes) {
    if (write.path.endsWith(".yaml")) validateRenderedYaml(write.content, write.path);
  }
  return writes;
}

function gateAndLeakWrites(
  templates: LoadedTemplates,
  baseContext: Record<string, string>,
  answers: CreateAnswers,
): PlannedWrite[] {
  const writes: PlannedWrite[] = [];
  const leakSelected = answers.hooks.includes("leak");
  if (leakSelected) {
    const leak = document(templates, "internal_leaks", baseContext, ".well-architected/internal-leaks.yaml", "leak");
    validateRenderedLeakManifest(leak.content);
    writes.push(leak);
  }
  if (answers.hooks.includes("gate")) {
    const context = withGateLeakBlock(templates, baseContext, leakSelected);
    const gate = document(templates, "gate", context, ".well-architected/gate.yaml", "gate");
    validateRenderedGate(gate.content);
    writes.push(gate);
    writes.push({
      kind: "precommit",
      path: ".githooks/pre-commit",
      content: renderDocument(templates, "pre_commit", context),
      mode: 0o755,
    });
  }
  return writes;
}

async function skeletonPlans(
  source: TemplateSource,
  templates: LoadedTemplates,
  answers: CreateAnswers,
  context: Record<string, string>,
): Promise<PlannedWrite[]> {
  if (answers.detected) return [];
  const archRoot = templates.manifest.architecture_roots[answers.architecture];
  if (archRoot === undefined) {
    throw new InputError("invalid-template", `No skeleton root for architecture ${answers.architecture}`);
  }
  const frameworkKey = `${answers.language}/${answers.framework}`;
  const frameworkRoot = templates.manifest.framework_roots[frameworkKey];
  if (frameworkRoot === undefined) {
    throw new InputError("invalid-template", `No skeleton root for framework ${frameworkKey}`);
  }
  const archFiles = await loadSkeletonFiles(source, archRoot);
  const frameworkFiles = await loadSkeletonFiles(source, frameworkRoot);
  const contents = [
    ...await readSkeletonContents(source, archFiles),
    ...await readSkeletonContents(source, frameworkFiles),
  ];
  return contents.map((file) => ({
    kind: "skeleton" as const,
    path: file.destination,
    content: renderTemplate(file.content, context),
  }));
}

export interface PlanInput {
  source: TemplateSource;
  templates: LoadedTemplates;
  answers: CreateAnswers;
  hookConfigs: Record<"guardrails" | "internal-leaks" | "plan-guard", string>;
}

export interface PlannedOutput {
  writes: PlannedWrite[];
  settingsGenerated: Record<string, HookSettingsGroup[]>;
}

export async function planProjectWrites(input: PlanInput): Promise<PlannedOutput> {
  const { source, templates, answers, hookConfigs } = input;
  const context = buildRenderContext(answers, templates);
  const writes: PlannedWrite[] = [
    ...configDocumentWrites(templates, context, answers),
    { kind: "agents", path: "AGENTS.md", content: renderDocument(templates, "agents", context) },
    ...await hookWrites(source, answers),
    ...gateAndLeakWrites(templates, context, answers),
    ...await skeletonPlans(source, templates, answers, context),
  ];
  const parsed: Record<"guardrails" | "internal-leaks" | "plan-guard", HookSettingsSource> = {
    guardrails: parseHookSettings("guardrails", hookConfigs.guardrails),
    "internal-leaks": parseHookSettings("internal-leaks", hookConfigs["internal-leaks"]),
    "plan-guard": parseHookSettings("plan-guard", hookConfigs["plan-guard"]),
  };
  const settingsGenerated = buildGeneratedHookSettings(parsed, answers.hooks);
  return { writes, settingsGenerated };
}
