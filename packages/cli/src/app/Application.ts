import type { CommandExecution } from "../commands/types.js";
import type { PromptPort } from "../core/prompt.js";
import { UsageError } from "../core/errors.js";
import { ConsoleOutput, type OutputWriter } from "../core/output.js";
import type { Readable } from "node:stream";

import { NodeInputReader, type InputReader } from "../infrastructure/process/NodeInputReader.js";
import { SkillRouter } from "../domain/skills/index.js";
import { Shell } from "../terminal/Shell.js";
import { VERSION } from "../version.js";
import type { CompositionRoot } from "./CompositionRoot.js";

export interface ApplicationOptions {
  argv: readonly string[];
  cwd?: string;
  output?: OutputWriter;
  input?: InputReader;
  signal?: AbortSignal;
  /** Keystrokes for the interactive prompt. Defaults to process.stdin. */
  terminal?: Readable;
  env?: NodeJS.ProcessEnv;
}

export interface GlobalFlags {
  /** `true` for --color, `false` for --no-color, undefined when neither was given. */
  color: boolean | undefined;
  rest: string[];
}

/**
 * Leading global flags, read before command dispatch so they work with every
 * command. Only flags before the first command word are taken: anything later
 * (for example tool arguments after `--`) is never touched.
 */
export function splitGlobalFlags(argv: readonly string[]): GlobalFlags {
  let color: boolean | undefined;
  let index = 0;
  for (; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--no-color") color = false;
    else if (token === "--color") color = true;
    else break;
  }
  return { color, rest: argv.slice(index) };
}

export class Application {
  constructor(private readonly root: CompositionRoot) {}

  async run(options: ApplicationOptions): Promise<number> {
    const globals = splitGlobalFlags(options.argv);
    const env = options.env ?? process.env;
    const output = options.output ?? new ConsoleOutput(undefined, undefined, undefined, { color: globals.color, env });
    const input = options.input ?? new NodeInputReader();
    const cwd = options.cwd ?? process.cwd();
    const signal = options.signal ?? new AbortController().signal;
    const argv = globals.rest;

    if (argv.length === 0) {
      if (output.interactive) {
        const router = new SkillRouter();
        return new Shell(
          {
            registry: this.root.registry,
            help: () => this.root.registry.help(output.style),
            cwd,
            version: VERSION,
            catalog: () => this.root.skills.load(),
            route: (query, catalog) => router.route(query, catalog, 8),
            run: (commandArgv, commandSignal, prompt) =>
              this.dispatch(commandArgv, {
                input,
                output,
                cwd,
                signal: commandSignal,
                ...(prompt === undefined ? {} : { prompt }),
              }),
          },
          output,
          options.terminal,
          env,
        ).run();
      }
      output.writeLine(this.root.registry.help(output.style));
      return 0;
    }

    const first = argv[0];
    if (first === "--version" || first === "-v") {
      output.writeLine(VERSION);
      return 0;
    }
    if (first === "--help" || first === "-h") {
      output.writeLine(this.root.registry.help(output.style));
      return 0;
    }

    return this.dispatch(argv, { input, output, cwd, signal });
  }

  private async dispatch(
    argv: readonly string[],
    base: Pick<CommandExecution, "input" | "output" | "signal" | "cwd"> & { prompt?: PromptPort },
  ): Promise<number> {
    const match = this.root.registry.match(argv);
    if (match === null) {
      const wantsHelp = argv[argv.length - 1] === "--help" || argv[argv.length - 1] === "-h";
      if (wantsHelp && this.root.registry.hasPrefix(argv.slice(0, -1))) {
        this.printChildren(argv.slice(0, -1), base.output);
        return 0;
      }
      if (this.root.registry.hasPrefix(argv)) {
        this.printChildren(argv, base.output);
        return 2;
      }
      throw new UsageError(
        `Unknown command "wa ${argv.join(" ")}"`,
        "Run wa --help to see commands.",
      );
    }

    if (match.rest.includes("--help") || match.rest.includes("-h")) {
      base.output.writeLine(this.root.registry.commandHelp(match.command, base.output.style));
      return 0;
    }

    const execution = this.root.execution({
      ...base,
      version: VERSION,
    });
    return match.command.run(match.rest, execution);
  }

  private printChildren(argv: readonly string[], output: OutputWriter): void {
    const prefix = argv.join(" ");
    const children = this.root.registry.commands.filter(
      (command) =>
        command.path.length > argv.length &&
        command.path.slice(0, argv.length).join(" ") === prefix,
    );
    if (children.length === 0) return;
    output.writeLine(`Usage: wa ${prefix} <command>`);
    output.writeLine("Subcommands:");
    for (const command of children) {
      output.writeLine(`  wa ${command.path.join(" ")}  ${command.summary}`);
    }
  }
}
