import { joinPath } from "../../../kernel/paths.js";

import type { Clock, Scheduler } from "../../../kernel/clock.js";
import type { Environment } from "../../../platform/environment.js";
import { waStateDir } from "../../../platform/environment.js";
import type { FileStore } from "../../../kernel/files.js";
import { DirectoryLock as SharedDirectoryLock } from "../../../platform/lock.js";

/** Project-memory lock wrapper preserving the memory-specific path and error. */
export class DirectoryLock extends SharedDirectoryLock {
  constructor(files: FileStore, clock: Clock, scheduler: Scheduler) {
    super(files, clock, scheduler, { label: "Project memory", errorCode: "memory-lock" });
  }

  static pathFor(env: Environment, projectHash: string): string {
    return joinPath(waStateDir(env), "memory", "locks", `${projectHash}.lock`);
  }
}
