import { PLAIN, Style } from "./style.js";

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

export function styleOf(output: OutputWriter): Style {
  return output.style ?? PLAIN;
}

export function errorStyleOf(output: OutputWriter): Style {
  return output.errorStyle ?? PLAIN;
}
