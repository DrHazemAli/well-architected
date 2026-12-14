/** Split a command line without invoking a shell. Quotes group words; backslash escapes. */
export function splitCommandLine(line: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "\"" | "'" | null = null;
  let started = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === undefined) continue;

    if (character === "\\" && quote !== "'") {
      const next = line[index + 1];
      if (next !== undefined) {
        current += next;
        started = true;
        index += 1;
        continue;
      }
    }

    if (quote !== null) {
      if (character === quote) {
        quote = null;
      } else {
        current += character;
      }
      started = true;
      continue;
    }

    if (character === "\"" || character === "'") {
      quote = character;
      started = true;
      continue;
    }

    if (/\s/.test(character)) {
      if (started) {
        tokens.push(current);
        current = "";
        started = false;
      }
      continue;
    }

    current += character;
    started = true;
  }

  if (started) tokens.push(current);
  return tokens;
}
