import { join } from "node:path";

import type { Clock } from "../../core/clock.js";
import type { Environment } from "../../core/environment.js";
import { waStateDir } from "../../core/environment.js";
import type { FileStore } from "../../core/files.js";
import { DirectoryLock as SharedDirectoryLock } from "../../core/lock.js";

/** Project-memory lock wrapper preserving the memory-specific path and error. */
export class DirectoryLock extends SharedDirectoryLock {
  constructor(files: FileStore, clock: Clock) {
    super(files, clock, { label: "Project memory", errorCode: "memory-lock" });
  }

  static pathFor(env: Environment, projectHash: string): string {
    return join(waStateDir(env), "memory", "locks", `${projectHash}.lock`);
  }
}
