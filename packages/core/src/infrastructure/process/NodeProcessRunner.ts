import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

import { InputError, InterruptedError, isAbortError } from "../../kernel/errors.js";

import type {
  ProcessExit,
  ProcessSignal,
  ProcessLauncher,
  ProcessRequest,
  ProcessResult,
  ProcessRunner,
  RunningProcess,
} from "../../platform/process.js";
export type { ProcessRequest, ProcessResult, ProcessRunner } from "../../platform/process.js";

/** Spawns without a shell. Callers pass argument vectors, never interpolated strings. */
export class NodeProcessRunner implements ProcessRunner, ProcessLauncher {
  start(request: ProcessRequest): RunningProcess {
    const child = this.spawnChild(request);
    child.stdin.end();
    const stdoutListeners = new Set<(chunk: string) => void>();
    const stderrListeners = new Set<(chunk: string) => void>();
    const exitListeners = new Set<(exit: ProcessExit) => void>();
    const errorListeners = new Set<(error: Error) => void>();
    let exited = false;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      for (const listener of stdoutListeners) listener(chunk);
    });
    child.stderr.on("data", (chunk: string) => {
      for (const listener of stderrListeners) listener(chunk);
    });
    child.on("error", (error) => {
      for (const listener of errorListeners) listener(error);
    });
    child.on("close", (exitCode, signal) => {
      exited = true;
      const exit = { exitCode, signal };
      for (const listener of exitListeners) listener(exit);
    });
    const subscribe = <T>(listeners: Set<T>, listener: T): (() => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    return {
      get pid() { return child.pid; },
      get exited() { return exited; },
      onStdout: (listener) => subscribe(stdoutListeners, listener),
      onStderr: (listener) => subscribe(stderrListeners, listener),
      onExit: (listener) => subscribe(exitListeners, listener),
      onError: (listener) => subscribe(errorListeners, listener),
      terminate: (signal = "SIGTERM") => {
        if (exited) return;
        this.signalChild(child, request, signal);
      },
    };
  }

  async run(request: ProcessRequest): Promise<ProcessResult> {
    if (request.signal?.aborted === true) throw new InterruptedError();

    return new Promise<ProcessResult>((resolve, reject) => {
      const child = this.spawnChild(request);
      const terminate = (signal: ProcessSignal): void => this.signalChild(child, request, signal);

      let stdout = "";
      let stderr = "";
      let timedOut = false;
      let settled = false;

      const finish = (result: ProcessResult): void => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      };

      const timeout = request.timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            timedOut = true;
            terminate("SIGTERM");
            setTimeout(() => terminate("SIGKILL"), 2_000).unref();
          }, request.timeoutMs);
      timeout?.unref();

      const abort = (): void => {
        if (settled) return;
        // Reject immediately: a cancelled agent may leave a grandchild holding
        // the stdout pipe, and waiting for `close` would hide Ctrl+C for minutes.
        settled = true;
        cleanup();
        reject(new InterruptedError());
        terminate("SIGTERM");
        // Grandchildren may hold the pipe open; close our ends so the CLI can exit.
        child.stdin.destroy();
        child.stdout.destroy();
        child.stderr.destroy();
        child.unref();
        setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) terminate("SIGKILL");
        }, 2_000).unref();
      };
      request.signal?.addEventListener("abort", abort, { once: true });

      const cleanup = (): void => {
        if (timeout !== undefined) clearTimeout(timeout);
        request.signal?.removeEventListener("abort", abort);
      };

      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");

      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
        request.onStdout?.(chunk);
      });
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
        request.onStderr?.(chunk);
      });

      child.on("error", (error: NodeJS.ErrnoException) => {
        if (request.signal?.aborted === true || error.name === "AbortError") {
          reject(new InterruptedError());
          return;
        }
        reject(
          new InputError(
            "process-start",
            `Could not start ${request.command}: ${error.message}`,
            "Check that the executable is installed and on PATH.",
          ),
        );
      });

      child.on("close", (code: number | null, signal: NodeJS.Signals | null) => {
        if (request.signal?.aborted === true) {
          reject(new InterruptedError());
          return;
        }
        if (timedOut) {
          finish({ exitCode: 124, stdout, stderr, timedOut: true });
          return;
        }
        if (code === null) {
          reject(
            new InputError(
              "process-signal",
              `${request.command} ended after signal ${signal ?? "unknown"}`,
            ),
          );
          return;
        }
        finish({ exitCode: code, stdout, stderr, timedOut: false });
      });

      if (request.input !== undefined) child.stdin.end(request.input, "utf8");
      else child.stdin.end();
    });
  }

  private spawnChild(request: ProcessRequest): ChildProcessWithoutNullStreams {
    return spawn(request.command, [...request.args], {
      cwd: request.cwd,
      env: request.envOverrides === undefined
        ? (request.env ?? process.env)
        : { ...(request.env ?? process.env), ...request.envOverrides },
      shell: false,
      detached: request.isolateProcessGroup === true && process.platform !== "win32",
      stdio: ["pipe", "pipe", "pipe"],
    });
  }

  private signalChild(child: ChildProcessWithoutNullStreams, request: ProcessRequest, signal: ProcessSignal): void {
    if (request.isolateProcessGroup === true && process.platform !== "win32" && child.pid !== undefined) {
      try { process.kill(-child.pid, signal as NodeJS.Signals); return; } catch { /* process group already gone */ }
    }
    child.kill(signal as NodeJS.Signals);
  }
}

export function isAbort(error: unknown): boolean {
  return isAbortError(error);
}
