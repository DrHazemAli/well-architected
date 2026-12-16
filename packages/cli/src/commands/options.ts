import { UsageError } from "@well-architected/core";

export type FlagType = "boolean" | "string" | "number" | "list";

export interface FlagSpec {
  name: string;
  short?: string;
  type: FlagType;
  description: string;
  valueName?: string;
  choices?: readonly string[];
  default?: string | number | boolean;
}

export type OptionValue = string | number | boolean | string[];

export interface ParseSpec {
  flags: readonly FlagSpec[];
  allowPositionals?: boolean;
  maxPositionals?: number;
  minPositionals?: number;
}

export class ParsedOptions {
  constructor(
    private readonly values: ReadonlyMap<string, OptionValue>,
    readonly positionals: readonly string[],
  ) {}

  has(name: string): boolean {
    return this.values.has(name);
  }

  get(name: string): OptionValue | undefined {
    return this.values.get(name);
  }

  string(name: string): string | undefined {
    const value = this.values.get(name);
    return typeof value === "string" ? value : undefined;
  }

  requiredString(name: string, label = name): string {
    const value = this.string(name);
    if (value === undefined || value.trim() === "") {
      throw new UsageError(`Missing required option --${label}`);
    }
    return value;
  }

  boolean(name: string): boolean {
    return this.values.get(name) === true;
  }

  number(name: string): number | undefined {
    const value = this.values.get(name);
    return typeof value === "number" ? value : undefined;
  }

  list(name: string): readonly string[] {
    const value = this.values.get(name);
    return Array.isArray(value) ? value : [];
  }

  requirePositional(index: number, label: string): string {
    const value = this.positionals[index];
    if (value === undefined || value.trim() === "") {
      throw new UsageError(`Missing required argument ${label}`);
    }
    return value;
  }
}

function findFlag(specs: readonly FlagSpec[], token: string): FlagSpec | undefined {
  if (token.startsWith("--")) {
    const name = token.slice(2);
    return specs.find((flag) => flag.name === name);
  }
  return specs.find((flag) => flag.short !== undefined && `-${flag.short}` === token);
}

function normalise(type: FlagType, raw: string, spec: FlagSpec): OptionValue {
  if (spec.choices !== undefined && !spec.choices.includes(raw)) {
    throw new UsageError(
      `Invalid value "${raw}" for --${spec.name}; expected ${spec.choices.join(", ")}`,
    );
  }
  if (type === "number") {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      throw new UsageError(`Option --${spec.name} expects a number`);
    }
    return parsed;
  }
  return raw;
}

/**
 * Small deterministic parser that accepts `--flag=value` and `--flag value`
 * everywhere in the argument list, including after positionals. Unknown flags
 * fail closed instead of being forwarded accidentally.
 */
export function parseOptions(argv: readonly string[], spec: ParseSpec): ParsedOptions {
  const values = new Map<string, OptionValue>();
  const positionals: string[] = [];
  let endOfOptions = false;

  for (const flag of spec.flags) {
    if (flag.default !== undefined) values.set(flag.name, flag.default);
  }

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) continue;

    if (endOfOptions || token === "-" || !token.startsWith("-")) {
      positionals.push(token);
      continue;
    }
    if (token === "--") {
      endOfOptions = true;
      continue;
    }

    let nameToken = token;
    let inlineValue: string | undefined;
    const equals = token.indexOf("=");
    if (equals > 0) {
      nameToken = token.slice(0, equals);
      inlineValue = token.slice(equals + 1);
    }

    const flag = findFlag(spec.flags, nameToken);
    if (flag === undefined) {
      throw new UsageError(`Unknown option ${nameToken}`, "Run with --help to see accepted options.");
    }

    if (flag.type === "boolean") {
      if (inlineValue !== undefined) {
        if (inlineValue !== "true" && inlineValue !== "false") {
          throw new UsageError(`Option --${flag.name} expects true or false`);
        }
        values.set(flag.name, inlineValue === "true");
      } else {
        values.set(flag.name, true);
      }
      continue;
    }

    let raw = inlineValue;
    if (raw === undefined) {
      const next = argv[index + 1];
      if (next === undefined || (next.startsWith("--") && next !== "-")) {
        throw new UsageError(`Option ${nameToken} expects a value`);
      }
      raw = next;
      index += 1;
    }

    const parsed = normalise(flag.type, raw, flag);
    if (flag.type === "list") {
      const existing = values.get(flag.name);
      const list = Array.isArray(existing) ? existing : [];
      list.push(String(parsed));
      values.set(flag.name, list);
    } else {
      values.set(flag.name, parsed);
    }
  }

  const positionalsAllowed = spec.allowPositionals ?? true;
  if (!positionalsAllowed && positionals.length > 0) {
    throw new UsageError(`Unexpected argument "${positionals[0]}"`);
  }
  if (spec.minPositionals !== undefined && positionals.length < spec.minPositionals) {
    throw new UsageError("Missing required arguments");
  }
  if (spec.maxPositionals !== undefined && positionals.length > spec.maxPositionals) {
    throw new UsageError(`Too many arguments starting at "${positionals[spec.maxPositionals] ?? ""}"`);
  }

  return new ParsedOptions(values, positionals);
}

export function formatFlag(flag: FlagSpec): string {
  const name = flag.short === undefined ? `--${flag.name}` : `-${flag.short}, --${flag.name}`;
  return flag.type === "boolean" ? name : `${name} <${flag.valueName ?? flag.type}>`;
}

export function formatFlags(flags: readonly FlagSpec[]): string {
  if (flags.length === 0) return "";
  const width = Math.max(...flags.map((flag) => formatFlag(flag).length));
  return flags
    .map((flag) => `  ${formatFlag(flag).padEnd(width)}  ${flag.description}`)
    .join("\n");
}
