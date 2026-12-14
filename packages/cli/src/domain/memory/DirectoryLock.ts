import { join } from "node:path";

import type { Clock } from "../../core/clock.js";
import type { Environment } from "../../core/environment.js";
import { waStateDir } from "../../core/environment.js";
import { InputError, InterruptedError } from "../../core/errors.js";
import type { FileStore } from "../../core/files.js";

/**
 * A directory lock shared by every process that opens one checkout's memory.
 * It is deliberately not auto-expired: a crashed process must be noticed by an
 * operator, who can remove the empty directory named in the error.
 */
export class DirectoryLock {
  constructor(
    private readonly files: FileStore,
    private readonly clock: Clock,
  ) {}

  static pathFor(env: Environment, projectHash: string): string {
    return join(waStateDir(env), "memory", "locks", `${projectHash}.lock`);
  }

  async acquire(
    path: string,
    options: { waitMs?: number; signal?: AbortSignal } = {},
  ): Promise<() => Promise<void>> {
    const deadline = this.clock.nowMs() + (options.waitMs ?? 15_000);
    await this.files.mkdir(join(path, ".."), true);

    for (;;) {
      if (options.signal?.aborted === true) throw new InterruptedError();
      try {
        await this.files.mkdir(path, false);
        let released = false;
        return async () => {
          if (released) return;
          released = true;
          try {
            // rmdir refuses a non-empty directory, which protects a lock that
            // another process may already own after operator intervention.
            await this.files.rmdir(path);
          } catch {
            // The operator may have removed it already.
          }
        };
      } catch {
        if (this.clock.nowMs() >= deadline) {
          throw new InputError(
            "memory-lock",
            `Project memory is locked. Close other wa commands, then remove ${path} if it is empty.`,
          );
        }
        await delay(100, options.signal);
      }
    }
  }
}

function delay(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, milliseconds);
    const abort = (): void => {
      clearTimeout(timer);
      reject(new InterruptedError());
    };
    signal?.addEventListener("abort", abort, { once: true });
  });
}
