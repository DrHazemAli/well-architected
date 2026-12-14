import { resolve } from "node:path";

import { InputError } from "../core/errors.js";
import type { FileStore } from "../core/files.js";
import type { Command, CommandExecution } from "./types.js";
import { formatFlags } from "../core/options.js";

export function commandHelp(command: Command): string {
  const flags = formatFlags(command.flags);
  return [
    `Usage: ${command.usage}`,
    "",
    command.summary,
    ...(flags === "" ? [] : ["", "Options:", flags]),
  ].join("\n");
}

export async function readTextArtifact(
  files: FileStore,
  input: CommandExecution["input"],
  pathOrDash: string,
  cwd: string,
  signal?: AbortSignal,
): Promise<string> {
  if (pathOrDash === "-") {
    return input.readAll(signal);
  }
  const path = resolve(cwd, pathOrDash);
  try {
    return await files.readText(path);
  } catch {
    throw new InputError("unreadable-artifact", `Could not read ${path}`);
  }
}

export async function readJsonArtifact(
  files: FileStore,
  input: CommandExecution["input"],
  pathOrDash: string,
  cwd: string,
  signal?: AbortSignal,
): Promise<unknown> {
  const text = await readTextArtifact(files, input, pathOrDash, cwd, signal);
  if (text.trim() === "") {
    throw new InputError("empty-artifact", "The JSON artifact is empty");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new InputError("invalid-json", `The artifact ${pathOrDash} is not valid JSON`);
  }
}

export function resolveFrom(cwd: string, path: string): string {
  return resolve(cwd, path);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function printLines(execution: CommandExecution, lines: readonly string[]): void {
  for (const line of lines) execution.output.writeLine(line);
}
