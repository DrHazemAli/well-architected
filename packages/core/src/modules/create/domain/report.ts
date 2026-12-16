import { relativePosixPath } from "../../../kernel/paths.js";

import type { CreateAnswers, CreateReport, FinalWrite } from "./types.js";

export function toPosixRelative(from: string, target: string): string {
  const value = relativePosixPath(from, target);
  return value === "" ? "." : value;
}

export function buildNextSteps(answers: CreateAnswers): string[] {
  const steps: string[] = [];
  if (answers.hooks.includes("gate")) {
    steps.push("git config core.hooksPath .githooks");
  }
  if (answers.hooks.includes("leak")) {
    steps.push("wa leaks scan . --manifest .well-architected/internal-leaks.yaml");
  }
  steps.push("wa check list");
  return steps;
}

export function buildReport(
  answers: CreateAnswers,
  cwd: string,
  writes: readonly FinalWrite[],
): CreateReport {
  return {
    schema_version: 1,
    tool: "create",
    ok: true,
    name: answers.name,
    dir: toPosixRelative(cwd, answers.targetDir),
    answers: {
      description: answers.description,
      team_size: answers.teamSize,
      language: answers.language,
      framework: answers.framework,
      framework_source: answers.frameworkSource,
      detected: answers.detected,
      detection_evidence: answers.detectionEvidence.map((item) => `${item.source}: ${item.detail}`),
      architecture: answers.architecture,
      architecture_reason: answers.architectureReason,
      compliance: answers.compliance,
      hooks: [...answers.hooks],
      agents_md: answers.agentsMd,
    },
    next_steps: buildNextSteps(answers),
    files: writes.map((write) => ({ path: write.path, action: write.action })),
  };
}
