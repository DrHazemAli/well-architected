import type { Command, CommandExecution } from "./types.js";

/**
 * The interactive shell handles `exit`, `quit` and Ctrl+D itself. Registering
 * the same name here keeps `wa exit` working from scripts and lists it in
 * `wa --help`, so the prompt and the direct command share one vocabulary.
 */
export class ExitCommand implements Command {
  readonly path = ["exit"] as const;
  readonly summary = "Leave the prompt. /quit and Ctrl+D do the same.";
  readonly usage = "wa exit";
  readonly flags = [] as const;

  async run(_argv: readonly string[], _execution: CommandExecution): Promise<number> {
    return 0;
  }
}
