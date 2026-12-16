export interface Environment {
  get(name: string): string | undefined;
  cwd(): string;
  home(): string;
  /** Host platform identifier (for example win32 or darwin) when the host exposes it. */
  platform?(): string;
}
