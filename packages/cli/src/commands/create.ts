import { join, resolve } from "node:path";

import { NodePrompter } from "../infrastructure/create/NodePrompter.js";
import type { PromptPort } from "../core/prompt.js";
import { detectProject } from "../domain/create/detect.js";
import { loadTemplates } from "../domain/create/templates.js";
import { planProjectWrites } from "../domain/create/plan.js";
import { preflightWrites } from "../domain/create/preflight.js";
import { buildReport, toPosixRelative } from "../domain/create/report.js";
import { resolveAnswers } from "../domain/create/resolve.js";
import type {
  CreateAnswers,
  CreateRequest,
  DetectionResult,
  FinalWrite,
  ProjectInspectorPort,
  ProjectInventory,
  TemplateSource,
} from "../domain/create/types.js";
import { applyConfigFile, flagSpecs, parseCreateRequest } from "./createFlags.js";
import { applyWrites } from "./createApply.js";
import { confirmCreate, runCreatePrompts } from "./createPrompts.js";
import { gatherSnapshot } from "./createSnapshot.js";
import type { Command, CommandExecution } from "./types.js";

function canPrompt(request: CreateRequest, execution: CommandExecution): boolean {
  if (request.json || request.yes) return false;
  return execution.prompt !== undefined
    || (execution.output.interactive && execution.input.isTTY);
}

function printHuman(execution: CommandExecution, answers: CreateAnswers, writes: readonly FinalWrite[]): void {
  const changed = writes.filter((write) => write.action !== "skipped").length;
  const dir = toPosixRelative(execution.cwd, answers.targetDir);
  execution.output.writeLine(`Created ${answers.name} in ${dir} (${changed} file${changed === 1 ? "" : "s"} written).`);
  for (const write of writes) {
    if (write.action === "skipped") continue;
    execution.output.writeLine(`  ${write.action} ${write.path}`);
  }
  if (answers.hooks.includes("gate")) {
    execution.output.writeLine("Next: git config core.hooksPath .githooks");
  }
}

export class CreateCommand implements Command {
  readonly path = ["create"] as const;
  readonly summary = "Scaffold a new project or add well-architected docs, hooks and config.";
  readonly usage = "wa create [name] [--description TEXT] [--team-size N] [--language NAME] [--framework NAME] [--architecture NAME] [--compliance none|regulated] [--hooks LIST] [--agents-md create|append|none] [--dir PATH] [--services] [--events] [--isolation] [--ops] [--config FILE] [--force] [--yes] [--json]";
  readonly flags = flagSpecs();

  constructor(
    private readonly templates: TemplateSource,
    private readonly inspector: ProjectInspectorPort,
  ) {}

  private async inspect(target: string, execution: CommandExecution): Promise<{ inventory: ProjectInventory; detection: DetectionResult }> {
    const inventory = await this.inspector.inspect(target, execution.files);
    return { inventory, detection: detectProject(inventory) };
  }

  private async prepare(
    request: CreateRequest,
    prompt: PromptPort | undefined,
    execution: CommandExecution,
  ): Promise<{ answers: CreateAnswers; writes: FinalWrite[] }> {
    const target = resolve(execution.cwd, request.dir ?? request.name ?? ".");
    const inspected = await this.inspect(target, execution);
    const snapshot = await gatherSnapshot(target, inspected.inventory, execution.files);
    const answers = resolveAnswers(request, inspected.detection, execution.cwd, snapshot.agentsText !== undefined);
    const templates = await loadTemplates(this.templates);
    const hookConfigs = {
      guardrails: await this.templates.readHookConfig("guardrails"),
      "internal-leaks": await this.templates.readHookConfig("internal-leaks"),
      "plan-guard": await this.templates.readHookConfig("plan-guard"),
    };
    const planned = await planProjectWrites({
      source: this.templates,
      templates,
      answers,
      hookConfigs,
    });
    const writes = preflightWrites({
      answers,
      snapshot,
      writes: planned.writes,
      settingsGenerated: planned.settingsGenerated,
    });
    if (prompt !== undefined) {
      const changed = writes.filter((write) => write.action !== "skipped").length;
      await confirmCreate(
        prompt,
        execution.signal,
        `Create ${answers.name} in ${toPosixRelative(execution.cwd, answers.targetDir)} (${changed} file${changed === 1 ? "" : "s"}).`,
      );
    }
    return { answers, writes };
  }

  private async resolveRequest(
    request: CreateRequest,
    execution: CommandExecution,
  ): Promise<{ request: CreateRequest; prompt: PromptPort | undefined }> {
    if (!canPrompt(request, execution)) return { request, prompt: undefined };
    const initialTarget = resolve(execution.cwd, request.dir ?? request.name ?? ".");
    const initial = await this.inspect(initialTarget, execution);
    const prompt = execution.prompt ?? new NodePrompter(process.stdin, process.stdout, execution.signal);
    const agentsExists = await execution.files.isFile(join(initialTarget, "AGENTS.md"));
    const prompted = await runCreatePrompts({
      request,
      detection: initial.detection,
      agentsExists,
      cwd: execution.cwd,
      prompt,
      signal: execution.signal,
      diagnose: (message) => execution.output.diagnostic(message),
    });
    return { request: prompted, prompt };
  }

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const parsed = parseCreateRequest(argv);
    const withConfig = await applyConfigFile(execution, parsed);
    const { request, prompt } = await this.resolveRequest(withConfig, execution);
    const { answers, writes } = await this.prepare(request, prompt, execution);
    await applyWrites(writes, answers.targetDir, execution.files);
    const report = buildReport(answers, execution.cwd, writes);
    if (request.json) execution.output.json(report);
    else printHuman(execution, answers, writes);
    return 0;
  }
}
