import { colorEnabled, Style } from "../commands/style.js";
import type { ConsoleOutputOptions, OutputWriter } from "../commands/output.js";

function isTTY(stream: NodeJS.WritableStream): boolean {
  return Boolean((stream as { isTTY?: boolean }).isTTY);
}

export class ConsoleOutput implements OutputWriter {
  readonly style: Style;
  readonly errorStyle: Style;

  constructor(
    readonly stdout: NodeJS.WritableStream = process.stdout,
    readonly stderr: NodeJS.WritableStream = process.stderr,
    readonly interactive: boolean = Boolean(process.stdout.isTTY && process.stderr.isTTY),
    options: ConsoleOutputOptions = {},
  ) {
    const env = options.env ?? process.env;
    this.style = new Style(colorEnabled({ isTTY: isTTY(stdout), env, flag: options.color }));
    this.errorStyle = new Style(colorEnabled({ isTTY: isTTY(stderr), env, flag: options.color }));
  }

  write(text: string): void {
    this.stdout.write(text);
  }

  writeLine(text = ""): void {
    this.stdout.write(`${text}\n`);
  }

  diagnostic(text: string): void {
    this.stderr.write(`${text}\n`);
  }

  json(value: unknown): void {
    this.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  }
}
