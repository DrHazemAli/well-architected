import type { CallRelationship, WikiNode } from "../types.js";

export interface WikiToken {
  text: string;
  kind: "identifier" | "string" | "number" | "symbol" | "newline";
  line: number;
  start: number;
  end: number;
}

const KEYWORDS = new Set([
  "if", "for", "while", "switch", "catch", "return", "throw", "new", "delete", "typeof", "sizeof",
  "function", "def", "fn", "func", "class", "struct", "interface", "enum", "trait", "object", "type",
  "const", "let", "var", "val", "fun", "import", "from", "require", "include", "package", "using",
  "namespace", "module", "use", "public", "private", "protected", "static", "final", "abstract",
  "async", "await", "yield", "match", "case", "when", "then", "else", "do", "try", "finally", "with",
  "assert", "print", "println", "console", "super", "this", "self", "cls", "true", "false", "null",
  "nil", "None", "True", "False", "void", "int", "string", "bool", "boolean", "extends", "implements",
]);

export function isKeyword(name: string): boolean {
  return KEYWORDS.has(name);
}

/** Lightweight deterministic lexer used by all native Wiki analyzers. */
export function tokenize(text: string): WikiToken[] {
  const tokens: WikiToken[] = [];
  let index = 0;
  let line = 1;
  const length = text.length;
  while (index < length) {
    const char = text[index]!;
    if (char === "\n") {
      tokens.push({ text: "\n", kind: "newline", line, start: index, end: index + 1 });
      line += 1;
      index += 1;
      continue;
    }
    if (char === " " || char === "\t" || char === "\r") {
      index += 1;
      continue;
    }
    if (char === "/" && text[index + 1] === "/") {
      index += 2;
      while (index < length && text[index] !== "\n") index += 1;
      continue;
    }
    if (char === "/" && text[index + 1] === "*") {
      index += 2;
      while (index < length && !(text[index] === "*" && text[index + 1] === "/")) {
        if (text[index] === "\n") line += 1;
        index += 1;
      }
      index += 2;
      continue;
    }
    if ((char === "#" && ![ " ", "\t", "[" ].includes(text[index - 1] ?? "")) && text[index + 1] !== "!") {
      // Hash comments apply to Python/Ruby/Lean/PHP; C# preprocessor lines are skipped similarly.
      let j = index;
      while (j < length && text[j] !== "\n") j += 1;
      const lineText = text.slice(index, j).trim();
      if (lineText.startsWith("#") && !lineText.startsWith("#include") && !lineText.startsWith("#define")) {
        index = j;
        continue;
      }
    }
    if (char === '"' || char === "'" || char === "`") {
      const quote = char;
      const start = index;
      const startLine = line;
      const triple = quote !== "`" && text[index + 1] === quote && text[index + 2] === quote;
      if (triple && quote === "'") {
        // C++14 digit separators (1'000) or Rust lifetimes are not strings; keep as symbol/identifier.
        tokens.push({ text: char, kind: "symbol", line, start: index, end: index + 1 });
        index += 1;
        continue;
      }
      index += triple ? 3 : 1;
      while (index < length) {
        const current = text[index]!;
        if (current === "\\" && quote !== "`") {
          if (text[index + 1] === "\n") line += 1;
          index += 2;
          continue;
        }
        if (current === "\n") line += 1;
        if (triple) {
          if (text[index] === quote && text[index + 1] === quote && text[index + 2] === quote) {
            index += 3;
            break;
          }
        } else if (current === quote) {
          index += 1;
          break;
        }
        index += 1;
      }
      tokens.push({ text: text.slice(start, index), kind: "string", line: startLine, start, end: index });
      continue;
    }
    if (/[A-Za-z_$]/.test(char)) {
      const start = index;
      index += 1;
      while (index < length && /[\w$]/.test(text[index]!)) index += 1;
      tokens.push({ text: text.slice(start, index), kind: "identifier", line, start, end: index });
      continue;
    }
    if (/[0-9]/.test(char)) {
      const start = index;
      index += 1;
      while (index < length && /[\w.]/.test(text[index]!)) index += 1;
      tokens.push({ text: text.slice(start, index), kind: "number", line, start, end: index });
      continue;
    }
    if (char === ":" && text[index + 1] === ":") {
      tokens.push({ text: "::", kind: "symbol", line, start: index, end: index + 2 });
      index += 2;
      continue;
    }
    if (char === "=" && text[index + 1] === ">") {
      tokens.push({ text: "=>", kind: "symbol", line, start: index, end: index + 2 });
      index += 2;
      continue;
    }
    tokens.push({ text: char, kind: "symbol", line, start: index, end: index + 1 });
    index += 1;
  }
  return tokens;
}

export function linesOf(text: string): string[] {
  return text.split(/\r?\n/);
}

export function sourceSlice(lines: readonly string[], startLine: number, endLine: number): string {
  return lines.slice(Math.max(0, startLine - 1), Math.max(0, endLine)).join("\n");
}

export function precedingDocstring(lines: readonly string[], line: number): string {
  const collected: string[] = [];
  let cursor = line - 2;
  while (cursor >= 0) {
    const raw = lines[cursor] ?? "";
    const trimmed = raw.trim();
    if (trimmed === "") {
      if (collected.length === 0) { cursor -= 1; continue; }
      break;
    }
    let clean: string | undefined;
    if (trimmed.startsWith("///")) clean = trimmed.slice(3).trim();
    else if (trimmed.startsWith("//")) clean = trimmed.slice(2).trim();
    else if (trimmed.startsWith("#")) clean = trimmed.slice(1).trim();
    else if (trimmed.startsWith("--")) clean = trimmed.slice(2).trim();
    else if (trimmed === "*/" || trimmed === "/**" || trimmed === "/*") clean = "";
    else if (trimmed.startsWith("*")) clean = trimmed.replace(/^\*+\s?/, "").replace(/\*\/$/, "").trim();
    else if (trimmed.startsWith("/**") || trimmed.endsWith("*/")) clean = trimmed.replace(/^\/\*\*?/, "").replace(/\*\/$/, "").trim();
    if (clean === undefined) break;
    if (clean !== "") collected.unshift(clean);
    cursor -= 1;
  }
  return collected.join("\n").trim();
}

export function makeNode(input: {
  relativePath: string;
  absolutePath?: string;
  name: string;
  logicalName?: string;
  componentType: string;
  nodeType?: string;
  language: string;
  lines: readonly string[];
  startLine: number;
  endLine: number;
  parameters?: string[] | null;
  baseClasses?: string[] | null;
  className?: string | null;
  qualifiedName?: string | null;
  docstring?: string;
  displayName?: string;
  artifactClass?: string | null;
}): WikiNode {
  const logical = input.logicalName ?? input.name;
  const id = `${input.relativePath}::${logical}`;
  const docstring = input.docstring ?? precedingDocstring(input.lines, input.startLine);
  return {
    id,
    name: input.name,
    component_type: input.componentType,
    node_type: input.nodeType ?? input.componentType,
    file_path: input.absolutePath ?? input.relativePath,
    relative_path: input.relativePath,
    depends_on: [],
    source_code: sourceSlice(input.lines, input.startLine, input.endLine),
    start_line: input.startLine,
    end_line: input.endLine,
    has_docstring: docstring !== "",
    docstring,
    parameters: input.parameters ?? null,
    base_classes: input.baseClasses && input.baseClasses.length > 0 ? input.baseClasses : null,
    class_name: input.className ?? null,
    display_name: input.displayName ?? `${input.nodeType ?? input.componentType} ${logical}`,
    component_id: id,
    language: input.language,
    qualified_name: input.qualifiedName ?? logical,
    ...(input.artifactClass === undefined ? {} : { artifact_class: input.artifactClass }),
  };
}

export function splitTopLevel(text: string, separator = ","): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  let quote = "";
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (quote !== "") {
      current += char;
      if (char === "\\") { if (i + 1 < text.length) { current += text[++i]!; } continue; }
      if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'" || char === "`") { quote = char; current += char; continue; }
    if ("([{<".includes(char)) depth += 1;
    else if (")]}>".includes(char) && depth > 0) depth -= 1;
    if (char === separator && depth === 0) { parts.push(current.trim()); current = ""; }
    else current += char;
  }
  if (current.trim() !== "") parts.push(current.trim());
  return parts.filter((part) => part !== "");
}

export function parseParameters(text: string): string[] {
  const parts = splitTopLevel(text.trim()).map((part) => part.replace(/=.*$/s, "").trim()).filter((part) => part !== "");
  return parts.map((part) => {
    const withoutType = part.replace(/^.*?(\*+|&+)?\s*([A-Za-z_$][\w$]*)\s*(?::.*)?$/s, "$2");
    return withoutType || part;
  }).filter((part) => part !== "" && part !== "self" && part !== "cls" && part !== "this");
}

/** Keep Go/Rust/Scala style parameter declarations verbatim, stripping only defaults. */
export function rawParameters(text: string): string[] {
  return splitTopLevel(text.trim()).map((part) => part.replace(/\s*=\s*[\s\S]*$/, "").trim()).filter((part) => part !== "");
}

export function docstringFromBody(lines: readonly string[], startLine: number, endLine: number): string {
  // Python: first statement may be a triple-quoted string.
  for (let i = startLine - 1; i < Math.min(endLine, lines.length); i += 1) {
    const trimmed = (lines[i] ?? "").trim();
    if (trimmed === "" || trimmed.startsWith("#") || trimmed.startsWith("@")) continue;
    const triple = /^(?:[rubfRUBF]{0,2})("""|\'\'\')([\s\S]*)/.exec(trimmed);
    if (triple) {
      const quote = triple[1]!;
      const first = triple[2]!;
      const endIdx = first.indexOf(quote);
      if (endIdx >= 0) return first.slice(0, endIdx).trim();
      const collected: string[] = [first];
      for (let j = i + 1; j < Math.min(endLine, lines.length); j += 1) {
        const line = lines[j]!;
        const end = line.indexOf(quote);
        if (end >= 0) { collected.push(line.slice(0, end)); break; }
        collected.push(line);
      }
      return collected.join("\n").trim();
    }
    const single = /^(?:[rubfRUBF]{0,2})("|\')(.*?)\1/.exec(trimmed);
    if (single) return single[2]!.trim();
    break;
  }
  return "";
}

export function precedingRawComment(lines: readonly string[], line: number, prefixPattern = /^\s*(\/\/\/|\/\/|#|--|\*)/): string {
  const collected: string[] = [];
  let cursor = line - 2;
  while (cursor >= 0) {
    const trimmed = (lines[cursor] ?? "").trim();
    if (trimmed === "" && collected.length === 0) { cursor -= 1; continue; }
    if (trimmed === "" || trimmed.startsWith("@") || trimmed.startsWith("#[") || trimmed.startsWith("[")) {
      if (collected.length > 0) break;
      cursor -= 1;
      continue;
    }
    if (!prefixPattern.test(trimmed)) break;
    collected.unshift(trimmed);
    cursor -= 1;
  }
  return collected.join("\n");
}

export function matchBrace(tokens: readonly WikiToken[], openIndex: number): number {
  const open = tokens[openIndex]?.text;
  const close = open === "{" ? "}" : open === "(" ? ")" : open === "[" ? "]" : "";
  if (close === "") return openIndex;
  let depth = 0;
  for (let i = openIndex; i < tokens.length; i += 1) {
    const text = tokens[i]!.text;
    if (text === open) depth += 1;
    else if (text === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return tokens.length - 1;
}

export function isLikelyDefinitionKeyword(token: string): boolean {
  return new Set([
    "class", "interface", "struct", "enum", "trait", "object", "record", "union", "extension", "mixin",
    "function", "def", "fn", "func", "fun", "method", "module", "namespace", "type", "typedef", "const",
  ]).has(token);
}

/** Extract raw call targets from a source slice using tokens. */
export function extractCallSites(
  text: string,
  callerId: string,
  options: { startLineOffset?: number; skipNames?: ReadonlySet<string> } = {},
): CallRelationship[] {
  const tokens = tokenize(text);
  const results: CallRelationship[] = [];
  const offset = options.startLineOffset ?? 0;
  const declarationPrev = new Set(["function", "def", "fn", "func", "fun", "class", "interface", "struct", "enum", "constructor", "get", "set", "proc", "method"]);
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    const next = tokens[i + 1];
    const prev = tokens[i - 1];
    if (token.kind !== "identifier") continue;
    const memberKeyword = token.text === "new" && prev?.text === ".";
    if (isKeyword(token.text) && !memberKeyword) continue;
    if (next?.text !== "(") continue;
    if (prev && declarationPrev.has(prev.text)) continue;
    if (options.skipNames?.has(token.text)) continue;
    // Declaration-like `name(args) {` or `name(args): Type {` at the start of a line is not a call.
    if (prev === undefined || prev.line !== token.line || prev.text === "{" || prev.text === ";" || prev.text === "}") {
      const closeIndex = matchBrace(tokens, i + 1);
      const after = tokens[closeIndex + 1];
      if (after && (after.text === "{" || after.text === "=>")) continue;
      if (after && after.text === ":" ) {
        let j = closeIndex + 2;
        while (tokens[j] && tokens[j]!.text !== "{" && tokens[j]!.text !== ";" && tokens[j]!.text !== "(" && tokens[j]!.line === after.line) j += 1;
        if (tokens[j]?.text === "{") continue;
      }
    }
    if (prev?.text === "new") {
      results.push({ caller: callerId, callee: token.text, call_line: token.line + offset, is_resolved: false });
      continue;
    }
    if (prev?.text === "." || prev?.text === "?.") {
      const parts: string[] = [token.text];
      let cursor = i - 1;
      while (cursor >= 1 && (tokens[cursor]!.text === "." || tokens[cursor]!.text === "?.")) {
        const receiver = tokens[cursor - 1];
        if (!receiver || receiver.kind !== "identifier") break;
        parts.unshift(receiver.text);
        cursor -= 2;
      }
      if (parts.length > 1) {
        results.push({ caller: callerId, callee: parts.join("."), call_line: token.line + offset, is_resolved: false });
        continue;
      }
    }
    if (["if", "for", "while", "switch", "catch", "return", "throw", "typeof", "sizeof", "await", "assert", "print", "println", "console", "super", "this", "self", "with", "yield", "match", "catch", "using"].includes(token.text)) continue;
    if (token.text === "constructor" || token.text === "init") continue;
    results.push({ caller: callerId, callee: token.text, call_line: token.line + offset, is_resolved: false });
  }
  return results;
}

export function dedupeRelationships(relationships: readonly CallRelationship[]): CallRelationship[] {
  const seen = new Set<string>();
  const result: CallRelationship[] = [];
  for (const relationship of relationships) {
    const key = `${relationship.caller}\u0000${relationship.callee}`;
    if (seen.has(key) || relationship.caller === relationship.callee) continue;
    seen.add(key);
    result.push(relationship);
  }
  return result;
}
