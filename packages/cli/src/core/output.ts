import { colorEnabled, PLAIN, Style } from "./style.js";

export interface OutputWriter {
  readonly stdout: NodeJS.WritableStream;
  readonly stderr: NodeJS.WritableStream;
  readonly interactive: boolean;
  /** Colour for stdout. Optional so simple test doubles need not provide it. */
  readonly style?: Style;
  /** Colour for stderr, which can be a TTY while stdout is piped. */
  readonly errorStyle?: Style;
  write(text: string): void;
  writeLine(text?: string): void;
  diagnostic(text: string): void;
  json(value: unknown): void;
}

export interface ConsoleOutputOptions {
  /** `true` for --color, `false` for --no-color, undefined to decide from the stream and env. */
  color?: boolean | undefined;
  env?: NodeJS.ProcessEnv;
}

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

export function styleOf(output: OutputWriter): Style {
  return output.style ?? PLAIN;
}

export function errorStyleOf(output: OutputWriter): Style {
  return output.errorStyle ?? PLAIN;
}
