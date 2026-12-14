/**
 * Terminal colour. Colour is only ever decoration: every word that carries
 * meaning is also written in plain text, so output stays readable and
 * greppable when colour is off.
 *
 * Colour is on when the stream is a TTY, unless:
 * - `NO_COLOR` is set to a non-empty value (https://no-color.org),
 * - `TERM` is `dumb`,
 * - the user passed `--no-color`.
 * `FORCE_COLOR` set to anything other than `0` or `false` turns it on for
 * non-TTY streams (for example a pager that understands ANSI codes).
 */
export interface ColorDecision {
  isTTY: boolean;
  env: NodeJS.ProcessEnv;
  flag?: boolean | undefined;
}

export function colorEnabled({ isTTY, env, flag }: ColorDecision): boolean {
  if (flag !== undefined) return flag;
  const noColor = env.NO_COLOR;
  if (noColor !== undefined && noColor !== "") return false;
  const force = env.FORCE_COLOR;
  if (force !== undefined) return force !== "0" && force.toLowerCase() !== "false";
  if (env.TERM === "dumb") return false;
  return isTTY;
}

type Paint = (text: string) => string;

const CODES = {
  bold: [1, 22],
  dim: [2, 22],
  italic: [3, 23],
  underline: [4, 24],
  red: [31, 39],
  green: [32, 39],
  yellow: [33, 39],
  blue: [34, 39],
  magenta: [35, 39],
  cyan: [36, 39],
  gray: [90, 39],
} as const;

type CodeName = keyof typeof CODES;

export class Style {
  readonly bold: Paint;
  readonly dim: Paint;
  readonly italic: Paint;
  readonly underline: Paint;
  readonly red: Paint;
  readonly green: Paint;
  readonly yellow: Paint;
  readonly blue: Paint;
  readonly magenta: Paint;
  readonly cyan: Paint;
  readonly gray: Paint;

  constructor(readonly enabled: boolean) {
    const make = (name: CodeName): Paint => {
      const [open, close] = CODES[name];
      return enabled ? (text) => `\u001b[${open}m${text}\u001b[${close}m` : (text) => text;
    };
    this.bold = make("bold");
    this.dim = make("dim");
    this.italic = make("italic");
    this.underline = make("underline");
    this.red = make("red");
    this.green = make("green");
    this.yellow = make("yellow");
    this.blue = make("blue");
    this.magenta = make("magenta");
    this.cyan = make("cyan");
    this.gray = make("gray");
  }

  /** Brand accent used for the prompt, headings and skill names. */
  accent(text: string): string {
    return this.bold(this.cyan(text));
  }

  heading(text: string): string {
    return this.bold(text);
  }

  ok(text: string): string {
    return this.green(text);
  }

  fail(text: string): string {
    return this.red(text);
  }

  warn(text: string): string {
    return this.yellow(text);
  }

  muted(text: string): string {
    return this.gray(text);
  }

  /** Status marks keep their meaning without colour: ✓ ✗ ! are distinct shapes. */
  mark(state: "ok" | "fail" | "warn" | "info"): string {
    if (state === "ok") return this.ok("✓");
    if (state === "fail") return this.fail("✗");
    if (state === "warn") return this.warn("!");
    return this.cyan("•");
  }

  /**
   * Colour one line of a check tool's text report by its leading verdict word.
   * Tools print `PASS:`, `FAIL:` or `RESULT:` first and `FAIL`/`WARN`/`INFO`
   * at the start of finding lines; anything else is left as it is.
   */
  verdictLine(line: string): string {
    if (!this.enabled) return line;
    const trimmed = line.trimStart();
    if (/^PASS\b/.test(trimmed)) return this.bold(this.green(line));
    if (/^FAIL\b/.test(trimmed)) return trimmed === line ? this.bold(this.red(line)) : this.red(line);
    if (/^RESULT\b/.test(trimmed)) return this.bold(this.cyan(line));
    if (/^(WARN|WARNING)\b/.test(trimmed)) return this.yellow(line);
    if (/^(INFO|NOTE)\b/.test(trimmed)) return this.gray(line);
    return line;
  }
}

/** Remove ANSI escape sequences, for width calculations and tests. */
export function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
}

export const PLAIN = new Style(false);

/**
 * Buffers streamed text and colours complete lines. Used for child-process
 * output so a verdict split across two chunks is still coloured correctly.
 */
export class LineStyler {
  private pending = "";

  constructor(
    private readonly style: Style,
    private readonly write: (text: string) => void,
  ) {}

  push(chunk: string): void {
    if (!this.style.enabled) {
      this.write(chunk);
      return;
    }
    this.pending += chunk;
    let newline = this.pending.indexOf("\n");
    while (newline >= 0) {
      const line = this.pending.slice(0, newline);
      this.write(`${this.style.verdictLine(line)}\n`);
      this.pending = this.pending.slice(newline + 1);
      newline = this.pending.indexOf("\n");
    }
  }

  flush(): void {
    if (this.pending !== "") {
      this.write(this.style.verdictLine(this.pending));
      this.pending = "";
    }
  }
}
