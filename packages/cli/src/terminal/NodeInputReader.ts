import type { Readable } from "node:stream";

import { InputError } from "@well-architected/core";
import type { InputReader } from "../commands/input.js";

export type { InputReader } from "../commands/input.js";

/** Reads standard input once. Hooks and pipes always terminate; an interactive TTY does not. */
export class NodeInputReader implements InputReader {
  constructor(private readonly stream: Readable = process.stdin) {}

  get isTTY(): boolean {
    return Boolean((this.stream as NodeJS.ReadStream).isTTY);
  }

  async readAll(signal?: AbortSignal): Promise<string> {
    if (signal?.aborted === true) throw new InputError("interrupted", "Input was interrupted");
    if (this.isTTY) {
      throw new InputError(
        "stdin-required",
        "This command expects JSON or text on standard input",
        "Pipe input, or pass a file path instead of -.",
      );
    }
    let result = "";
    const aborted = (): boolean => signal?.aborted === true;
    this.stream.setEncoding("utf8");
    for await (const chunk of this.stream) {
      result += String(chunk);
      if (aborted()) break;
    }
    return result;
  }
}
