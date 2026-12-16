import { createInterface, type Interface } from "node:readline";
import type { Readable } from "node:stream";

import type { OutputWriter } from "../commands/output.js";
import { errorStyleOf, styleOf } from "../commands/output.js";
import { asCliError } from "@well-architected/core";
import type { PromptPort } from "../commands/prompt.js";
import type { Style } from "../commands/style.js";
import type { CommandRegistry } from "../commands/CommandRegistry.js";
import {
  categoryCounts,
  findSkill,
  type RoutingResult,
  type SkillCatalog,
  type SkillRecord,
} from "@well-architected/core";
import { splitCommandLine } from "./args.js";
import { readPickAnswer, renderPick, type PickItem } from "./Picker.js";
import { NO_MOTION_ENV, Progress } from "../commands/progress.js";

export interface ShellHost {
  registry: CommandRegistry;
  help(): string;
  run(argv: readonly string[], signal: AbortSignal, prompt?: PromptPort): Promise<number>;
  cwd: string;
  version: string;
  catalog(): Promise<SkillCatalog>;
  route(query: string, catalog: SkillCatalog): RoutingResult;
}

/** Commands that stream their own output; a spinner would interleave with it. */
const STREAMING_COMMANDS = new Set(["delegate", "mcp", "check", "create"]);

interface BuiltIn {
  name: string;
  args: string;
  summary: string;
}

/** Prompt-only commands. Every other slash command is a `wa` command. */
export const BUILT_INS: readonly BuiltIn[] = [
  { name: "help", args: "", summary: "Show prompt commands and wa commands" },
  { name: "skills", args: "[words]", summary: "Pick a skill from the catalogue, optionally filtered" },
  { name: "categories", args: "", summary: "Pick a category, then a skill in it" },
  { name: "show", args: "<skill|number>", summary: "Show a skill and the checks it ships" },
  { name: "check", args: "[skill] [check] [args]", summary: "Run a skill's check; asks for anything missing" },
  { name: "clear", args: "", summary: "Clear the screen" },
  { name: "exit", args: "", summary: "Leave (also /quit or Ctrl+D)" },
];

const BUILT_IN_NAMES = new Set([...BUILT_INS.map((entry) => entry.name), "quit"]);

/**
 * Interactive prompt. The shell owns no domain logic: it turns slash commands
 * into argv, sends free text to skill routing, offers numbered pickers for
 * skills, categories and checks, and keeps one AbortController per running
 * command so Ctrl+C cancels that command instead of the process.
 *
 * Readline stays attached while a command runs. Pausing it would also stop
 * Ctrl+C from reaching the interface, which is the one key we must observe.
 */
export class Shell {
  private readonly input: Readable;
  private readonly style: Style;
  private readonly errorStyle: Style;
  private active: AbortController | null = null;
  private busy = false;
  private closed = false;
  private catalog: SkillCatalog | null = null;
  /** Skill names from the last numbered list, so a bare number opens one. */
  private recent: string[] = [];
  private rl: Interface | null = null;

  constructor(
    private readonly host: ShellHost,
    private readonly output: OutputWriter,
    input: Readable = process.stdin,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {
    this.input = input;
    this.style = styleOf(output);
    this.errorStyle = errorStyleOf(output);
  }

  async run(): Promise<number> {
    try {
      this.catalog = await this.host.catalog();
    } catch (error) {
      this.output.diagnostic(this.errorStyle.warn(`Skill catalogue unavailable: ${asCliError(error).message}`));
    }

    const rl = createInterface({
      input: this.input,
      output: this.output.stdout as NodeJS.WritableStream,
      terminal: true,
      historySize: 200,
      completer: (line: string): [string[], string] => this.complete(line),
    });
    this.rl = rl;

    rl.setPrompt(this.prompt());
    rl.on("SIGINT", () => {
      if (this.active !== null) {
        this.active.abort();
        this.output.writeLine();
        return;
      }
      this.output.writeLine();
      this.output.writeLine(this.style.muted("Type /exit to leave, or /help for commands."));
      rl.prompt();
    });
    rl.on("line", (line: string) => {
      void this.onLine(line, rl);
    });

    const closed = new Promise<void>((resolve) => {
      rl.on("close", () => {
        this.closed = true;
        this.active?.abort();
        resolve();
      });
    });

    this.banner();
    rl.prompt();
    await closed;
    return 0;
  }

  private prompt(): string {
    return `${this.style.accent("wa")} ${this.style.cyan("›")} `;
  }

  private banner(): void {
    const s = this.style;
    const lines: string[] = [];
    lines.push(`${s.accent("◆ well-architected")} ${s.muted(`wa ${this.host.version}`)}`);
    if (this.catalog !== null) {
      const skills = this.catalog.skills.length;
      const checks = this.catalog.skills.reduce((sum, skill) => sum + skill.checks.length, 0);
      const categories = categoryCounts(this.catalog).length;
      lines.push(s.muted(`  ${skills} skills · ${checks} checks · ${categories} categories`));
    }
    lines.push(s.muted(`  ${this.host.cwd}`));
    lines.push("");
    lines.push(`  Describe a task to find skills, or type ${s.bold("/")} and press Tab for commands.`);
    lines.push(s.muted("  /skills · /check · /help · Ctrl+C cancels · Ctrl+D exits"));
    lines.push("");
    for (const line of lines) this.output.writeLine(line);
  }

  private async onLine(raw: string, rl: Interface): Promise<void> {
    if (this.busy) {
      this.output.writeLine(this.style.muted("A command is still running. Press Ctrl+C to cancel it."));
      return;
    }
    const line = raw.trim();
    if (line === "") {
      rl.prompt();
      return;
    }

    this.busy = true;
    try {
      await this.handle(line, rl);
    } catch (error) {
      this.report(error);
    } finally {
      this.busy = false;
      this.active = null;
      if (!this.closed) rl.prompt();
    }
  }

  private async handle(line: string, rl: Interface): Promise<void> {
    if (line === "exit" || line === "quit") {
      this.close(rl);
      return;
    }
    if (line === "help" || line === "?") {
      this.printHelp();
      return;
    }
    if (/^\d+$/.test(line) && this.recent.length > 0) {
      const name = this.recent[Number(line) - 1];
      if (name === undefined) {
        this.output.writeLine(this.style.warn(`Pick a number from 1 to ${this.recent.length}.`));
        return;
      }
      await this.dispatch(["skills", "show", name]);
      return;
    }
    if (!line.startsWith("/")) {
      this.routeTask(line);
      return;
    }

    const argv = splitCommandLine(line.slice(1));
    const [name, ...args] = argv;
    if (name === undefined) {
      this.printHelp();
      return;
    }
    if (BUILT_IN_NAMES.has(name)) {
      await this.builtIn(name, args, rl);
      return;
    }
    if (this.host.registry.match(argv) === null && !this.host.registry.hasPrefix(argv)) {
      this.output.writeLine(this.style.warn(`Unknown command "/${name}". Type /help.`));
      return;
    }
    await this.dispatch(argv);
  }

  private async builtIn(name: string, args: string[], rl: Interface): Promise<void> {
    switch (name) {
      case "exit":
      case "quit":
        this.close(rl);
        return;
      case "help":
        this.printHelp();
        return;
      case "clear":
        this.output.write("\u001b[2J\u001b[H");
        return;
      case "skills":
        await this.pickSkill(args.join(" "));
        return;
      case "categories":
        await this.pickCategory();
        return;
      case "show": {
        const target = args.join(" ").trim();
        if (target === "") {
          await this.pickSkill("");
          return;
        }
        const recentName = /^\d+$/.test(target) ? this.recent[Number(target) - 1] : undefined;
        await this.dispatch(["skills", "show", recentName ?? target]);
        return;
      }
      case "check":
        await this.runCheck(args);
        return;
      default:
        return;
    }
  }

  private close(rl: Interface): void {
    this.closed = true;
    rl.close();
  }

  private printHelp(): void {
    const s = this.style;
    this.output.writeLine(s.heading("Prompt commands"));
    const width = Math.max(...BUILT_INS.map((entry) => `/${entry.name} ${entry.args}`.trimEnd().length));
    for (const entry of BUILT_INS) {
      const left = `/${entry.name} ${entry.args}`.trimEnd();
      this.output.writeLine(`  ${s.accent(left.padEnd(width))}  ${entry.summary}`);
    }
    this.output.writeLine("");
    this.output.writeLine(s.heading("wa commands"));
    const commands = this.host.registry.commands;
    const commandWidth = Math.max(...commands.map((command) => command.path.join(" ").length + 1));
    for (const command of commands) {
      this.output.writeLine(`  ${s.accent(`/${command.path.join(" ")}`.padEnd(commandWidth))}  ${command.summary}`);
    }
    this.output.writeLine("");
    this.output.writeLine(s.muted("Plain text routes to skills. A number opens that row from the last list."));
    this.output.writeLine(s.muted("Add --help to any /command for its options."));
  }

  /** Free text: rank skills and remember the list so a number can open one. */
  private routeTask(query: string): void {
    const s = this.style;
    if (this.catalog === null) {
      this.output.writeLine(s.warn("The skill catalogue is not available."));
      return;
    }
    const result = this.host.route(query, this.catalog);
    if (result.candidates.length === 0) {
      this.output.writeLine(`No skills matched. Try other words, or ${s.bold("/skills")} to browse.`);
      this.recent = [];
      return;
    }
    const heading = result.status === "matched"
      ? `${s.mark("ok")} Best match`
      : result.status === "ambiguous"
        ? `${s.mark("warn")} Several skills fit`
        : `${s.mark("info")} Possible matches`;
    this.output.writeLine(s.heading(heading));
    const width = Math.max(...result.candidates.map((match) => match.skill.name.length));
    const catWidth = Math.max(...result.candidates.map((match) => match.skill.category.length));
    result.candidates.forEach((match, index) => {
      const checks = match.skill.checks.length === 0
        ? ""
        : s.green(`  ${match.skill.checks.length} check${match.skill.checks.length === 1 ? "" : "s"}`);
      this.output.writeLine(
        `  ${s.bold(String(index + 1))}  ${s.accent(match.skill.name.padEnd(width))}  ${s.muted(match.skill.category.padEnd(catWidth))}${checks}`,
      );
    });
    this.recent = result.candidates.map((match) => match.skill.name);
    this.output.writeLine(s.muted("Type a number to open a skill, or /check <skill> to run its check."));
  }

  private skillItems(skills: readonly SkillRecord[]): PickItem<string>[] {
    return skills.map((skill) => ({
      label: skill.name,
      detail: skill.checks.length === 0 ? skill.category : `${skill.category} · ${skill.checks.length} check${skill.checks.length === 1 ? "" : "s"}`,
      value: skill.name,
    }));
  }

  private async pickSkill(filter: string, only?: readonly SkillRecord[]): Promise<void> {
    if (this.catalog === null) {
      this.output.writeLine(this.style.warn("The skill catalogue is not available."));
      return;
    }
    const pool = only ?? this.catalog.skills;
    const sorted = [...pool].sort((left, right) => left.name.localeCompare(right.name));
    const name = await this.pick("Skills", this.skillItems(sorted), filter);
    if (name === undefined) return;
    await this.dispatch(["skills", "show", name]);
  }

  private async pickCategory(): Promise<void> {
    if (this.catalog === null) {
      this.output.writeLine(this.style.warn("The skill catalogue is not available."));
      return;
    }
    const catalog = this.catalog;
    const items = categoryCounts(catalog).map((entry) => ({
      label: entry.category,
      detail: `${entry.count} skill${entry.count === 1 ? "" : "s"}`,
      value: entry.category,
    }));
    const category = await this.pick("Categories", items, "");
    if (category === undefined) return;
    await this.pickSkill("", catalog.skills.filter((skill) => skill.category === category));
  }

  /** `/check [skill] [check] [args...]`: ask for whatever was not given. */
  private async runCheck(args: string[]): Promise<void> {
    if (this.catalog === null) {
      this.output.writeLine(this.style.warn("The skill catalogue is not available."));
      return;
    }
    const s = this.style;
    const [givenSkill, checkId, ...rest] = args;
    let toolArgs = rest;
    let skillName = givenSkill;
    if (skillName !== undefined && /^\d+$/.test(skillName)) skillName = this.recent[Number(skillName) - 1] ?? skillName;

    let skill = skillName === undefined ? undefined : findSkill(this.catalog, skillName);
    if (skillName !== undefined && skill === undefined) {
      this.output.writeLine(s.warn(`No skill named "${skillName}".`));
      return;
    }
    if (skill === undefined) {
      const withChecks = this.catalog.skills
        .filter((candidate) => candidate.checks.length > 0)
        .sort((left, right) => left.name.localeCompare(right.name));
      const picked = await this.pick("Skills with checks", this.skillItems(withChecks), "");
      if (picked === undefined) return;
      skill = findSkill(this.catalog, picked);
      if (skill === undefined) return;
    }
    if (skill.checks.length === 0) {
      this.output.writeLine(s.warn(`${skill.name} ships no checks.`));
      return;
    }

    let check = checkId === undefined ? undefined : skill.checks.find((candidate) => candidate.id === checkId);
    if (checkId !== undefined && check === undefined) {
      this.output.writeLine(s.warn(`${skill.name} has no check "${checkId}". Available: ${skill.checks.map((c) => c.id).join(", ")}`));
      return;
    }
    if (check === undefined) {
      if (skill.checks.length === 1) {
        check = skill.checks[0];
      } else {
        const items = skill.checks.map((candidate) => ({ label: candidate.id, detail: candidate.summary, value: candidate.id }));
        const picked = await this.pick(`Checks in ${skill.name}`, items, "");
        if (picked === undefined) return;
        check = skill.checks.find((candidate) => candidate.id === picked);
      }
    }
    if (check === undefined) return;

    if (checkId === undefined && toolArgs.length === 0) {
      this.output.writeLine(`${s.accent(check.id)}  ${check.summary}`);
      this.output.writeLine(s.muted(`usage: ${check.usage}`));
      const answer = await this.ask(`${s.cyan("arguments")} ${s.muted("(Enter for --help)")} › `);
      if (answer === null) return;
      toolArgs = answer.trim() === "" ? ["--help"] : splitCommandLine(answer);
    }

    const code = await this.dispatch(["check", "run", skill.name, check.id, "--", ...toolArgs]);
    if (code === 0) this.output.writeLine(s.ok(`${s.mark("ok")} ${check.id} passed`));
    else if (code === 1) this.output.writeLine(s.fail(`${s.mark("fail")} ${check.id} failed`));
    else if (code === 2) this.output.writeLine(s.warn(`${s.mark("warn")} ${check.id} rejected the input (exit 2)`));
  }

  /** Numbered picker: a number picks, words filter, Enter cancels. */
  private async pick<T>(title: string, items: readonly PickItem<T>[], initialFilter: string): Promise<T | undefined> {
    let filter = initialFilter;
    for (;;) {
      const page = renderPick(title, items, filter, this.style);
      for (const line of page.lines) this.output.writeLine(line);
      if (page.matches.length === 1 && filter !== "") {
        const only = page.matches[0];
        if (only !== undefined) return only.value;
      }
      const answer = await this.ask(`${this.style.cyan("pick")} ${this.style.muted("(number, words to filter, Enter to cancel)")} › `);
      if (answer === null) return undefined;
      const parsed = readPickAnswer(answer, page.matches.length);
      if (parsed.kind === "cancel") return undefined;
      if (parsed.kind === "pick") return page.matches[parsed.index]?.value;
      if (parsed.kind === "out-of-range") {
        this.output.writeLine(this.style.warn(`Pick a number from 1 to ${parsed.max}.`));
        continue;
      }
      filter = parsed.text;
    }
  }

  /** One answer from the user, or null when the prompt was cancelled or closed. */
  private ask(question: string): Promise<string | null> {
    const rl = this.rl;
    if (rl === null || this.closed) return Promise.resolve(null);
    const controller = new AbortController();
    this.active = controller;
    return new Promise<string | null>((resolve) => {
      let done = false;
      const finish = (value: string | null): void => {
        if (done) return;
        done = true;
        if (this.active === controller) this.active = null;
        resolve(value);
      };
      controller.signal.addEventListener("abort", () => finish(null), { once: true });
      rl.question(question, { signal: controller.signal }, (answer) => finish(answer));
    });
  }

  private async dispatch(argv: readonly string[]): Promise<number> {
    const controller = new AbortController();
    this.active = controller;
    const head = argv[0] ?? "";
    const progress = STREAMING_COMMANDS.has(head)
      ? null
      : new Progress(this.output, `wa ${argv.slice(0, 2).join(" ")}`, { noMotion: this.env[NO_MOTION_ENV] === "1" });
    progress?.start();
    try {
      const prompt: PromptPort = { ask: (question) => this.ask(question) };
      const code = await this.host.run(argv, controller.signal, prompt);
      progress?.stop();
      if (code === 130) this.output.diagnostic(this.errorStyle.warn("Interrupted."));
      else if (code !== 0 && head !== "check") this.output.diagnostic(this.errorStyle.fail(`Exited with code ${code}.`));
      return code;
    } catch (error) {
      progress?.stop();
      return this.report(error);
    } finally {
      if (this.active === controller) this.active = null;
    }
  }

  private report(error: unknown): number {
    const failure = asCliError(error);
    if (failure.exitCode === 130) {
      this.output.diagnostic(this.errorStyle.warn("Interrupted."));
    } else {
      this.output.diagnostic(`${this.errorStyle.fail("wa:")} ${failure.message}`);
      if (failure.hint !== undefined) this.output.diagnostic(this.errorStyle.muted(`Hint: ${failure.hint}`));
    }
    return failure.exitCode;
  }

  /** Tab completion for slash commands, skill names, check ids and flags. */
  complete(line: string): [string[], string] {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith("/")) return [[], line];
    const body = trimmed.slice(1);
    const tokens = splitCommandLine(body);
    if (/\s$/.test(body) || tokens.length === 0) tokens.push("");
    const current = tokens[tokens.length - 1] ?? "";
    const before = tokens.slice(0, -1);
    const prefix = `/${before.join(" ")}${before.length > 0 ? " " : ""}`;
    const done = (hits: readonly string[]): [string[], string] => [hits.map((hit) => `${prefix}${hit}`), trimmed];

    if (tokens.length === 1) {
      const names = new Set<string>();
      for (const entry of BUILT_INS) names.add(entry.name);
      for (const command of this.host.registry.commands) {
        const head = command.path[0];
        if (head !== undefined) names.add(head);
      }
      return done([...names].filter((name) => name.startsWith(current)).sort());
    }

    const [head, second] = tokens;
    const catalog = this.catalog ?? { schemaVersion: 1, skills: [] };
    const skillNames = (onlyWithChecks: boolean): string[] =>
      catalog.skills
        .filter((skill) => !onlyWithChecks || skill.checks.length > 0)
        .map((skill) => skill.name)
        .filter((name) => name.startsWith(current))
        .sort();
    const checkIds = (skillName: string | undefined): string[] =>
      (skillName === undefined ? undefined : findSkill(catalog, skillName))?.checks
        .map((check) => check.id)
        .filter((id) => id.startsWith(current)) ?? [];

    if (head === "show" && tokens.length === 2) return done(skillNames(false));
    if (head === "check") {
      if (tokens.length === 2) {
        return done([...["list", "run"].filter((name) => name.startsWith(current)), ...skillNames(true)]);
      }
      if (second === "run") {
        if (tokens.length === 3) return done(skillNames(true));
        if (tokens.length === 4) return done(checkIds(tokens[2]));
      } else if (second !== "list" && tokens.length === 3) {
        return done(checkIds(second));
      }
    }
    if (head === "skills") {
      if (tokens.length === 2) {
        const subcommands = this.host.registry.commands
          .filter((command) => command.path[0] === "skills")
          .map((command) => command.path[1] ?? "")
          .filter((name) => name !== "" && name.startsWith(current));
        return done([...new Set(subcommands)].sort());
      }
      if (second === "show" && tokens.length === 3) return done(skillNames(false));
      if (before[before.length - 1] === "--category") {
        return done(categoryCounts(catalog).map((entry) => entry.category).filter((name) => name.startsWith(current)));
      }
    }
    if (current.startsWith("-")) {
      const match = this.host.registry.match(before);
      if (match !== null) {
        return done(
          match.command.flags
            .map((flag) => `--${flag.name}`)
            .filter((flag) => flag.startsWith(current))
            .sort(),
        );
      }
    }
    if (this.host.registry.match(before) === null) {
      const prefixText = [...before, current].join(" ");
      const paths = this.host.registry.commands
        .map((command) => command.path.join(" "))
        .filter((path) => path.startsWith(prefixText))
        .map((path) => path.split(" ")[before.length] ?? "")
        .filter((word) => word !== "");
      return done([...new Set(paths)].sort());
    }
    return done([]);
  }
}
