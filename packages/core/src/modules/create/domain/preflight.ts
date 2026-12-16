import { InputError } from "../../../kernel/errors.js";
import { planAgentsWrite } from "./agents.js";
import { mergeSettings, parseSettingsObject } from "./hooks.js";
import type {
  CreateAnswers,
  CreateSnapshot,
  CreateAction,
  FinalWrite,
  HookSettingsGroup,
  PlannedWrite,
} from "./types.js";
import { ensureSafeWritePath } from "./validate.js";

export interface PreflightInput {
  answers: CreateAnswers;
  snapshot: CreateSnapshot;
  writes: readonly PlannedWrite[];
  settingsGenerated: Record<string, HookSettingsGroup[]>;
}

function existingSet(snapshot: CreateSnapshot): Set<string> {
  return new Set(snapshot.existingFiles);
}

function baseAction(existing: boolean, force: boolean): CreateAction {
  if (!existing) return "created";
  return force ? "updated" : "skipped";
}

function existingSettingsWrite(
  existingText: string | undefined,
  generated: Record<string, HookSettingsGroup[]>,
): FinalWrite | null {
  const hasGenerated = Object.values(generated).some((groups) => groups.length > 0);
  if (!hasGenerated) return null;
  const merged = mergeSettings(existingText, generated);
  const action: CreateAction = existingText === undefined
    ? "created"
    : merged.changed
      ? "updated"
      : "skipped";
  return { kind: "settings", path: ".claude/settings.json", content: merged.text, action };
}

function finalizePlanned(
  write: PlannedWrite,
  existing: Set<string>,
  answers: CreateAnswers,
  snapshot: CreateSnapshot,
): FinalWrite {
  ensureSafeWritePath(write.path);
  if (write.kind === "agents") {
    const plan = planAgentsWrite(answers.agentsMd, snapshot.agentsText, write.content, answers.force);
    const action: CreateAction = plan.action === "create"
      ? "created"
      : plan.action === "update"
        ? "updated"
        : plan.action === "append"
          ? "appended"
          : "skipped";
    return { ...write, content: plan.action === "skip" ? "" : plan.content, action };
  }
  const exists = existing.has(write.path);
  const action = baseAction(exists, answers.force);
  return { ...write, action };
}

function validateSnapshotShape(snapshot: CreateSnapshot): void {
  if (snapshot.settingsText !== undefined) parseSettingsObject(snapshot.settingsText);
}

export function preflightWrites(input: PreflightInput): FinalWrite[] {
  const { answers, snapshot, writes, settingsGenerated } = input;
  validateSnapshotShape(snapshot);
  const existing = existingSet(snapshot);
  const finalized = writes.map((write) => finalizePlanned(write, existing, answers, snapshot));
  const settings = existingSettingsWrite(snapshot.settingsText, settingsGenerated);
  if (settings !== null) {
    ensureSafeWritePath(settings.path);
    finalized.push(settings);
  }
  const paths = new Set<string>();
  for (const write of finalized) {
    if (paths.has(write.path)) {
      throw new InputError("invalid-template", `Two planned writes target the same path: ${write.path}`);
    }
    paths.add(write.path);
  }
  return finalized;
}
