import type { CallRelationship, WikiNode } from "../types.js";
import { dedupeRelationships, extractCallSites, isKeyword, linesOf, makeNode, parseParameters } from "./common.js";
import type { AnalyzedFile } from "./analyzerTypes.js";

interface MaskedSource {
  raw: string;
  masked: string;
  rawLines: string[];
}

function maskCCommentsAndStrings(text: string): MaskedSource {
  const chars = [...text];
  const out: string[] = [];
  let i = 0;
  const blank = (slice: string[]): string => slice.join("").replace(/[^\n]/g, " ");
  while (i < chars.length) {
    const ch = chars[i]!;
    if (ch === "/" && chars[i + 1] === "*") {
      let j = i + 2;
      while (j < chars.length && !(chars[j] === "*" && chars[j + 1] === "/")) j += 1;
      j = Math.min(chars.length, j + 2);
      out.push(blank(chars.slice(i, j)));
      i = j;
      continue;
    }
    if (ch === "/" && chars[i + 1] === "/") {
      let j = i;
      while (j < chars.length && chars[j] !== "\n") j += 1;
      out.push(blank(chars.slice(i, j)));
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < chars.length) {
        if (chars[j] === "\\") { j += 2; continue; }
        if (chars[j] === quote) { j += 1; break; }
        if (chars[j] === "\n" && quote === "'") break;
        j += 1;
      }
      out.push(blank(chars.slice(i, j)));
      i = j;
      continue;
    }
    out.push(ch);
    i += 1;
  }
  return { raw: text, masked: out.join(""), rawLines: linesOf(text) };
}

function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) if (text[i] === "\n") line += 1;
  return line;
}

function matchingDelimiter(text: string, openIndex: number, openChar: string, closeChar: string): number {
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return text.length - 1;
}

function cDoc(lines: readonly string[], startLine: number): string {
  let cursor = startLine - 2;
  const collected: string[] = [];
  while (cursor >= 0) {
    const trimmed = (lines[cursor] ?? "").trim();
    if (trimmed === "") {
      if (collected.length > 0) break;
      cursor -= 1;
      continue;
    }
    if (trimmed.endsWith("*/")) {
      const block: string[] = [];
      while (cursor >= 0) {
        const current = (lines[cursor] ?? "").trim();
        block.unshift(
          current
            .replace(/^\/\*+/, "")
            .replace(/\*\/$/, "")
            .replace(/^\*\s?/, "")
            .trim(),
        );
        if (current.startsWith("/*")) break;
        cursor -= 1;
      }
      collected.unshift(...block);
      continue;
    }
    if (trimmed.startsWith("//")) {
      collected.unshift(trimmed.replace(/^\/\/+\s?/, ""));
      cursor -= 1;
      continue;
    }
    break;
  }
  return collected.join("\n").trim();
}

function removeLeadingAttributes(header: string): string {
  let result = header.trim();
  let changed = true;
  while (changed) {
    changed = false;
    const template = /^template\s*</.exec(result);
    if (template) {
      let depth = 0;
      for (let i = template[0].length - 1; i < result.length; i += 1) {
        if (result[i] === "<") depth += 1;
        else if (result[i] === ">") {
          depth -= 1;
          if (depth === 0) {
            result = result.slice(i + 1).trimStart();
            changed = true;
            break;
          }
        }
      }
    }
    const attr = /^(?:__attribute__\s*\(\(|__declspec\s*\(|\[\[|alignas\s*\()/.exec(result);
    if (attr) {
      const openIndex = attr[0].lastIndexOf("(");
      // `[[...]]` uses brackets, not parentheses.
      if (attr[0].startsWith("[[")) {
        const end = result.indexOf("]]", 2);
        if (end >= 0) {
          result = result.slice(end + 2).trimStart();
          changed = true;
        }
      } else {
        const close = matchingDelimiter(result, result.indexOf("(", Math.max(0, openIndex - 1)), "(", ")");
        if (attr[0].startsWith("__attribute__")) {
          // Double parentheses: the outer pair closes one character after the inner one.
          let depth = 0;
          let i = result.indexOf("(((") >= 0 ? 0 : result.indexOf("(");
          for (; i < result.length; i += 1) {
            if (result[i] === "(") depth += 1;
            else if (result[i] === ")") {
              depth -= 1;
              if (depth === 0) {
                result = result.slice(i + 1).trimStart();
                changed = true;
                break;
              }
            }
          }
        } else {
          result = result.slice(close + 1).trimStart();
          changed = true;
        }
      }
    }
  }
  return result;
}

interface ParsedFunctionHeader {
  unqualifiedName: string;
  qualifier: string | null;
  paramsRaw: string;
}

const NON_FUNCTION_WORDS = new Set([
  "if", "for", "while", "switch", "catch", "return", "sizeof", "alignof", "decltype",
  "noexcept", "throw", "static_assert", "do", "else", "try", "case", "goto", "operator",
]);

function topLevelColonIndex(text: string): number {
  let paren = 0;
  let bracket = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === "(") paren += 1;
    else if (ch === ")") paren -= 1;
    else if (ch === "[") bracket += 1;
    else if (ch === "]") bracket -= 1;
    else if (ch === ":" && paren === 0 && bracket === 0) {
      if (text[i + 1] === ":") { i += 1; continue; }
      if (i > 0 && text[i - 1] === ":") continue;
      return i;
    }
  }
  return -1;
}

function hasTopLevelAssignment(text: string): boolean {
  let paren = 0;
  let bracket = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === "(") paren += 1;
    else if (ch === ")") paren -= 1;
    else if (ch === "[") bracket += 1;
    else if (ch === "]") bracket -= 1;
    else if (ch === "=" && paren === 0 && bracket === 0) {
      const prev = text[i - 1];
      const next = text[i + 1];
      if (next === "=" || prev === "=" || prev === "!" || prev === "<" || prev === ">") continue;
      return true;
    }
  }
  return false;
}

function trimTrailingQualifiers(text: string): string {
  let result = text.trimEnd();
  let changed = true;
  while (changed) {
    changed = false;
    const word = /(?:^|\s)(const|volatile|override|final|mutable|noexcept|throw|requires)\s*$/.exec(result);
    if (word) {
      result = result.slice(0, word.index).trimEnd();
      changed = true;
      continue;
    }
    if (result.endsWith("&&") || result.endsWith("&")) {
      result = result.slice(0, result.endsWith("&&") ? -2 : -1).trimEnd();
      changed = true;
      continue;
    }
    if (result.endsWith(")")) {
      const open = matchingOpenBackward(result, result.length - 1);
      if (open >= 0) {
        const before = result.slice(0, open).trimEnd();
        const keyword = /(?:^|\s)(noexcept|throw|requires|__attribute__|__declspec|alignas|decltype)\s*(?:\(\([^)]*\)\))?$/.exec(before);
        if (keyword) {
          const cut = before.slice(0, keyword.index).trimEnd();
          result = cut;
          changed = true;
          continue;
        }
      }
    }
    const trailing = /->\s*[^()]+$/.exec(result);
    if (trailing) {
      // Trailing return type starts after the parameter list; only strip when a `)` precedes it.
      if (result.slice(0, trailing.index).includes(")")) {
        result = result.slice(0, trailing.index).trimEnd();
        changed = true;
      }
    }
  }
  return result;
}

function matchingOpenBackward(text: string, closeIndex: number): number {
  let depth = 0;
  for (let i = closeIndex; i >= 0; i -= 1) {
    if (text[i] === ")") depth += 1;
    else if (text[i] === "(") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseFunctionHeader(rawHeader: string, scopeOwner: string | null): ParsedFunctionHeader | null {
  let header = removeLeadingAttributes(rawHeader);
  if (header === "") return null;
  // Strip leading `public:` style labels and stray statement boundaries.
  header = header.replace(/^(?:(?:public|private|protected|signals|slots)\s*:\s*)+/, "").trim();
  if (header === "" || header.startsWith("#") || /^using\b/.test(header) || /^typedef\b/.test(header)) return null;
  if (/^(?:if|for|while|switch|catch|else|do|try|return)\b/.test(header)) return null;
  // Template parameter lists or macro invocations that wrap the declaration.
  if (header.startsWith("template")) header = removeLeadingAttributes(header);

  // C++ constructor initializer list: the function signature ends at the first
  // top-level single colon.
  const colonIndex = topLevelColonIndex(header);
  if (colonIndex >= 0) header = header.slice(0, colonIndex).trimEnd();
  if (header === "") return null;
  if (hasTopLevelAssignment(header)) return null;

  // Function returning a function pointer: `int (*pick(int k))(int)`.
  const functionPointer = /\(\s*\*\s*([A-Za-z_]\w*)\s*\(([^()]*)\)\s*\)\s*\(/.exec(header);
  let unqualifiedName = "";
  let qualifier: string | null = null;
  let paramsRaw = "";
  if (functionPointer) {
    unqualifiedName = functionPointer[1]!;
    paramsRaw = functionPointer[2] ?? "";
  } else {
    const cleaned = trimTrailingQualifiers(header);
    if (!cleaned.endsWith(")")) return null;
    const open = matchingOpenBackward(cleaned, cleaned.length - 1);
    if (open < 0) return null;
    paramsRaw = cleaned.slice(open + 1, -1);
    const before = cleaned.slice(0, open).trimEnd();
    if (before === "" || before.endsWith("=") || before.endsWith("(") || before.endsWith(",")) return null;
    const match = /((?:[A-Za-z_]\w*::)*~?[A-Za-z_]\w*)\s*$/.exec(before);
    if (!match) return null;
    const qualified = match[1]!;
    const pieces = qualified.split("::");
    unqualifiedName = pieces[pieces.length - 1]!;
    if (pieces.length > 1) qualifier = pieces.slice(0, -1).join(".");
    const prefix = before.slice(0, match.index).trim();
    // A bare `name(...)` with no return type is only a definition for a constructor/destructor.
    if (prefix === "") {
      const looksLikeConstructor = scopeOwner !== null
        && (unqualifiedName === scopeOwner.split(".").pop() || unqualifiedName === `~${scopeOwner.split(".").pop()}`);
      if (!looksLikeConstructor) return null;
    }
  }
  if (unqualifiedName === "" || isKeyword(unqualifiedName) || NON_FUNCTION_WORDS.has(unqualifiedName)) return null;
  return { unqualifiedName, qualifier, paramsRaw };
}

interface ClassDecl {
  kind: string;
  name: string;
}

function parseClassHeader(rawHeader: string): ClassDecl | null {
  let header = removeLeadingAttributes(rawHeader);
  header = header.replace(/^typedef\s+/, "").trim();
  if (header.startsWith("template")) header = removeLeadingAttributes(header);
  const match = /^(?:(?:public|private|protected|export)\s+)*(class|struct|union|enum)(?:\s+(?:class|struct))?\b(.*)$/s.exec(header);
  if (!match) return null;
  const kind = match[1]!;
  let rest = (match[2] ?? "").trim();
  if (rest.includes("(") || rest.includes(")") || rest.includes("=")) return null;
  // Remove attributes and inheritance clauses.
  const colon = topLevelColonIndex(rest);
  if (colon >= 0) rest = rest.slice(0, colon).trim();
  rest = removeLeadingAttributes(rest.replace(/^__attribute__\s*\(\(.*?\)\)\s*/s, ""));
  rest = rest.replace(/\bfinal\b/g, " ").trim();
  // Skip ALL_CAPS export macros between the keyword and the actual name.
  const words = rest.split(/\s+/).filter(Boolean);
  let name = "";
  for (const word of words) {
    if (/^[A-Za-z_]\w*$/.test(word)) {
      if (/^[A-Z][A-Z0-9_]*$/.test(word) && words.length > 1 && !name) continue;
      name = word;
      break;
    }
  }
  if (name === "") return null;
  return { kind, name };
}

export function analyzeCFile(relativePath: string, text: string, language: "c" | "cpp"): AnalyzedFile {
  if (text.trim() === "") return { relative_path: relativePath, language, nodes: [], relationships: [], imports: [] };
  const { masked, rawLines } = maskCCommentsAndStrings(text);
  const nodes: WikiNode[] = [];
  const nodeById = new Map<string, WikiNode>();
  const rawRelationships: CallRelationship[] = [];
  const declKinds = new Map<string, string>();

  const addNode = (node: WikiNode): WikiNode => {
    const existing = nodeById.get(node.id);
    if (existing) return existing;
    nodes.push(node);
    nodeById.set(node.id, node);
    return node;
  };

  const skipPreprocessor = (pos: number): number => {
    // `pos` is at '#'; skip through the continued directive lines.
    let cursor = pos;
    while (cursor < masked.length) {
      const newline = masked.indexOf("\n", cursor);
      if (newline < 0) return masked.length;
      if (masked[newline - 1] === "\\") { cursor = newline + 1; continue; }
      return newline + 1;
    }
    return masked.length;
  };

  const parseScope = (scopeStart: number, scopeEnd: number, scopeOwner: string | null): void => {
    let pos = scopeStart;
    while (pos < scopeEnd) {
      // Skip whitespace and preprocessor directives.
      while (pos < scopeEnd) {
        const ch = masked[pos]!;
        if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") { pos += 1; continue; }
        if (ch === "#") {
          const lineStart = masked.lastIndexOf("\n", pos - 1) + 1;
          if (masked.slice(lineStart, pos).trim() === "") {
            pos = skipPreprocessor(pos);
            continue;
          }
        }
        break;
      }
      if (pos >= scopeEnd) break;

      // Access labels inside a class body.
      if (scopeOwner) {
        const label = /^(?:(?:public|private|protected|signals|slots)\s*:\s*)/.exec(masked.slice(pos, pos + 40));
        if (label) { pos += label[0].length; continue; }
      }
      // Skip extern "C" wrappers (strings were blanked to spaces, leaving `extern {`).
      const externMatch = /^extern\b[^;{]*\{/.exec(masked.slice(pos, Math.min(scopeEnd, pos + 200)));
      if (externMatch) {
        const bracePos = pos + externMatch[0].lastIndexOf("{");
        const close = matchingDelimiter(masked, bracePos, "{", "}");
        parseScope(bracePos + 1, Math.min(close, scopeEnd), scopeOwner);
        pos = close + 1;
        continue;
      }
      const namespaceMatch = /^namespace(?:\s+[A-Za-z_][\w:]*)?\s*\{/.exec(masked.slice(pos, Math.min(scopeEnd, pos + 200)));
      if (namespaceMatch) {
        const bracePos = pos + namespaceMatch[0].lastIndexOf("{");
        const close = matchingDelimiter(masked, bracePos, "{", "}");
        parseScope(bracePos + 1, Math.min(close, scopeEnd), scopeOwner);
        pos = close + 1;
        continue;
      }

      const stmtStart = pos;
      let paren = 0;
      let bracket = 0;
      let delimiter = "";
      let delimiterPos = scopeEnd;
      let cursor = pos;
      for (; cursor < scopeEnd; cursor += 1) {
        const ch = masked[cursor]!;
        if (ch === "(") paren += 1;
        else if (ch === ")") paren = Math.max(0, paren - 1);
        else if (ch === "[") bracket += 1;
        else if (ch === "]") bracket = Math.max(0, bracket - 1);
        else if (paren === 0 && bracket === 0 && (ch === "{" || ch === ";" || ch === "}")) {
          delimiter = ch;
          delimiterPos = cursor;
          break;
        }
      }
      if (delimiter === "") break;
      if (delimiter === "}") {
        // Stray closing brace at this scope; move past it.
        pos = delimiterPos + 1;
        continue;
      }
      const headerRaw = masked.slice(stmtStart, delimiterPos);
      if (delimiter === ";") {
        pos = delimiterPos + 1;
        continue;
      }

      // Delimiter is '{'. Class/struct/union/enum definition?
      if (!scopeOwner || true) {
        const classDecl = parseClassHeader(headerRaw);
        if (classDecl) {
          const close = matchingDelimiter(masked, delimiterPos, "{", "}");
          let name = classDecl.name;
          // Anonymous typedef struct { ... } Name;
          if (/^\s*typedef\b/.test(headerRaw)) {
            const trailing = /^\s*([A-Za-z_]\w*)\s*;/.exec(masked.slice(close + 1, Math.min(masked.length, close + 200)));
            if (trailing && !masked.slice(stmtStart, delimiterPos).trim().includes(name)) name = trailing[1]!;
          }
          const ownerPrefix = scopeOwner ? `${scopeOwner}.` : "";
          const logicalName = `${ownerPrefix}${name}`;
          const componentType = classDecl.kind === "struct" ? "struct" : classDecl.kind === "union" ? "union" : "class";
          const startLine = lineAt(masked, stmtStart);
          const endLine = lineAt(masked, close);
          const classNode = addNode(makeNode({
            relativePath,
            name: logicalName,
            logicalName,
            componentType,
            nodeType: classDecl.kind === "enum" ? "enum" : componentType,
            language,
            lines: rawLines,
            startLine,
            endLine,
            qualifiedName: logicalName,
            displayName: `${classDecl.kind} ${logicalName}`,
            docstring: cDoc(rawLines, startLine),
          }));
          declKinds.set(logicalName, componentType);
          parseScope(delimiterPos + 1, Math.min(close, scopeEnd), logicalName);
          // Also record members declared inline inside the class body: prototypes
          // are skipped there and definitions are added by parseScope.
          let after = close + 1;
          while (after < masked.length && /\s/.test(masked[after]!) && after < scopeEnd) after += 1;
          if (masked[after] === ";") after += 1;
          pos = Math.max(after, delimiterPos + 1);
          void classNode;
          continue;
        }
      }

      const close = matchingDelimiter(masked, delimiterPos, "{", "}");
      const parsed = parseFunctionHeader(headerRaw, scopeOwner);
      if (!parsed) {
        // Initializer block / lambda / unknown braced construct: skip it.
        pos = close + 1;
        continue;
      }
      const owner = parsed.qualifier ?? scopeOwner;
      const logicalName = owner ? `${owner}.${parsed.unqualifiedName}` : parsed.unqualifiedName;
      const isMethod = owner !== null;
      const startLine = lineAt(masked, stmtStart);
      const endLine = lineAt(masked, close);
      const parameters = /^\s*(?:void)?\s*$/.test(parsed.paramsRaw) ? [] : parseParameters(parsed.paramsRaw);
      const node = addNode(makeNode({
        relativePath,
        name: logicalName,
        logicalName,
        componentType: isMethod ? "method" : "function",
        nodeType: isMethod ? "method" : "function",
        language,
        lines: rawLines,
        startLine,
        endLine,
        parameters,
        className: owner,
        qualifiedName: logicalName,
        displayName: `${isMethod ? "method" : "function"} ${logicalName}`,
        docstring: cDoc(rawLines, startLine),
      }));
      const bodyStart = delimiterPos + 1;
      const body = text.slice(bodyStart, close);
      const bodyLineOffset = lineAt(masked, bodyStart) - 1;
      for (const call of extractCallSites(body, node.id, { startLineOffset: bodyLineOffset })) {
        const callee = call.callee.replaceAll("->", ".").replace(/^(?:this|self)\./, "");
        rawRelationships.push({ ...call, callee });
      }
      pos = close + 1;
      while (pos < scopeEnd && (masked[pos] === " " || masked[pos] === "\t")) pos += 1;
      if (masked[pos] === ";") pos += 1;
    }
  };

  parseScope(0, masked.length, null);

  // Resolve unqualified calls inside methods to methods of the same class.
  const relationships: CallRelationship[] = [];
  for (const rel of rawRelationships) {
    const caller = nodeById.get(rel.caller);
    let callee = rel.callee;
    if (callee === "") continue;
    if (caller?.class_name && !callee.includes(".")) {
      const owner = caller.class_name;
      const ownPrefix = owner.includes(".") ? `${owner.split(".").pop()}.` : "";
      const candidates = [
        `${owner}.${callee}`,
        ownPrefix ? `${ownPrefix}${callee}` : "",
      ].filter(Boolean);
      const match = candidates.find((candidate) => nodeById.has(`${relativePath}::${candidate}`));
      if (match) callee = match;
    }
    // Same-file top-level calls stay bare names for the shared resolver (and
    // match the CodeWiki contract for direct analyzer use).
    relationships.push({ ...rel, callee });
  }
  return {
    relative_path: relativePath,
    language,
    nodes,
    relationships: dedupeRelationships(relationships),
    imports: [],
  };
}
