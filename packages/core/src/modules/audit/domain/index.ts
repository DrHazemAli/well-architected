import { isRecord } from "../../../kernel/values.js";
import { InputError } from "../../../kernel/errors.js";

export interface TraceEvent {
  event: string;
  run_id: string;
  call_id: string;
  tool: string;
  decision?: "approved" | "denied";
  index: number;
}

export interface AuditFinding {
  code: string;
  severity: "error" | "warning";
  run_id: string;
  call_id: string;
  message: string;
}

export interface AuditReport {
  pass: boolean;
  events: number;
  calls: number;
  approvals: number;
  findings: AuditFinding[];
}


export function parseTraceEvents(input: unknown[]): TraceEvent[] {
  return input.map((raw, index) => {
    if (!isRecord(raw)) throw new InputError("audit-event", `Trace line ${index + 1} is not an object`);
    const event = raw.event;
    const runId = raw.run_id;
    const callId = raw.call_id;
    const tool = raw.tool;
    if (
      typeof event !== "string" || event.trim() === "" ||
      typeof runId !== "string" || runId.trim() === "" ||
      typeof callId !== "string" || callId.trim() === "" ||
      typeof tool !== "string" || tool.trim() === ""
    ) {
      throw new InputError(
        "audit-event",
        `Trace line ${index + 1} needs string fields event, run_id, call_id, and tool`,
      );
    }
    if (event === "tool_approval") {
      if (raw.decision !== "approved" && raw.decision !== "denied") {
        throw new InputError(
          "audit-decision",
          `Trace line ${index + 1} tool_approval needs decision approved or denied`,
        );
      }
      return { event, run_id: runId, call_id: callId, tool, decision: raw.decision, index };
    }
    return { event, run_id: runId, call_id: callId, tool, index };
  });
}

export function parseTraceEventsJsonl(text: string): TraceEvent[] {
  const rawEvents: unknown[] = [];
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    if (line.trim() === "") return;
    try {
      rawEvents.push(JSON.parse(line) as unknown);
    } catch {
      throw new InputError("audit-json", `Trace line ${index + 1} is not valid JSON`);
    }
  });
  return parseTraceEvents(rawEvents);
}

export function auditEvents(events: readonly TraceEvent[]): AuditReport {
  const findings: AuditFinding[] = [];
  const approvals = new Map<string, TraceEvent>();
  let calls = 0;
  let approvalCount = 0;

  for (const event of events) {
    const key = `${event.run_id}\u0000${event.call_id}`;
    if (event.event === "tool_approval") {
      approvalCount += 1;
      const existing = approvals.get(key);
      if (existing !== undefined && existing.decision !== event.decision) {
        findings.push({
          code: "conflicting-approval",
          severity: "error",
          run_id: event.run_id,
          call_id: event.call_id,
          message: "The same call has conflicting approval decisions",
        });
      }
      if (existing === undefined) approvals.set(key, event);
      continue;
    }

    if (event.event !== "tool_call") continue;
    calls += 1;
    const approval = approvals.get(key);
    if (approval === undefined) {
      findings.push({
        code: "missing-approval",
        severity: "error",
        run_id: event.run_id,
        call_id: event.call_id,
        message: `Tool ${event.tool} ran without a preceding approval`,
      });
      continue;
    }
    if (approval.tool !== event.tool) {
      findings.push({
        code: "approval-tool-mismatch",
        severity: "error",
        run_id: event.run_id,
        call_id: event.call_id,
        message: `Approval covered ${approval.tool}, not ${event.tool}`,
      });
      continue;
    }
    if (approval.decision === "denied") {
      findings.push({
        code: "denied-call",
        severity: "error",
        run_id: event.run_id,
        call_id: event.call_id,
        message: `Tool ${event.tool} ran after its approval was denied`,
      });
    }
  }

  for (const approval of approvals.values()) {
    const used = events.some(
      (event) =>
        event.event === "tool_call" &&
        event.run_id === approval.run_id &&
        event.call_id === approval.call_id,
    );
    if (!used) {
      findings.push({
        code: "unused-approval",
        severity: "warning",
        run_id: approval.run_id,
        call_id: approval.call_id,
        message: "Approval is not followed by a matching tool call",
      });
    }
  }

  return {
    pass: !findings.some((finding) => finding.severity === "error"),
    events: events.length,
    calls,
    approvals: approvalCount,
    findings,
  };
}
