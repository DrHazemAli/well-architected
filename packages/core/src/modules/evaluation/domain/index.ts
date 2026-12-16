import { parse as parseYaml } from "yaml";

import { isRecord } from "../../../kernel/values.js";
import { InputError } from "../../../kernel/errors.js";

export interface MetricRule {
  metric: string;
  min?: number;
  max?: number;
  required: boolean;
}

export interface EvaluationReportRow {
  metric: string;
  value: number | null;
  rule: { min: number | null; max: number | null; required: boolean };
  pass: boolean;
  status: "pass" | "fail" | "skipped" | "unruled";
  reason: string;
}

export interface EvaluationReport {
  pass: boolean;
  metrics: EvaluationReportRow[];
  failures: string[];
}


export function extractMetricResults(input: unknown): Map<string, number> {
  if (Array.isArray(input)) {
    const sums = new Map<string, { total: number; count: number }>();
    for (const item of input) {
      if (!isRecord(item)) {
        throw new InputError("results", "An array result must contain metric objects");
      }
      const named = typeof item.name === "string"
        ? item.name
        : typeof item.metric === "string"
          ? item.metric
          : undefined;
      let sawNumber = false;
      for (const [key, raw] of Object.entries(item)) {
        if (key === "name" || key === "metric") continue;
        const value = typeof raw === "number" ? raw : key === "value" && typeof raw === "number" ? raw : undefined;
        const metricName = key === "value" && named !== undefined ? named : key;
        if (value === undefined) continue;
        if (!Number.isFinite(value)) {
          throw new InputError("results", `Metric ${metricName} is not a finite number`);
        }
        sawNumber = true;
        const current = sums.get(metricName) ?? { total: 0, count: 0 };
        current.total += value;
        current.count += 1;
        sums.set(metricName, current);
      }
      if (!sawNumber) {
        throw new InputError("results", "A result item has no numeric metric value");
      }
    }
    return new Map([...sums].map(([name, { total, count }]) => [name, total / count]));
  }

  if (!isRecord(input)) {
    throw new InputError("results", "Results must be an object, a metrics wrapper, or an array");
  }

  const metrics = isRecord(input.metrics) ? input.metrics : input;
  const values = new Map<string, number>();
  for (const [name, raw] of Object.entries(metrics)) {
    if (name === "schema_version" || name === "run_id") continue;
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      throw new InputError("results", `Metric ${name} must be a finite number`);
    }
    values.set(name, raw);
  }
  if (values.size === 0) throw new InputError("results", "No metrics found");
  return values;
}

export function parseThresholds(input: unknown): MetricRule[] {
  if (!isRecord(input)) {
    throw new InputError("thresholds", "Thresholds must be a YAML or JSON object");
  }
  const source = isRecord(input.thresholds) ? input.thresholds : input;
  const rules: MetricRule[] = [];
  for (const [metric, raw] of Object.entries(source)) {
    if (!isRecord(raw)) {
      throw new InputError("thresholds", `Threshold for ${metric} must be an object with min or max`);
    }
    const min = raw.min;
    const max = raw.max;
    if (min !== undefined && (typeof min !== "number" || !Number.isFinite(min))) {
      throw new InputError("thresholds", `Threshold min for ${metric} must be a number`);
    }
    if (max !== undefined && (typeof max !== "number" || !Number.isFinite(max))) {
      throw new InputError("thresholds", `Threshold max for ${metric} must be a number`);
    }
    if (min === undefined && max === undefined) {
      throw new InputError("thresholds", `Threshold for ${metric} needs min, max, or both`);
    }
    if (min !== undefined && max !== undefined && min > max) {
      throw new InputError("thresholds", `Threshold min is greater than max for ${metric}`);
    }
    const required = raw.required === undefined ? true : raw.required;
    if (typeof required !== "boolean") {
      throw new InputError("thresholds", `Threshold required for ${metric} must be true or false`);
    }
    rules.push({
      metric,
      required,
      ...(min === undefined ? {} : { min }),
      ...(max === undefined ? {} : { max }),
    });
  }
  if (rules.length === 0) throw new InputError("thresholds", "No thresholds found");
  return rules;
}

export function evaluateMetrics(values: Map<string, number>, rules: readonly MetricRule[]): EvaluationReport {
  const rows: EvaluationReportRow[] = [];
  const failures: string[] = [];
  const ruled = new Set<string>();

  for (const rule of rules) {
    ruled.add(rule.metric);
    const value = values.get(rule.metric);
    const base = {
      metric: rule.metric,
      rule: {
        min: rule.min ?? null,
        max: rule.max ?? null,
        required: rule.required,
      },
    };

    if (value === undefined) {
      if (rule.required) {
        const reason = "required metric is missing";
        failures.push(`${rule.metric}: ${reason}`);
        rows.push({ ...base, value: null, pass: false, status: "fail", reason });
      } else {
        rows.push({
          ...base,
          value: null,
          pass: true,
          status: "skipped",
          reason: "optional metric is missing",
        });
      }
      continue;
    }

    if (rule.min !== undefined && value < rule.min) {
      const reason = `value ${value} is below min ${rule.min}`;
      failures.push(`${rule.metric}: ${reason}`);
      rows.push({ ...base, value, pass: false, status: "fail", reason });
      continue;
    }
    if (rule.max !== undefined && value > rule.max) {
      const reason = `value ${value} is above max ${rule.max}`;
      failures.push(`${rule.metric}: ${reason}`);
      rows.push({ ...base, value, pass: false, status: "fail", reason });
      continue;
    }
    rows.push({ ...base, value, pass: true, status: "pass", reason: "within threshold" });
  }

  for (const [metric, value] of values) {
    if (ruled.has(metric)) continue;
    rows.push({
      metric,
      value,
      rule: { min: null, max: null, required: false },
      pass: true,
      status: "unruled",
      reason: "no threshold configured",
    });
  }

  return { pass: failures.length === 0, metrics: rows, failures };
}

export function parseThresholdsYaml(text: string, source = "thresholds"): MetricRule[] {
  let input: unknown;
  try {
    input = parseYaml(text) as unknown;
  } catch {
    throw new InputError("thresholds", `Could not parse thresholds from ${source}`);
  }
  return parseThresholds(input);
}
