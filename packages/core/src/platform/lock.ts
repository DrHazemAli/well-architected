import { dirnamePath } from "../kernel/paths.js";

import type { Clock, Scheduler, ScheduledTask } from "../kernel/clock.js";
import { InputError, InterruptedError } from "../kernel/errors.js";
import type { FileStore } from "../kernel/files.js";

export interface DirectoryLockOptions {
  label?: string;
  errorCode?: string;
}

/**
 * A directory lock shared by processes. It is deliberately not auto-expired:
 * a crashed process must be noticed by an operator, who can remove the empty
 * directory named in the error.
 */
export class DirectoryLock {
  constructor(
    private readonly files: FileStore,
    private readonly clock: Clock,
    private readonly scheduler: Scheduler,
    private readonly options: DirectoryLockOptions = {},
  ) {}

  async acquire(
    path: string,
    options: { waitMs?: number; signal?: AbortSignal } = {},
  ): Promise<() => Promise<void>> {
    const deadline = this.clock.nowMs() + (options.waitMs ?? 15_000);
    await this.files.mkdir(dirnamePath(path), true);
    const label = this.options.label ?? "Process";
    const errorCode = this.options.errorCode ?? "lock";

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
            errorCode,
            `${label} is locked. Close other wa commands, then remove ${path} if it is empty.`,
          );
        }
        await delay(this.scheduler, 100, options.signal);
      }
    }
  }
}

function delay(scheduler: Scheduler, milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(new InterruptedError());
      return;
    }
    let settled = false;
    let task: ScheduledTask | undefined;
    const abort = (): void => {
      if (settled) return;
      settled = true;
      task?.cancel();
      reject(new InterruptedError());
    };
    task = scheduler.schedule(milliseconds, () => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      resolve();
    });
    signal?.addEventListener("abort", abort, { once: true });
  });
}
