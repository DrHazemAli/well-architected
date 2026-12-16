import type { Style } from "../commands/style.js";

export interface PickItem<T> {
  label: string;
  detail?: string;
  value: T;
}

export interface PickPage<T> {
  /** Items that match the current filter, in display order. */
  matches: PickItem<T>[];
  /** Lines to print for this page. */
  lines: string[];
}

/** How many rows a picker prints before it asks the user to filter. */
export const PICK_LIMIT = 30;

/** Case-insensitive match on every word of the filter against label and detail. */
export function filterItems<T>(items: readonly PickItem<T>[], filter: string): PickItem<T>[] {
  const words = filter.toLowerCase().split(/\s+/).filter((word) => word !== "");
  if (words.length === 0) return [...items];
  return items.filter((item) => {
    const haystack = `${item.label} ${item.detail ?? ""}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/** Render a numbered list. Pure, so it can be tested without a terminal. */
export function renderPick<T>(
  title: string,
  items: readonly PickItem<T>[],
  filter: string,
  style: Style,
  limit = PICK_LIMIT,
): PickPage<T> {
  const matches = filterItems(items, filter);
  const lines: string[] = [];
  const suffix = filter === "" ? "" : style.muted(` matching "${filter}"`);
  lines.push(`${style.heading(title)}${suffix}`);
  if (matches.length === 0) {
    lines.push(style.muted("  Nothing matches. Type other words, or press Enter to cancel."));
    return { matches, lines };
  }
  const shown = matches.slice(0, limit);
  const numberWidth = String(shown.length).length;
  const labelWidth = Math.min(36, Math.max(...shown.map((item) => item.label.length)));
  shown.forEach((item, index) => {
    const number = style.bold(String(index + 1).padStart(numberWidth));
    const label = style.accent(item.label.padEnd(labelWidth));
    const detail = item.detail === undefined ? "" : `  ${style.muted(item.detail)}`;
    lines.push(`  ${number}  ${label}${detail}`);
  });
  if (matches.length > shown.length) {
    lines.push(style.muted(`  … ${matches.length - shown.length} more. Type words to narrow the list.`));
  }
  return { matches: shown, lines };
}

export type PickAnswer =
  | { kind: "cancel" }
  | { kind: "pick"; index: number }
  | { kind: "filter"; text: string }
  | { kind: "out-of-range"; max: number };

/** Interpret one answer to a picker prompt. */
export function readPickAnswer(answer: string, count: number): PickAnswer {
  const text = answer.trim();
  if (text === "" || text === "q" || text === "/cancel") return { kind: "cancel" };
  if (/^\d+$/.test(text)) {
    const index = Number(text) - 1;
    if (index >= 0 && index < count) return { kind: "pick", index };
    return { kind: "out-of-range", max: count };
  }
  return { kind: "filter", text };
}
