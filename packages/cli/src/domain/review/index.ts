export type FindingSeverity = "error" | "warning";

export interface ReviewFinding {
  code: string;
  severity: FindingSeverity;
  path: string;
  message: string;
}

export interface ReviewReport {
  pass: boolean;
  findings: ReviewFinding[];
}

const REQUIRED_STRINGS = ["name", "purpose", "owner", "model", "instructions", "runbook"] as const;
const TOOL_EFFECTS = new Set(["read", "write", "external_write"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function reviewManifest(manifest: unknown): ReviewReport {
  const findings: ReviewFinding[] = [];
  const error = (code: string, path: string, message: string): void => {
    findings.push({ code, severity: "error", path, message });
  };
  const warning = (code: string, path: string, message: string): void => {
    findings.push({ code, severity: "warning", path, message });
  };

  if (!isRecord(manifest)) {
    error("manifest-shape", "$", "Manifest must be a JSON object");
    return { pass: false, findings };
  }

  if (manifest.schema_version !== 1) {
    error("schema-version", "schema_version", "Manifest schema_version must be 1");
  }

  for (const field of REQUIRED_STRINGS) {
    const value = manifest[field];
    if (typeof value !== "string" || value.trim() === "") {
      error("required-string", field, `${field} must be a non-empty string`);
    }
  }

  const coverage = manifest.evaluation_coverage;
  let coverageValues: string[] = [];
  if (!Array.isArray(coverage) || !coverage.every((entry) => typeof entry === "string")) {
    error("coverage-shape", "evaluation_coverage", "evaluation_coverage must be an array of strings");
  } else {
    coverageValues = coverage;
    for (const required of ["quality", "safety"]) {
      if (!coverageValues.includes(required)) {
        error("coverage-required", "evaluation_coverage", `evaluation_coverage must include ${required}`);
      }
    }
  }

  const tools = manifest.tools;
  let toolNames = new Set<string>();
  if (tools !== undefined) {
    if (!Array.isArray(tools)) {
      error("tools-shape", "tools", "tools must be an array");
    } else {
      if (tools.length > 0) {
        if (!coverageValues.includes("tool-use")) {
          error("coverage-tool-use", "evaluation_coverage", "Tool-using agents need tool-use coverage");
        }
        if (manifest.trace_tool_calls !== true) {
          error("trace-tool-calls", "trace_tool_calls", "Tool-using agents need trace_tool_calls: true");
        }
        if (
          typeof manifest.max_tool_calls !== "number" ||
          !Number.isFinite(manifest.max_tool_calls) ||
          manifest.max_tool_calls <= 0
        ) {
          error("max-tool-calls", "max_tool_calls", "Tool-using agents need a positive max_tool_calls");
        }
      }

      tools.forEach((rawTool, index) => {
        const path = `tools[${index}]`;
        if (!isRecord(rawTool)) {
          error("tool-shape", path, "Each tool must be an object");
          return;
        }
        if (typeof rawTool.name !== "string" || rawTool.name.trim() === "") {
          error("tool-name", `${path}.name`, "Tool name must be a non-empty string");
        } else if (toolNames.has(rawTool.name)) {
          error("tool-duplicate", `${path}.name`, `Duplicate tool name ${rawTool.name}`);
        } else {
          toolNames.add(rawTool.name);
        }
        if (typeof rawTool.effect !== "string" || !TOOL_EFFECTS.has(rawTool.effect)) {
          error("tool-effect", `${path}.effect`, "Tool effect must be read, write, or external_write");
          return;
        }
        if (rawTool.effect !== "read" && rawTool.requires_approval !== true) {
          error(
            "tool-approval",
            `${path}.requires_approval`,
            `${rawTool.effect} tools need requires_approval: true`,
          );
        }
        if (rawTool.requires_approval !== undefined && typeof rawTool.requires_approval !== "boolean") {
          error("tool-approval-type", `${path}.requires_approval`, "requires_approval must be a boolean");
        }
      });
      if (tools.length === 0 && coverageValues.includes("tool-use")) {
        warning("coverage-unused", "evaluation_coverage", "tool-use coverage is unused without tools");
      }
    }
  } else if (coverageValues.includes("tool-use")) {
    error("coverage-tool-use", "evaluation_coverage", "tool-use coverage requires a tools array");
  }

  if (manifest.trace_tool_calls !== undefined && typeof manifest.trace_tool_calls !== "boolean") {
    error("trace-tool-calls-type", "trace_tool_calls", "trace_tool_calls must be a boolean");
  }
  if (
    manifest.max_tool_calls !== undefined &&
    (typeof manifest.max_tool_calls !== "number" || !Number.isFinite(manifest.max_tool_calls))
  ) {
    error("max-tool-calls-type", "max_tool_calls", "max_tool_calls must be a number");
  }

  toolNames = new Set();
  return { pass: !findings.some((finding) => finding.severity === "error"), findings };
}
