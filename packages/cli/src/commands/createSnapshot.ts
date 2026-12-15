import { join } from "node:path";

import { InputError } from "../core/errors.js";
import type { FileStore } from "../core/files.js";
import type { CreateSnapshot, ProjectInventory } from "../domain/create/types.js";

async function readOptional(files: FileStore, path: string): Promise<string | undefined> {
  return (await files.isFile(path)) ? files.readText(path) : undefined;
}

export async function gatherSnapshot(
  targetDir: string,
  inventory: ProjectInventory,
  files: FileStore,
): Promise<CreateSnapshot> {
  let targetExists = false;
  if (await files.exists(targetDir)) {
    const stats = await files.stat(targetDir);
    if (!stats.isDirectory) {
      throw new InputError(
        "target-not-directory",
        `Target exists and is not a directory: ${targetDir}`,
        "Pass --dir with a directory path.",
      );
    }
    targetExists = true;
  }
  return {
    targetExists,
    existingFiles: inventory.files,
    agentsText: await readOptional(files, join(targetDir, "AGENTS.md")),
    settingsText: await readOptional(files, join(targetDir, ".claude", "settings.json")),
  };
}
