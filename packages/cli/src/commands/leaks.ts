import { join, resolve } from "node:path";

import { InputError, resolveRepoRootOrCwd, resolveSkillCheck, runSkillCheckScript } from "@well-architected/core";
import { parseOptions, type FlagSpec } from "./options.js";
import type { SkillRepository } from "@well-architected/core";
import type { GitRepository } from "@well-architected/core";
import type { ProcessRunner } from "@well-architected/core";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG } from "./types.js";

const DEFAULT_MANIFEST = ".well-architected/internal-leaks.yaml";

function leaksTemplate(): string {
  return `# .well-architected/internal-leaks.yaml
# Project-scoped internal material. See docs/cli/leaks.md.
version: 1

# Internal paths and folders. Matched in build outputs, responses, logs and source maps.
paths:
  - "src/internal/**"
  - "docs/private/**"

# Internal object keys and log fields.
keys:
  - internal_cost
  - _debug

# Internal literal values. Minimum four characters.
values:
  - "payments.internal"
  - "proj-orion"

# Named regex patterns for families of internal values.
patterns:
  - rule: internal-hostname
    regex: '\\b[a-z0-9.-]+\\.(?:internal|corp|intranet)\\b'
    description: "internal hostname"

# Reviewed exceptions. Every entry needs a reason.
allow: []
`;
}

function resolveManifestPath(execution: CommandExecution, repo: string, configured: string | undefined): string {
  if (configured !== undefined) return resolve(execution.cwd, configured);
  return join(repo, DEFAULT_MANIFEST);
}

export class LeaksInitCommand implements Command {
  readonly path = ["leaks", "init"] as const;
  readonly summary = "Write an internal-leak manifest template.";
  readonly usage = "wa leaks init [--output FILE] [--force] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    { name: "output", type: "string", description: "Write the manifest to this path instead", valueName: "file" },
    { name: "force", type: "boolean", description: "Replace an existing file" },
  ];

  constructor(private readonly git: GitRepository) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, allowPositionals: false });
    const repo = await resolveRepoRootOrCwd(this.git, execution.cwd, execution.signal);
    const output = options.string("output");
    const target = output === undefined ? join(repo, DEFAULT_MANIFEST) : resolve(execution.cwd, output);
    if (!options.boolean("force") && await execution.files.exists(target)) {
      throw new InputError(
        "leaks-manifest-exists",
        `Refusing to replace ${target}`,
        "Pass --force to replace it.",
      );
    }
    await execution.files.writeTextAtomic(target, leaksTemplate());
    if (options.boolean("json")) {
      execution.output.json({ schema_version: 1, tool: "leaks-init", ok: true, path: target });
    } else {
      execution.output.writeLine(`Wrote ${target}`);
    }
    return 0;
  }
}

export class LeaksScanCommand implements Command {
  readonly path = ["leaks", "scan"] as const;
  readonly summary = "Scan outputs, responses and logs for project-scoped internal material.";
  readonly usage = "wa leaks scan <path...> [--manifest FILE] [--max-findings N] [--exclude GLOB]... [--python PATH] [--json]";
  readonly flags: readonly FlagSpec[] = [
    JSON_FLAG,
    { name: "manifest", type: "string", description: "Manifest file (default: .well-architected/internal-leaks.yaml)", valueName: "file" },
    { name: "max-findings", type: "number", description: "Fail when findings exceed this number", valueName: "N", default: 0 },
    { name: "exclude", type: "list", description: "Glob to exclude from the scan; repeatable", valueName: "glob" },
    { name: "python", type: "string", description: "Python interpreter (default: WA_PYTHON, then python3)", valueName: "path" },
  ];

  constructor(
    private readonly repository: SkillRepository,
    private readonly git: GitRepository,
    private readonly runner: ProcessRunner,
  ) {}

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 1 });
    const repo = await resolveRepoRootOrCwd(this.git, execution.cwd, execution.signal);
    const manifestPath = resolveManifestPath(execution, repo, options.string("manifest"));
    if (!await execution.files.exists(manifestPath)) {
      throw new InputError(
        "leaks-manifest-missing",
        `No internal-leak manifest at ${manifestPath}`,
        "Run wa leaks init to write one, or pass --manifest FILE.",
      );
    }
    const catalog = await this.repository.load();
    const { check } = resolveSkillCheck(catalog, "internal-leak-scan", "internal-leak-scan");
    const maxFindings = options.number("max-findings") ?? 0;
    if (maxFindings < 0) throw new InputError("invalid-max-findings", "--max-findings must be >= 0");
    const toolArgs = [
      "scan",
      "--manifest", manifestPath,
      "--max-findings", String(maxFindings),
      ...options.list("exclude").flatMap((glob) => ["--exclude", glob]),
      ...(options.boolean("json") ? ["--json"] : []),
      ...options.positionals,
    ];
    const result = await runSkillCheckScript({
      check,
      files: execution.files,
      runner: this.runner,
      env: execution.env,
      cwd: execution.cwd,
      args: toolArgs,
      ...(options.string("python") === undefined ? {} : { python: options.string("python")! }),
      signal: execution.signal,
      onStdout: (chunk) => execution.output.write(chunk),
      onStderr: (chunk) => execution.output.stderr.write(chunk),
    });
    return result.exitCode;
  }
}
