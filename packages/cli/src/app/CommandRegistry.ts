import type { Command } from "../commands/types.js";
import { formatFlags } from "../core/options.js";
import { PLAIN, type Style } from "../core/style.js";

export interface CommandMatch {
  command: Command;
  rest: string[];
}

/** Ordered command table. Dispatch is by longest exact path prefix, never by substring. */
export class CommandRegistry {
  private readonly sorted: Command[];

  constructor(commands: readonly Command[]) {
    this.sorted = [...commands].sort((left, right) =>
      left.path.join(" ").localeCompare(right.path.join(" ")),
    );
  }

  get commands(): readonly Command[] {
    return this.sorted;
  }

  match(argv: readonly string[]): CommandMatch | null {
    let best: CommandMatch | null = null;
    for (const command of this.sorted) {
      if (command.path.length > argv.length) continue;
      const matches = command.path.every((part, index) => argv[index] === part);
      if (!matches) continue;
      if (best === null || command.path.length > best.command.path.length) {
        best = { command, rest: argv.slice(command.path.length) };
      }
    }
    return best;
  }

  /** True when argv can still name this command after more path segments are typed. */
  hasPrefix(argv: readonly string[]): boolean {
    return this.sorted.some((command) =>
      command.path.length >= argv.length &&
      argv.every((part, index) => command.path[index] === part),
    );
  }

  /** Slash-command completion in the interactive prompt. */
  completeLine(tokens: readonly string[]): string[] {
    if (tokens.length <= 1) {
      const prefix = tokens[0] ?? "";
      const names = new Set<string>();
      for (const command of this.sorted) {
        const head = command.path[0];
        if (head !== undefined && head.startsWith(prefix)) names.add(head);
      }
      return [...names].sort();
    }

    const match = this.match(tokens);
    if (match === null) {
      const prefix = tokens.map((token) => token.toLowerCase()).join(" ");
      return this.sorted
        .map((command) => command.path.join(" "))
        .filter((name) => name.startsWith(prefix))
        .sort();
    }
    const last = tokens[tokens.length - 1] ?? "";
    if (!last.startsWith("-")) return [];
    const flags = match.command.flags
      .filter((flag) => `--${flag.name}`.startsWith(last) || (flag.short !== undefined && `-${flag.short}`.startsWith(last)))
      .map((flag) => `--${flag.name}`);
    return [...new Set(flags)].sort();
  }

  help(style: Style = PLAIN): string {
    const width = Math.max(...this.sorted.map((command) => command.path.join(" ").length));
    const lines = [
      style.accent("Well Architected CLI"),
      "",
      `${style.heading("Usage:")} wa [--no-color] <command> [options]`,
      "Run wa with no arguments in a terminal for the interactive prompt.",
      "",
      style.heading("Commands:"),
    ];
    for (const command of this.sorted) {
      lines.push(`  ${style.cyan(command.path.join(" ").padEnd(width))}  ${command.summary}`);
    }
    lines.push(
      "",
      style.heading("Common options:"),
      "  --json      Write a versioned JSON report on stdout",
      "  --help      Show command help",
      "  --version   Show the version",
      "  --no-color  Plain output (also NO_COLOR=1); put it before the command",
      "",
      style.heading("Examples:"),
      '  wa skills route "Design an OpenAPI REST contract" --json',
      "  wa skills brief resilience-patterns --budget 1200",
      "  wa check run resilience-patterns retry-budget -- chain.yaml",
      '  wa handoff --note "Verify rollback" -o HANDOFF.md',
      '  wa delegate --agent codex "Review the current changes"',
    );
    return lines.join("\n");
  }

  commandHelp(command: Command, style: Style = PLAIN): string {
    const flags = formatFlags(command.flags);
    return [
      `${style.heading("Usage:")} ${command.usage}`,
      "",
      command.summary,
      ...(flags === "" ? [] : ["", style.heading("Options:"), flags]),
    ].join("\n");
  }
}
