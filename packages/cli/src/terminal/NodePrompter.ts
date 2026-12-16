import { createInterface } from "node:readline/promises";
import type { Readable, Writable } from "node:stream";

import type { PromptPort } from "../commands/prompt.js";

/** Readline-based prompt adapter for a direct terminal invocation only. */
export class NodePrompter implements PromptPort {
  constructor(
    private readonly input: Readable = process.stdin,
    private readonly output: Writable = process.stdout,
    private readonly signal?: AbortSignal,
  ) {}

  async ask(question: string): Promise<string | null> {
    if (this.signal?.aborted === true) return null;
    const rl = createInterface({ input: this.input, output: this.output, terminal: true });
    const onAbort = (): void => {
      rl.close();
    };
    this.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      return await new Promise<string | null>((resolve) => {
        let settled = false;
        const finish = (value: string | null): void => {
          if (settled) return;
          settled = true;
          resolve(value);
        };
        rl.once("close", () => finish(null));
        const pending = this.signal === undefined
          ? rl.question(question)
          : rl.question(question, { signal: this.signal });
        pending.then((answer) => finish(answer), () => finish(null));
      });
    } finally {
      this.signal?.removeEventListener("abort", onAbort);
      rl.close();
    }
  }
}
