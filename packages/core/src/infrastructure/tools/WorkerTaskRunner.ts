import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";

import type { IsolationResult, IsolationRunner, IsolatedTaskSpec } from "../../platform/tools/index.js";

const WORKER_ENTRY = fileURLToPath(new URL("./toolWorkerEntry.js", import.meta.url));

export class WorkerTaskRunner implements IsolationRunner {
  async run(spec: IsolatedTaskSpec, input: unknown, signal: AbortSignal): Promise<IsolationResult> {
    if (signal.aborted) return { ok: false, error: "cancelled" };
    return new Promise<IsolationResult>((resolve, reject) => {
      const worker = new Worker(WORKER_ENTRY, {
        workerData: { moduleUrl: spec.moduleUrl, exportName: spec.exportName, input },
      });
      let settled = false;
      const cleanup = (): void => {
        signal.removeEventListener("abort", onAbort);
      };
      const finish = (result: IsolationResult): void => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      };
      const fail = (error: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };
      const onAbort = (): void => {
        void worker.terminate().then(() => finish({ ok: false, error: "cancelled" }), () => finish({ ok: false, error: "cancelled" }));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      worker.once("message", (message: IsolationResult) => {
        void worker.terminate().then(() => finish(message), () => finish(message));
      });
      worker.once("error", (error) => {
        void worker.terminate().finally(() => fail(error));
      });
      worker.once("exit", (code) => {
        if (!settled && code !== 0) fail(new Error(`Isolation worker exited with code ${code}`));
      });
    });
  }
}
