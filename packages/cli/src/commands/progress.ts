import type { OutputWriter } from "./output.js";

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
export const NO_MOTION_ENV = "WA_NO_MOTION";

export interface ProgressOptions {
  noMotion: boolean;
}

/** Progress is written to stderr so JSON on stdout stays machine-readable. */
export class Progress {
  private timer: NodeJS.Timeout | undefined;
  private frame = 0;
  private started = false;
  private readonly enabled: boolean;
  private readonly animate: boolean;

  constructor(
    private readonly output: OutputWriter,
    private readonly label: string,
    options: ProgressOptions,
  ) {
    this.enabled = output.interactive;
    this.animate = this.enabled && !options.noMotion;
  }

  start(): void {
    if (!this.enabled || this.started) return;
    this.started = true;
    if (!this.animate) {
      this.output.diagnostic(`${this.label}...`);
      return;
    }
    const render = (): void => {
      const frame = FRAMES[this.frame % FRAMES.length] ?? FRAMES[0];
      // Raw write: a trailing newline per frame would turn the spinner into a log.
      this.output.stderr.write(`\r${frame} ${this.label}`);
      this.frame += 1;
    };
    this.timer = setInterval(render, 90);
    this.timer.unref();
  }

  stop(): void {
    if (!this.started) return;
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
    if (this.animate) this.output.stderr.write("\r\u001b[2K");
  }
}
