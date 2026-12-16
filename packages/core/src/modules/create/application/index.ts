import { InputError } from "../../../kernel/errors.js";
import type { FileStore } from "../../../kernel/files.js";
import { joinPath, resolvePath } from "../../../kernel/paths.js";
import type { CreateSnapshot, FinalWrite, ProjectInventory } from "../domain/types.js";

async function readOptional(files: FileStore, path: string): Promise<string | undefined> {
  return (await files.isFile(path)) ? files.readText(path) : undefined;
}

export async function gatherCreateSnapshot(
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
    agentsText: await readOptional(files, joinPath(targetDir, "AGENTS.md")),
    settingsText: await readOptional(files, joinPath(targetDir, ".claude", "settings.json")),
  };
}

export async function applyProjectWrites(
  writes: readonly FinalWrite[],
  targetDir: string,
  files: FileStore,
): Promise<void> {
  for (const write of writes) {
    if (write.action === "skipped") continue;
    const path = resolvePath(targetDir, write.path);
    if (write.action === "appended") {
      await files.appendText(path, write.content);
      continue;
    }
    await files.writeTextAtomic(path, write.content);
    if (write.mode !== undefined) await files.chmod(path, write.mode);
  }
}
