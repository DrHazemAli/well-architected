import { resolve } from "node:path";

import type { FileStore } from "../core/files.js";
import type { FinalWrite } from "../domain/create/types.js";

export async function applyWrites(
  writes: readonly FinalWrite[],
  targetDir: string,
  files: FileStore,
): Promise<void> {
  for (const write of writes) {
    if (write.action === "skipped") continue;
    const path = resolve(targetDir, write.path);
    if (write.action === "appended") {
      await files.appendText(path, write.content);
      continue;
    }
    await files.writeTextAtomic(path, write.content);
    if (write.mode !== undefined) await files.chmod(path, write.mode);
  }
}
