import type { CallRelationship, WikiNode } from "../types.js";
import {
  dedupeRelationships,
  extractCallSites,
  linesOf,
  makeNode,
  matchBrace,
  parseParameters,
  precedingDocstring,
  tokenize,
  type WikiToken,
} from "./common.js";
import type { AnalyzedFile, WikiImport } from "./analyzerTypes.js";

const KOTLIN_MODIFIERS = new Set([
  "public", "private", "protected", "internal", "open", "final", "abstract", "sealed", "data",
  "enum", "annotation", "inner", "companion", "override", "suspend", "tailrec", "operator",
  "infix", "inline", "external", "const", "lateinit", "vararg", "noinline", "crossinline",
  "expect", "actual", "value", "reified",
]);
const KOTLIN_PRIMITIVES = new Set([
  "Boolean", "Byte", "Char", "Double", "Float", "Int", "Long", "Short", "String", "Unit",
  "Nothing", "Any", "List", "Set", "Map", "Collection", "Iterable", "Sequence", "MutableList",
  "MutableSet", "MutableMap", "MutableCollection", "Array", "IntArray", "LongArray", "FloatArray",
  "DoubleArray", "BooleanArray", "ByteArray", "CharArray", "ShortArray", "Pair", "Triple", "Number",
]);

function maskKotlinSource(text: string): string {
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "/" && text[i + 1] === "/") {
      let j = i;
      while (j < text.length && text[j] !== "\n") j += 1;
      for (let k = i; k < j; k += 1) out.push(" ");
      i = j;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      let j = i + 2;
      let depth = 1;
      while (j < text.length && depth > 0) {
        if (text[j] === "/" && text[j + 1] === "*") { depth += 1; j += 2; continue; }
        if (text[j] === "*" && text[j + 1] === "/") { depth -= 1; j += 2; continue; }
        j += 1;
      }
      for (let k = i; k < j && k < text.length; k += 1) out.push(text[k] === "\n" ? "\n" : " ");
      i = j;
      continue;
    }
    if (ch === '"') {
      const triple = text[i + 1] === '"' && text[i + 2] === '"';
      let j = i + (triple ? 3 : 1);
      while (j < text.length) {
        if (!triple && text[j] === "\\") { j += 2; continue; }
        if (triple) {
          if (text[j] === '"' && text[j + 1] === '"' && text[j + 2] === '"') { j += 3; break; }
        } else if (text[j] === '"' || text[j] === "\n") {
          j += text[j] === '"' ? 1 : 0;
          break;
        }
        j += 1;
      }
      for (let k = i; k < j && k < text.length; k += 1) out.push(text[k] === "\n" ? "\n" : " ");
      i = j;
      continue;
    }
    if (ch === "'") {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === "\\") { j += 2; continue; }
        if (text[j] === "'") { j += 1; break; }
        if (text[j] === "\n") break;
        j += 1;
      }
      for (let k = i; k < j; k += 1) out.push(" ");
      i = j;
      continue;
    }
    out.push(ch);
    i += 1;
  }
  return out.join("");
}

function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) if (text[i] === "\n") line += 1;
  return line;
}

function applyModifiers(
  tokens: readonly WikiToken[],
  start: number,
  limit: number,
  modifiers: Set<string>,
): { index: number; declStart: number } {
  let i = start;
  const declStart = start;
  while (i < limit && KOTLIN_MODIFIERS.has(tokens[i]!.text)) {
    modifiers.add(tokens[i]!.text);
    i += 1;
  }
  while (i < limit && tokens[i]!.text === "@") {
    i += 1;
    if (tokens[i]?.kind === "identifier") i += 1;
    while (tokens[i]?.text === "." && tokens[i + 1]?.kind === "identifier") i += 2;
    if (tokens[i]?.text === ":") { i += 1; if (tokens[i]?.kind === "identifier") i += 1; }
    if (tokens[i]?.text === "(") i = matchBrace(tokens, i) + 1;
  }
  return { index: i, declStart };
}

function simpleTypeName(raw: string): string {
  return raw.trim().replace(/[?!"&]+$/g, "").split("<")[0]!.split(".").pop()!.trim();
}

function firstIdentifierBeforeParen(tokens: readonly WikiToken[], openParenIndex: number): number {
  // Walk back over generic arguments and receiver chains to find the function name.
  let i = openParenIndex - 1;
  if (tokens[i]?.text === ">") {
    let depth = 0;
    while (i >= 0) {
      if (tokens[i]!.text === ">") depth += 1;
      else if (tokens[i]!.text === "<") { depth -= 1; if (depth === 0) { i -= 1; break; } }
      i -= 1;
    }
  }
  if (tokens[i]?.kind === "identifier") return i;
  return -1;
}

interface KotlinTypeInfo {
  name: string;
  nodeId: string;
  methods: Map<string, string>;
  bases: string[];
  fields: Map<string, string>;
  kind: string;
}

export function analyzeKotlinFile(relativePath: string, text: string): AnalyzedFile {
  if (text.trim() === "") return { relative_path: relativePath, language: "kotlin", nodes: [], relationships: [], imports: [] };
  const masked = maskKotlinSource(text);
  const tokens = tokenize(masked).filter((token) => token.kind !== "newline");
  const lines = linesOf(text);
  const nodes: WikiNode[] = [];
  const nodeIds = new Map<string, WikiNode>();
  const types = new Map<string, KotlinTypeInfo>();
  const relationships: CallRelationship[] = [];
  const declarations: Array<{ node: WikiNode; bodyStart: number; bodyEnd: number }> = [];
  const topLevelFunctions = new Map<string, string>();
  const imports: WikiImport[] = [];
  lines.forEach((raw, index) => {
    const match = /^import\s+([\w.*]+)(?:\s+as\s+(\w+))?/.exec(raw.trim());
    if (match) {
      const full = match[1]!;
      const last = full.split(".").pop()!;
      imports.push({ source: full, imported: last === "*" ? undefined : last, local: match[2] ?? last, line: index + 1 });
    }
  });

  const addNode = (node: WikiNode): WikiNode => {
    const existing = nodeIds.get(node.id);
    if (existing) return existing;
    nodeIds.set(node.id, node);
    nodes.push(node);
    return node;
  };

  const addTypeEdge = (caller: string, typeRaw: string, line: number): void => {
    const typeName = simpleTypeName(typeRaw);
    if (typeName === "" || KOTLIN_PRIMITIVES.has(typeName)) return;
    const target = types.get(typeName);
    relationships.push({
      caller,
      callee: target ? target.nodeId : typeName,
      call_line: line,
      is_resolved: Boolean(target),
    });
  };

  const parseFunction = (
    keywordIndex: number,
    declStart: number,
    owner: KotlinTypeInfo | null,
    modifiers: Set<string>,
    limit: number = tokens.length,
  ): number => {
    let i = keywordIndex + 1;
    if (tokens[i]?.text === "<") {
      let depth = 0;
      for (; i < limit; i += 1) {
        if (tokens[i]!.text === "<") depth += 1;
        else if (tokens[i]!.text === ">") { depth -= 1; if (depth === 0) { i += 1; break; } }
      }
    }
    // Find parameter list; function name is the identifier immediately before it.
    let paren = i;
    while (paren < limit && tokens[paren]!.text !== "(") {
      if (tokens[paren]!.text === "{" || tokens[paren]!.text === "=" || tokens[paren]!.text === "}") break;
      paren += 1;
    }
    if (tokens[paren]?.text !== "(") return Math.max(paren, i + 1);
    const nameIndex = firstIdentifierBeforeParen(tokens, paren);
    if (nameIndex < i) return paren + 1;
    const name = tokens[nameIndex]!.text;
    const closeParen = matchBrace(tokens, paren);
    const paramRaw = text.slice(tokens[paren]!.end, tokens[closeParen]?.start ?? tokens[paren]!.end);
    let after = closeParen + 1;
    // Skip return type after `:` until `{` or `=` or newline start of declaration.
    if (tokens[after]?.text === ":") {
      after += 1;
      let angle = 0;
      let bracket = 0;
      while (after < limit) {
        const t = tokens[after]!.text;
        if (t === "<") angle += 1;
        else if (t === ">") angle = Math.max(0, angle - 1);
        else if (t === "[") bracket += 1;
        else if (t === "]") bracket = Math.max(0, bracket - 1);
        if (angle === 0 && bracket === 0 && (t === "{" || t === "=" || t === "}")) break;
        if (angle === 0 && bracket === 0 && tokens[after]!.line > tokens[after - 1]!.line && ["fun", "val", "var", "class", "object", "interface", "override", "private", "public", "internal", "companion", "init", "constructor", "}"].includes(t)) break;
        after += 1;
      }
    }
    let bodyStart = -1;
    let bodyEnd = -1;
    let endLine = tokens[Math.max(paren, after - 1)]?.line ?? tokens[keywordIndex]!.line;
    let next = after;
    if (tokens[after]?.text === "{") {
      const close = matchBrace(tokens, after);
      bodyStart = tokens[after]!.end;
      bodyEnd = tokens[close]!.start;
      endLine = tokens[close]!.line;
      next = close + 1;
    } else if (tokens[after]?.text === "=") {
      bodyStart = tokens[after]!.end;
      const startLine = tokens[after]!.line;
      let cursor = after + 1;
      let depth = 0;
      for (; cursor < limit; cursor += 1) {
        const token = tokens[cursor]!;
        if (token.text === "(" || token.text === "[" || token.text === "{") depth += 1;
        else if (token.text === ")" || token.text === "]" || token.text === "}") {
          if (depth === 0) break;
          depth -= 1;
        }
        if (depth === 0 && token.line > startLine && KOTLIN_MODIFIERS.has(token.text)) break;
        if (depth === 0 && token.line > startLine && ["fun", "val", "var", "class", "object", "interface", "init", "constructor", "companion", "private", "public", "internal", "override", "}"].includes(token.text)) break;
      }
      const lastToken = tokens[Math.max(after, cursor - 1)]!;
      bodyEnd = lastToken.end;
      endLine = lastToken.line;
      next = cursor;
    } else if (tokens[after]?.text === ";") {
      endLine = tokens[after]!.line;
      next = after + 1;
    } else {
      endLine = tokens[Math.max(nameIndex, after - 1)]?.line ?? tokens[keywordIndex]!.line;
      next = after;
    }
    const logical = owner ? `${owner.name}.${name}` : name;
    const node = makeNode({
      relativePath,
      name: logical,
      logicalName: logical,
      componentType: owner ? "method" : "function",
      nodeType: owner ? "method" : "function",
      language: "kotlin",
      lines,
      startLine: tokens[declStart]?.line ?? tokens[keywordIndex]!.line,
      endLine,
      parameters: parseParameters(paramRaw),
      className: owner ? owner.name : null,
      qualifiedName: logical,
      displayName: `${owner ? "method" : "function"} ${logical}`,
      docstring: precedingDocstring(lines, tokens[declStart]?.line ?? tokens[keywordIndex]!.line),
    });
    addNode(node);
    if (owner) owner.methods.set(name, node.id);
    else topLevelFunctions.set(name, node.id);
    if (bodyStart >= 0 && bodyEnd >= bodyStart) declarations.push({ node, bodyStart, bodyEnd });
    void modifiers;
    return next;
  };

  const parseProperty = (keywordIndex: number, declStart: number, owner: KotlinTypeInfo | null): number => {
    let i = keywordIndex + 1;
    if (tokens[i]?.text === "<") {
      let depth = 0;
      for (; i < tokens.length; i += 1) {
        if (tokens[i]!.text === "<") depth += 1;
        else if (tokens[i]!.text === ">") { depth -= 1; if (depth === 0) { i += 1; break; } }
      }
    }
    // Property name can be `(a, b)` destructuring; skip those.
    if (tokens[i]?.kind !== "identifier") return i + 1;
    const propertyName = tokens[i]!.text;
    i += 1;
    let typeName = "";
    if (tokens[i]?.text === ":") {
      i += 1;
      const parts: string[] = [];
      let depth = 0;
      while (i < tokens.length) {
        const t = tokens[i]!.text;
        if (t === "<") depth += 1;
        else if (t === ">") depth = Math.max(0, depth - 1);
        if (depth === 0 && (t === "=" || t === ";" || t === "by" || t === "get" || t === "set")) break;
        if (depth === 0 && tokens[i]!.line > tokens[i - 1]!.line && ["fun", "val", "var", "class", "object", "init", "constructor", "override", "private", "public", "internal", "companion", "}"].includes(t)) break;
        parts.push(t);
        i += 1;
      }
      typeName = parts.join(" ").replace(/\s*\.\s*/g, ".").split("?")[0]!.trim();
    }
    const line = tokens[declStart]?.line ?? tokens[keywordIndex]!.line;
    if (owner && typeName !== "") {
      const simple = simpleTypeName(typeName);
      if (simple !== "") {
        owner.fields.set(propertyName, simple);
        addTypeEdge(owner.nodeId, typeName, line);
      }
    }
    // Skip initializer to end of line/statement (may be block/lambda).
    let depthParen = 0;
    let depthBracket = 0;
    let depthBrace = 0;
    const propertyLine = tokens[Math.max(i - 1, keywordIndex)]?.line ?? line;
    for (; i < tokens.length; i += 1) {
      const token = tokens[i]!;
      const t = token.text;
      if (t === "(") depthParen += 1;
      else if (t === ")") {
        if (depthParen === 0 && depthBrace === 0) break;
        depthParen = Math.max(0, depthParen - 1);
      }
      else if (t === "[") depthBracket += 1;
      else if (t === "]") depthBracket = Math.max(0, depthBracket - 1);
      else if (t === "{") depthBrace += 1;
      else if (t === "}") {
        if (depthBrace === 0) break;
        depthBrace -= 1;
        if (depthBrace === 0 && depthParen === 0) { i += 1; break; }
      }
      else if (t === ";" && depthParen === 0 && depthBracket === 0 && depthBrace === 0) { i += 1; break; }
      if (depthParen === 0 && depthBracket === 0 && depthBrace === 0 && token.line > propertyLine && ["fun", "val", "var", "class", "object", "interface", "init", "constructor", "companion", "private", "public", "internal", "override", "}"].includes(t)) break;
    }
    return i;
  };

  const parseClass = (
    keywordIndex: number,
    declStart: number,
    modifiers: Set<string>,
    parent: KotlinTypeInfo | null,
  ): number => {
    const keyword = tokens[keywordIndex]!.text;
    let i = keywordIndex + 1;
    let name = "";
    if (keyword === "object" && (tokens[i]?.text === "{" || tokens[i]?.text === ":")) {
      name = modifiers.has("companion") ? "Companion" : "Companion";
    } else if (tokens[i]?.kind === "identifier") {
      name = tokens[i]!.text;
      i += 1;
    }
    if (name === "") return i + 1;
    // Generic parameters.
    if (tokens[i]?.text === "<") {
      let depth = 0;
      for (; i < tokens.length; i += 1) {
        if (tokens[i]!.text === "<") depth += 1;
        else if (tokens[i]!.text === ">") { depth -= 1; if (depth === 0) { i += 1; break; } }
      }
    }
    // Primary constructor parameters and supertypes.
    const primaryProps: Array<{ name: string; type: string }> = [];
    const bases: string[] = [];
    let bodyOpen = -1;
    let bodyClose = -1;
    while (i < tokens.length) {
      const token = tokens[i]!;
      if (token.text === "{") { bodyOpen = i; bodyClose = matchBrace(tokens, i); break; }
      if (token.text === "(") {
        const close = matchBrace(tokens, i);
        // Parse primary constructor params for `val`/`var name: Type`.
        let depth = 0;
        let segmentStart = i + 1;
        for (let k = i + 1; k <= close; k += 1) {
          const t = tokens[k]?.text ?? ")";
          if (t === "(" || t === "<" || t === "[" || t === "{") depth += 1;
          else if (t === ")" || t === ">" || t === "]" || t === "}") {
            if (depth === 0) {
              // Final segment ends at close; process below.
              break;
            }
            depth -= 1;
          }
          if (t === "," && depth === 0) {
            const seg = tokens.slice(segmentStart, k);
            const parsed = extractPrimaryParam(seg);
            if (parsed) primaryProps.push(parsed);
            segmentStart = k + 1;
          }
        }
        const finalSeg = tokens.slice(segmentStart, close);
        const parsedFinal = extractPrimaryParam(finalSeg);
        if (parsedFinal) primaryProps.push(parsedFinal);
        i = close + 1;
        continue;
      }
      if (token.text === ":") {
        i += 1;
        // Supertypes are comma-separated until `{` or newline declaration.
        let depth = 0;
        const start = i;
        while (i < tokens.length) {
          const t = tokens[i]!.text;
          if (t === "(" || t === "<" || t === "[") depth += 1;
          else if (t === ")" || t === ">" || t === "]") depth = Math.max(0, depth - 1);
          if (depth === 0 && t === "{") break;
          if (depth === 0 && t === "by") { i += 1; continue; }
          if (depth === 0 && tokens[i]!.line > tokens[Math.max(start, i - 1)]!.line && ["fun", "val", "var", "class", "object", "interface", "init", "constructor", "override", "private", "public", "internal", "companion", "}"].includes(t)) break;
          i += 1;
        }
        const headerTokens = tokens.slice(start, i);
        let seg: WikiToken[] = [];
        let pDepth = 0;
        const collect = (group: WikiToken[]): void => {
          if (group.length === 0) return;
          const ident = group.find((tok) => tok.kind === "identifier");
          if (ident && !["where", "by"].includes(ident.text)) bases.push(ident.text);
        };
        for (const tok of headerTokens) {
          const t = tok.text;
          if (t === "(" || t === "<" || t === "[") pDepth += 1;
          else if (t === ")" || t === ">" || t === "]") pDepth = Math.max(0, pDepth - 1);
          if (t === "," && pDepth === 0) { collect(seg); seg = []; continue; }
          if (pDepth === 0 && (t === "{" || t === "by" || (tok.line > (seg[seg.length - 1]?.line ?? tok.line) && seg.length > 0 && ["fun", "val", "var", "class", "object", "init", "constructor"].includes(t)))) {
            collect(seg); seg = []; break;
          }
          seg.push(tok);
        }
        collect(seg);
        continue;
      }
      if (token.line > tokens[Math.max(keywordIndex, i - 1)]!.line && ["fun", "val", "var", "class", "object", "interface", "init", "constructor", "companion", "private", "public", "internal", "override", "}", ";"].includes(token.text)) break;
      i += 1;
    }
    const kind = keyword === "interface" ? "interface" : keyword === "object" ? "object" : modifiers.has("enum") ? "enum class" : modifiers.has("annotation") ? "annotation class" : modifiers.has("data") ? "data class" : modifiers.has("abstract") ? "abstract class" : "class";
    const componentType = keyword === "interface" ? "interface" : keyword === "object" ? "object" : kind === "enum class" ? "enum" : "class";
    const ownerPrefix = parent ? `${parent.name}.` : "";
    const logical = `${ownerPrefix}${name}`;
    const startLine = tokens[declStart]?.line ?? tokens[keywordIndex]!.line;
    const endLine = bodyClose >= 0 ? tokens[bodyClose]!.line : tokens[Math.max(i - 1, keywordIndex)]!.line;
    const node = makeNode({
      relativePath,
      name: logical,
      logicalName: logical,
      componentType,
      nodeType: kind,
      language: "kotlin",
      lines,
      startLine,
      endLine,
      baseClasses: bases.length > 0 ? bases : null,
      className: parent ? parent.name : null,
      qualifiedName: logical,
      displayName: `${kind} ${logical}`,
      docstring: precedingDocstring(lines, startLine),
    });
    addNode(node);
    const info: KotlinTypeInfo = types.get(name) ?? {
      name,
      nodeId: node.id,
      methods: new Map(),
      bases,
      fields: new Map(),
      kind,
    };
    types.set(name, info);
    for (const base of bases) {
      const target = types.get(simpleTypeName(base));
      relationships.push({
        caller: node.id,
        callee: target ? target.nodeId : base,
        call_line: startLine,
        is_resolved: Boolean(target),
      });
    }
    for (const prop of primaryProps) {
      info.fields.set(prop.name, simpleTypeName(prop.type));
      addTypeEdge(node.id, prop.type, startLine);
    }
    if (bodyOpen >= 0) parseClassBody(bodyOpen + 1, bodyClose, info);
    return bodyClose >= 0 ? bodyClose + 1 : Math.max(i, keywordIndex + 1);
  };

  function extractPrimaryParam(seg: readonly WikiToken[]): { name: string; type: string } | null {
    let valIndex = -1;
    for (let k = 0; k < seg.length; k += 1) {
      if (seg[k]!.text === "val" || seg[k]!.text === "var") { valIndex = k; break; }
      if (seg[k]!.text === "=") return null;
    }
    if (valIndex < 0) return null;
    const nameToken = seg[valIndex + 1];
    if (!nameToken || nameToken.kind !== "identifier") return null;
    const colon = seg.findIndex((tok, idx) => idx > valIndex + 1 && tok.text === ":");
    if (colon < 0) return null;
    const typeText = seg.slice(colon + 1).map((tok) => tok.text).join(" ").replace(/\s*\.\s*/g, ".");
    return { name: nameToken.text, type: typeText.split("=")[0]!.trim() };
  }

  const parseClassBody = (bodyStart: number, bodyEnd: number, owner: KotlinTypeInfo): void => {
    let i = bodyStart;
    while (i < bodyEnd) {
      const token = tokens[i]!;
      if (token.text === ";" || token.text === ",") { i += 1; continue; }
      if (token.text === "}") break;
      const modifiers = new Set<string>();
      const pre = applyModifiers(tokens, i, bodyEnd, modifiers);
      i = pre.index;
      if (i >= bodyEnd) break;
      const current = tokens[i]!;
      if (current.text === "constructor") {
        // Secondary constructor: `constructor(params) : this(...) { body }`.
        let j = i + 1;
        if (tokens[j]?.text !== "(") { i = j; continue; }
        const closeParen = matchBrace(tokens, j);
        const paramRaw = text.slice(tokens[j]!.end, tokens[closeParen]?.start ?? tokens[j]!.end);
        let after = closeParen + 1;
        let bodyStartOffset = -1;
        let bodyEndOffset = -1;
        let endLine = tokens[closeParen]!.line;
        let next = after;
        if (tokens[after]?.text === ":") {
          // Delegation `: this(...)` / `: super(...)`.
          after += 1;
          if (tokens[after]?.text === "this" || tokens[after]?.text === "super") after += 1;
          if (tokens[after]?.text === "(") {
            const delegateClose = matchBrace(tokens, after);
            endLine = tokens[delegateClose]!.line;
            after = delegateClose + 1;
          }
        }
        if (tokens[after]?.text === "{") {
          const close = matchBrace(tokens, after);
          bodyStartOffset = tokens[after]!.end;
          bodyEndOffset = tokens[close]!.start;
          endLine = tokens[close]!.line;
          next = close + 1;
        } else {
          next = after;
        }
        const logical = `${owner.name}.constructor`;
        const node = makeNode({
          relativePath,
          name: logical,
          logicalName: logical,
          componentType: "method",
          nodeType: "method",
          language: "kotlin",
          lines,
          startLine: tokens[pre.declStart]?.line ?? token.line,
          endLine,
          parameters: parseParameters(paramRaw),
          className: owner.name,
          qualifiedName: logical,
          displayName: `method ${logical}`,
          docstring: precedingDocstring(lines, tokens[pre.declStart]?.line ?? token.line),
        });
        addNode(node);
        owner.methods.set("constructor", node.id);
        if (bodyStartOffset >= 0) declarations.push({ node, bodyStart: bodyStartOffset, bodyEnd: bodyEndOffset });
        i = next;
        continue;
      }
      if (current.text === "init") {
        let after = i + 1;
        if (tokens[after]?.text !== "{") { i = after; continue; }
        const close = matchBrace(tokens, after);
        const logical = `${owner.name}.init`;
        const node = makeNode({
          relativePath,
          name: logical,
          logicalName: logical,
          componentType: "method",
          nodeType: "method",
          language: "kotlin",
          lines,
          startLine: tokens[pre.declStart]?.line ?? token.line,
          endLine: tokens[close]!.line,
          className: owner.name,
          qualifiedName: logical,
          displayName: `method ${logical}`,
          docstring: precedingDocstring(lines, tokens[pre.declStart]?.line ?? token.line),
        });
        addNode(node);
        owner.methods.set("init", node.id);
        declarations.push({ node, bodyStart: tokens[after]!.end, bodyEnd: tokens[close]!.start });
        i = close + 1;
        continue;
      }
      if (current.text === "fun") {
        i = parseFunction(i, pre.declStart, owner, modifiers, bodyEnd);
        continue;
      }
      if (current.text === "val" || current.text === "var") {
        i = parseProperty(i, pre.declStart, owner);
        continue;
      }
      if (current.text === "class" || current.text === "interface" || current.text === "object") {
        i = parseClass(i, pre.declStart, modifiers, owner);
        continue;
      }
      if (current.text === "companion" && tokens[i + 1]?.text === "object") {
        modifiers.add("companion");
        i = parseClass(i + 1, pre.declStart, modifiers, owner);
        continue;
      }
      // Enum entries / unknown member tokens: skip one line/statement.
      if (current.text === "{") { i = matchBrace(tokens, i) + 1; continue; }
      i = Math.max(i + 1, pre.index + 1);
    }
  };

  // Top-level parsing.
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i]!;
    if (token.text === ";") { i += 1; continue; }
    if (token.text === "package" || token.text === "import") {
      const line = token.line;
      i += 1;
      while (i < tokens.length && tokens[i]!.line === line && tokens[i]!.text !== ";") i += 1;
      if (tokens[i]?.text === ";") i += 1;
      continue;
    }
    const modifiers = new Set<string>();
    const pre = applyModifiers(tokens, i, tokens.length, modifiers);
    i = pre.index;
    if (i >= tokens.length) break;
    const current = tokens[i]!;
    const declStart = pre.declStart;
    if (current.text === "fun") {
      i = parseFunction(i, declStart, null, modifiers, tokens.length);
      continue;
    }
    if (current.text === "class" || current.text === "interface" || current.text === "object") {
      i = parseClass(i, declStart, modifiers, null);
      continue;
    }
    if (current.text === "companion" && tokens[i + 1]?.text === "object") {
      modifiers.add("companion");
      i = parseClass(i + 1, declStart, modifiers, null);
      continue;
    }
    if (current.text === "val" || current.text === "var") {
      i = parseProperty(i, declStart, null);
      continue;
    }
    if (current.text === "typealias") {
      // typealias Name = Type; skip line.
      while (i < tokens.length && tokens[i]!.text !== ";" && tokens[i]!.line === token.line) i += 1;
      continue;
    }
    if (current.text === "{") { i = matchBrace(tokens, i) + 1; continue; }
    if (i <= declStart) i = declStart + 1;
  }

  // Resolve calls.
  const methodInfoByNode = new Map<string, KotlinTypeInfo>();
  for (const info of types.values()) for (const id of info.methods.values()) methodInfoByNode.set(id, info);
  const resolveMethod = (info: KotlinTypeInfo | undefined, method: string): string | null => {
    if (!info) return null;
    const direct = info.methods.get(method);
    if (direct) return direct;
    const queue = [...info.bases];
    const seenTypes = new Set<string>();
    while (queue.length > 0) {
      const base = simpleTypeName(queue.shift()!);
      if (seenTypes.has(base)) continue;
      seenTypes.add(base);
      const baseInfo = types.get(base);
      if (baseInfo?.methods.has(method)) return baseInfo.methods.get(method)!;
      if (baseInfo) queue.push(...baseInfo.bases);
    }
    return null;
  };
  const seenRel = new Set<string>();
  const pushRel = (caller: string, callee: string, line: number | null, resolved: boolean): void => {
    if (!callee || caller === callee) return;
    const key = `${caller}\u0000${callee}`;
    if (seenRel.has(key)) return;
    seenRel.add(key);
    relationships.push({ caller, callee, call_line: line, is_resolved: resolved });
  };
  for (const decl of declarations) {
    const owner = methodInfoByNode.get(decl.node.id);
    const slice = text.slice(decl.bodyStart, decl.bodyEnd);
    const offset = lineAt(text, decl.bodyStart) - 1;
    const localVars = new Map<string, string>();
    for (const match of slice.matchAll(/\b(?:val|var)\s+([A-Za-z_]\w*)\s*:\s*([A-Z][\w.]*)/g)) {
      localVars.set(match[1]!, simpleTypeName(match[2]!));
    }
    for (const match of slice.matchAll(/\b(?:val|var)\s+([A-Za-z_]\w*)\s*=\s*([A-Z][\w.]*)\(/g)) {
      localVars.set(match[1]!, simpleTypeName(match[2]!));
    }
    for (const call of extractCallSites(slice, decl.node.id, { startLineOffset: offset })) {
      let callee = call.callee;
      let resolved = call.is_resolved;
      const thisMatch = /^(?:this|self)\.(.+)$/.exec(callee);
      if (thisMatch) {
        const target = resolveMethod(owner, thisMatch[1]!);
        if (target) { callee = target; resolved = true; }
        else callee = thisMatch[1]!;
      } else if (!callee.includes(".")) {
        if (owner) {
          const target = resolveMethod(owner, callee);
          if (target && target !== decl.node.id) { callee = target; resolved = true; }
          else if (topLevelFunctions.has(callee)) { callee = topLevelFunctions.get(callee)!; resolved = true; }
          else if (types.has(callee)) { callee = types.get(callee)!.nodeId; resolved = true; }
        } else if (topLevelFunctions.has(callee)) {
          const target = topLevelFunctions.get(callee)!;
          if (target !== decl.node.id) { callee = target; resolved = true; }
        } else if (types.has(callee)) {
          callee = types.get(callee)!.nodeId;
          resolved = true;
        }
      } else {
        const [receiver, ...rest] = callee.split(".");
        if (rest.length === 1 && receiver) {
          const typeName = localVars.get(receiver) ?? owner?.fields.get(receiver) ?? receiver;
          const targetInfo = types.get(simpleTypeName(typeName));
          const target = resolveMethod(targetInfo, rest[0]!);
          if (target) { callee = target; resolved = true; }
        }
      }
      if (["if", "for", "while", "when", "return", "throw", "this", "super"].includes(callee.split(".").pop() ?? callee)) continue;
      pushRel(decl.node.id, callee, call.call_line ?? null, resolved);
    }
  }
  // Calls in property initializers attributed to class.
  for (const info of types.values()) {
    // Already resolved through field source? Keep class-level type edges only.
    void info;
  }

  return {
    relative_path: relativePath,
    language: "kotlin",
    nodes,
    relationships: dedupeRelationships(relationships),
    imports,
  };
}
