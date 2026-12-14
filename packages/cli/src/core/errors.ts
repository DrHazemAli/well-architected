export const ExitCode = {
  success: 0,
  failure: 1,
  invalid: 2,
  interrupted: 130,
} as const;

export type ExitCodeValue = (typeof ExitCode)[keyof typeof ExitCode];

/** An expected failure. The top-level dispatcher turns it into a diagnostic and exit code. */
export class CliError extends Error {
  readonly exitCode: ExitCodeValue;
  readonly code: string;
  readonly hint?: string;

  constructor(code: string, message: string, exitCode: ExitCodeValue, hint?: string) {
    super(message);
    this.name = "CliError";
    this.code = code;
    this.exitCode = exitCode;
    if (hint !== undefined) this.hint = hint;
  }
}

export class UsageError extends CliError {
  constructor(message: string, hint?: string) {
    super("usage", message, ExitCode.invalid, hint);
    this.name = "UsageError";
  }
}

export class InputError extends CliError {
  constructor(code: string, message: string, hint?: string) {
    super(code, message, ExitCode.invalid, hint);
    this.name = "InputError";
  }
}

export class CheckFailure extends CliError {
  constructor(code: string, message: string, hint?: string) {
    super(code, message, ExitCode.failure, hint);
    this.name = "CheckFailure";
  }
}

export class InterruptedError extends CliError {
  constructor(message = "Command interrupted") {
    super("interrupted", message, ExitCode.interrupted);
    this.name = "InterruptedError";
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "AbortError" || error.message === "This operation was aborted")
  );
}

export function asCliError(error: unknown): CliError {
  if (error instanceof CliError) return error;
  if (isAbortError(error)) return new InterruptedError();
  if (error instanceof Error) {
    return new CliError("internal", error.message, ExitCode.failure);
  }
  return new CliError("internal", String(error), ExitCode.failure);
}
