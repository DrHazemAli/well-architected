import type { PlanDocument } from "./types.js";

export function renderPlanBrief(plan: PlanDocument): string {
  const lines: string[] = [
    `# Plan brief: ${plan.id}`,
    "",
    `Status: ${plan.status}`,
    `Architecture: ${plan.architecture.style}`,
    `Lifecycle stage: ${plan.lifecycle.stage}`,
    "",
    "## Objective",
    plan.objective,
    "",
    "## Definition of done",
    ...plan.definition_of_done.map((item) => `- ${item}`),
    "",
    "## Out of scope",
    ...(plan.out_of_scope.length === 0 ? ["- none"] : plan.out_of_scope.map((item) => `- ${item}`)),
    "",
    "## Architecture decisions",
    ...plan.architecture.decisions.map((decision) =>
      `- ${decision.id}: ${decision.rule} (reason: ${decision.reason}; revisit when: ${decision.revisit_when}; ADR: ${decision.path})`),
    "",
    "## Boundaries",
    ...plan.architecture.boundaries.map((boundary) =>
      `- ${boundary.id}: object=${boundary.object}; contract=${boundary.contract}; authority=${boundary.authority}; scope=${boundary.scope}; evidence=${boundary.evidence}; recovery=${boundary.recovery}`),
    "",
    "## Hard constraints",
    ...plan.hard_constraints.map((constraint) =>
      `- ${constraint.id} [${constraint.kind}]: ${constraint.statement} (proofs: ${constraint.proofs.join(", ")})`),
    "",
    "## Lifecycle gates",
    ...plan.lifecycle.gates.map((gate) =>
      `- ${gate.stage}: ${gate.criteria.join("; ")} (evidence: ${gate.evidence.join(", ")})`),
    "",
    "## Verifications",
    ...plan.verifications.map((verification) =>
      `- ${verification.id} [${verification.mode}/${verification.kind}] targets=${verification.targets.join(", ")} method=${verification.method} proof=${verification.proof}`),
    "",
    "## Files",
    ...plan.files.map((file) => `- ${file.change}: ${file.path} — ${file.reason}`),
    "",
    "## Proofs",
    ...plan.proofs.map((proof) => `- ${proof.id}: ${proof.result} (${proof.kind})${proof.artifact === undefined ? "" : ` ${proof.artifact}`}`),
  ];
  return `${lines.join("\n")}\n`;
}

export function planBriefJson(plan: PlanDocument): Record<string, unknown> {
  return {
    schema_version: 1,
    tool: "plan-brief",
    ok: true,
    id: plan.id,
    status: plan.status,
    objective: plan.objective,
    architecture: plan.architecture.style,
    lifecycle_stage: plan.lifecycle.stage,
    decisions: plan.architecture.decisions.map((decision) => ({ id: decision.id, rule: decision.rule, reason: decision.reason })),
    hard_constraints: plan.hard_constraints.map((constraint) => ({ id: constraint.id, statement: constraint.statement })),
    verifications: plan.verifications.map((verification) => ({ id: verification.id, targets: verification.targets })),
    files: plan.files.map((file) => ({ path: file.path, change: file.change })),
    proofs: plan.proofs.map((proof) => ({ id: proof.id, result: proof.result })),
  };
}
