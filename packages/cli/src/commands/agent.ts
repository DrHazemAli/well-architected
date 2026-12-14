import { parse as parseYaml } from "yaml";

import { InputError, UsageError } from "../core/errors.js";
import { parseOptions, type FlagSpec } from "../core/options.js";
import { evaluateMetrics, extractMetricResults, parseThresholds } from "../domain/evaluation/index.js";
import { auditEvents, parseTraceEvents } from "../domain/audit/index.js";
import { reviewManifest } from "../domain/review/index.js";
import { readJsonArtifact, readTextArtifact } from "./support.js";
import type { Command, CommandExecution } from "./types.js";
import { JSON_FLAG } from "./types.js";

export class AgentEvaluateCommand implements Command {
  readonly path = ["agent", "evaluate"] as const;
  readonly summary = "Gate metric results against YAML or JSON thresholds.";
  readonly usage = "wa agent evaluate <results.json> <thresholds.yaml> [--json]";
  readonly flags: readonly FlagSpec[] = [JSON_FLAG];

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 2, maxPositionals: 2 });
    const resultsPath = options.requirePositional(0, "<results.json>");
    const thresholdsPath = options.requirePositional(1, "<thresholds.yaml>");

    const results = await readJsonArtifact(
      execution.files,
      execution.input,
      resultsPath,
      execution.cwd,
      execution.signal,
    );
    const thresholdText = await readTextArtifact(
      execution.files,
      execution.input,
      thresholdsPath,
      execution.cwd,
      execution.signal,
    );
    let thresholdInput: unknown;
    try {
      thresholdInput = parseYaml(thresholdText) as unknown;
    } catch {
      throw new InputError("thresholds", `Could not parse thresholds from ${thresholdsPath}`);
    }

    const values = extractMetricResults(results);
    const rules = parseThresholds(thresholdInput);
    const report = evaluateMetrics(values, rules);

    if (options.boolean("json")) {
      execution.output.json({ schema_version: 1, ...report });
    } else {
      execution.output.writeLine(report.pass ? "Evaluation passed." : "Evaluation failed.");
      for (const row of report.metrics) {
        const value = row.value === null ? "missing" : String(row.value);
        execution.output.writeLine(`  ${row.metric}: ${value} — ${row.status} (${row.reason})`);
      }
    }
    return report.pass ? 0 : 1;
  }
}

export class AgentReviewCommand implements Command {
  readonly path = ["agent", "review"] as const;
  readonly summary = "Review an agent manifest for required fields, coverage, and tool approval rules.";
  readonly usage = "wa agent review <agent.json> [--json]";
  readonly flags: readonly FlagSpec[] = [JSON_FLAG];

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 1, maxPositionals: 1 });
    const manifest = await readJsonArtifact(
      execution.files,
      execution.input,
      options.requirePositional(0, "<agent.json>"),
      execution.cwd,
      execution.signal,
    );
    const report = reviewManifest(manifest);

    if (options.boolean("json")) {
      execution.output.json({
        schema_version: 1,
        pass: report.pass,
        findings: report.findings,
      });
    } else {
      execution.output.writeLine(report.pass ? "Manifest review passed." : "Manifest review failed.");
      for (const finding of report.findings) {
        execution.output.writeLine(
          `  ${finding.severity.toUpperCase()} ${finding.code} at ${finding.path}: ${finding.message}`,
        );
      }
    }
    return report.pass ? 0 : 1;
  }
}

export class AgentAuditCommand implements Command {
  readonly path = ["agent", "audit"] as const;
  readonly summary = "Audit JSONL tool events for approvals that precede tool calls.";
  readonly usage = "wa agent audit <agent.json> <trace.jsonl> [--json]";
  readonly flags: readonly FlagSpec[] = [JSON_FLAG];

  async run(argv: readonly string[], execution: CommandExecution): Promise<number> {
    const options = parseOptions(argv, { flags: this.flags, minPositionals: 2, maxPositionals: 2 });
    const manifestPath = options.requirePositional(0, "<agent.json>");
    const tracePath = options.requirePositional(1, "<trace.jsonl>");

    const manifest = await readJsonArtifact(
      execution.files,
      execution.input,
      manifestPath,
      execution.cwd,
      execution.signal,
    );
    if (typeof manifest !== "object" || manifest === null || Array.isArray(manifest)) {
      throw new InputError("manifest", "The agent manifest must be a JSON object");
    }
    const schemaVersion = (manifest as { schema_version?: unknown }).schema_version;
    if (schemaVersion !== undefined && schemaVersion !== 1) {
      throw new UsageError("Unsupported agent manifest schema_version; expected 1");
    }

    const traceText = await readTextArtifact(
      execution.files,
      execution.input,
      tracePath,
      execution.cwd,
      execution.signal,
    );
    const rawEvents: unknown[] = [];
    const lines = traceText.split("\n");
    lines.forEach((line, index) => {
      if (line.trim() === "") return;
      try {
        rawEvents.push(JSON.parse(line) as unknown);
      } catch {
        throw new InputError("audit-json", `Trace line ${index + 1} is not valid JSON`);
      }
    });
    const events = parseTraceEvents(rawEvents);
    const report = auditEvents(events);

    if (options.boolean("json")) {
      execution.output.json({ schema_version: 1, ...report });
    } else {
      execution.output.writeLine(report.pass ? "Audit passed." : "Audit failed.");
      execution.output.writeLine(
        `  ${report.events} events, ${report.calls} tool calls, ${report.approvals} approvals`,
      );
      for (const finding of report.findings) {
        execution.output.writeLine(
          `  ${finding.severity.toUpperCase()} ${finding.code} (${finding.run_id}/${finding.call_id}): ${finding.message}`,
        );
      }
    }
    return report.pass ? 0 : 1;
  }
}
