import { spawn } from "node:child_process";

import { InputError, InterruptedError, isAbortError } from "../../core/errors.js";

export interface ProcessRequest {
  command: string;
  args: readonly string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  input?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
}

export interface ProcessResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface ProcessRunner {
  run(request: ProcessRequest): Promise<ProcessResult>;
}

/** Spawns without a shell. Callers pass argument vectors, never interpolated strings. */
export class NodeProcessRunner implements ProcessRunner {
  async run(request: ProcessRequest): Promise<ProcessResult> {
    if (request.signal?.aborted === true) throw new InterruptedError();

    return new Promise<ProcessResult>((resolve, reject) => {
      const child = spawn(request.command, [...request.args], {
        cwd: request.cwd,
        env: request.env ?? process.env,
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      });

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
            child.kill("SIGTERM");
            setTimeout(() => child.kill("SIGKILL"), 2_000).unref();
          }, request.timeoutMs);
      timeout?.unref();

      const abort = (): void => {
        if (settled) return;
        // Reject immediately: a cancelled agent may leave a grandchild holding
        // the stdout pipe, and waiting for `close` would hide Ctrl+C for minutes.
        settled = true;
        cleanup();
        reject(new InterruptedError());
        child.kill("SIGTERM");
        // Grandchildren may hold the pipe open; close our ends so the CLI can exit.
        child.stdin.destroy();
        child.stdout.destroy();
        child.stderr.destroy();
        child.unref();
        setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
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
}

export function isAbort(error: unknown): boolean {
  return isAbortError(error);
}
