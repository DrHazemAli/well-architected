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

type JvmLanguage = "java" | "csharp";

const JAVA_MODIFIERS = new Set([
  "public", "private", "protected", "static", "final", "abstract", "synchronized", "native",
  "transient", "volatile", "strictfp", "default", "sealed", "non-sealed",
]);
const CSHARP_MODIFIERS = new Set([
  "public", "private", "protected", "internal", "static", "readonly", "const", "virtual",
  "override", "abstract", "sealed", "partial", "async", "extern", "unsafe", "new", "volatile",
  "ref", "event", "delegate", "required", "file",
]);
const CONTROL_OR_PRIMITIVE = new Set([
  "if", "for", "while", "switch", "catch", "return", "new", "throw", "else", "try", "using",
  "lock", "yield", "await", "typeof", "sizeof", "nameof", "int", "long", "short", "byte", "char",
  "boolean", "float", "double", "void", "var", "bool", "decimal", "string", "object", "uint",
  "ulong", "ushort", "sbyte", "nint", "nuint", "dynamic", "true", "false", "null",
]);

function maskJvmSource(text: string): string {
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
      while (j < text.length && !(text[j] === "*" && text[j + 1] === "/")) j += 1;
      j = Math.min(text.length, j + 2);
      for (let k = i; k < j; k += 1) out.push(text[k] === "\n" ? "\n" : " ");
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === "\\") { j += 2; continue; }
        if (text[j] === quote) { j += 1; break; }
        if (text[j] === "\n" && quote === "'") break;
        j += 1;
      }
      for (let k = i; k < j && k < text.length; k += 1) out.push(text[k] === "\n" ? "\n" : " ");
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

interface TypeInfo {
  name: string;
  nodeId: string;
  methods: Map<string, string>;
  bases: string[];
  fields: Map<string, string>;
  kind: string;
  typeParams: Set<string>;
}

interface ParserContext {
  relativePath: string;
  language: JvmLanguage;
  raw: string;
  masked: string;
  lines: string[];
  tokens: WikiToken[];
  packageName: string;
  nodes: WikiNode[];
  nodeIds: Map<string, WikiNode>;
  types: Map<string, TypeInfo>;
  relationships: CallRelationship[];
  imports: WikiImport[];
  declarations: Array<{
    node: WikiNode;
    bodyStart: number;
    bodyEnd: number;
  }>;
}

function skipAngle(tokens: readonly WikiToken[], start: number, limit: number): number {
  if (tokens[start]?.text !== "<") return start;
  let depth = 0;
  for (let i = start; i < limit; i += 1) {
    const text = tokens[i]!.text;
    if (text === "<") depth += 1;
    else if (text === ">") {
      depth -= 1;
      if (depth === 0) return i + 1;
    } else if (text === ";" || text === "{") return start;
  }
  return start;
}

function skipAnnotation(ctx: ParserContext, index: number): number {
  // `@Name` or `@Name(...)` (Java/Kotlin annotations).
  let i = index + 1;
  if (ctx.tokens[i]?.kind !== "identifier") return i;
  i += 1;
  while (ctx.tokens[i]?.text === "." && ctx.tokens[i + 1]?.kind === "identifier") i += 2;
  if (ctx.tokens[i]?.text === "(") i = matchBrace(ctx.tokens, i) + 1;
  return i;
}

function skipBalancedAttribute(ctx: ParserContext, index: number): number {
  if (ctx.tokens[index]?.text !== "[") return index;
  // C# attribute list; index signature in class bodies isn't at member start with identifier body typically.
  return matchBrace(ctx.tokens, index) + 1;
}

function parseModifiersAndAnnotations(
  ctx: ParserContext,
  start: number,
  limit: number,
  modifiers: Set<string>,
): { index: number; sawAny: boolean; declStartToken: number } {
  let i = start;
  let sawAny = false;
  const declStartToken = start;
  let changed = true;
  while (i < limit && changed) {
    changed = false;
    const token = ctx.tokens[i]!;
    if (token.text === "@" && ctx.tokens[i + 1]?.text !== "interface") {
      i = skipAnnotation(ctx, i);
      sawAny = true;
      changed = true;
      continue;
    }
    if (ctx.language === "csharp" && token.text === "[") {
      i = skipBalancedAttribute(ctx, i);
      sawAny = true;
      changed = true;
      continue;
    }
    if (modifiers.has(token.text)) {
      modifiers.add(token.text);
      i += 1;
      sawAny = true;
      changed = true;
      continue;
    }
    if (ctx.language === "java" && token.text === "non" && ctx.tokens[i + 1]?.text === "-" && ctx.tokens[i + 2]?.text === "sealed") {
      modifiers.add("non-sealed");
      i += 3;
      sawAny = true;
      changed = true;
      continue;
    }
  }
  return { index: i, sawAny, declStartToken };
}

function parseJvmTypeNames(tokens: readonly WikiToken[], start: number, end: number): string[] {
  // Extract base types from a comma-separated list, skipping generic arguments.
  const names: string[] = [];
  let i = start;
  while (i < end) {
    while (i < end && (tokens[i]!.text === "," || tokens[i]!.text === ":" || tokens[i]!.text === "<")) i += 1;
    if (i >= end) break;
    // Qualified name.
    const parts: string[] = [];
    const first = tokens[i]!;
    if (first.kind !== "identifier" && first.text !== "@") break;
    parts.push(first.text);
    i += 1;
    while (i < end) {
      if (tokens[i]!.text === "." && tokens[i + 1]?.kind === "identifier") {
        parts.push(tokens[i + 1]!.text);
        i += 2;
        continue;
      }
      if (tokens[i]!.text === "<") {
        const after = skipAngle(tokens, i, end);
        i = after > i ? after : i + 1;
        continue;
      }
      break;
    }
    const name = parts.join(".");
    if (name !== "" && !["class", "struct", "where", "extends", "implements"].includes(name)) names.push(name);
    // Skip to next comma at top-level.
    let depth = 0;
    while (i < end) {
      const t = tokens[i]!.text;
      if (t === "<" || t === "(" || t === "[") depth += 1;
      else if (t === ">" || t === ")" || t === "]") depth = Math.max(0, depth - 1);
      else if (t === "," && depth === 0) { i += 1; break; }
      // Stop constraints / base keyword.
      if (depth === 0 && (t === "where" || t === "extends" || t === "implements" || t === "permits" || t === "{")) break;
      i += 1;
    }
  }
  return names;
}

function firstTypeName(tokens: readonly WikiToken[]): string | null {
  // First non-modifier identifier sequence, ignoring annotations and generic params.
  const cleaned = stripAnnotations(tokens);
  let i = 0;
  while (i < cleaned.length) {
    const token = cleaned[i]!;
    if (token.text === "<") {
      const next = skipAngle(cleaned, i, cleaned.length);
      i = next > i ? next : i + 1;
      continue;
    }
    if (token.kind === "identifier") {
      const parts = [token.text];
      i += 1;
      while (i + 1 < cleaned.length && cleaned[i]!.text === "." && cleaned[i + 1]?.kind === "identifier") {
        parts.push(cleaned[i + 1]!.text);
        i += 2;
      }
      const name = parts.join(".");
      if (!CONTROL_OR_PRIMITIVE.has(name)) return name;
      return null;
    }
    i += 1;
  }
  return null;
}

function stripAnnotations(tokens: readonly WikiToken[]): WikiToken[] {
  const result: WikiToken[] = [];
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i]!;
    if (token.text === "@" && tokens[i + 1]?.text !== "interface") {
      i += 1;
      while (i < tokens.length) {
        if (tokens[i]!.kind === "identifier") i += 1;
        if (tokens[i]?.text === "." && tokens[i + 1]?.kind === "identifier") { i += 2; continue; }
        break;
      }
      if (tokens[i]?.text === "(") i = matchBrace(tokens, i) + 1;
      continue;
    }
    result.push(token);
    i += 1;
  }
  return result;
}

function collectParameterNamesAndTypes(paramTokens: readonly WikiToken[]): { names: string[]; types: Map<string, string> } {
  const names: string[] = [];
  const types = new Map<string, string>();
  const parts: WikiToken[][] = [];
  let current: WikiToken[] = [];
  let depth = 0;
  for (const token of stripAnnotations(paramTokens)) {
    if (token.text === "(" || token.text === "[" || token.text === "<" || token.text === "{") depth += 1;
    else if (token.text === ")" || token.text === "]" || token.text === ">" || token.text === "}") depth = Math.max(0, depth - 1);
    if (token.text === "," && depth === 0) {
      if (current.length > 0) parts.push(current);
      current = [];
      continue;
    }
    current.push(token);
  }
  if (current.length > 0) parts.push(current);
  for (const rawParts of parts) {
    // Drop default values and parameter modifiers/annotations.
    let end = rawParts.length;
    let depth2 = 0;
    for (let i = 0; i < rawParts.length; i += 1) {
      const t = rawParts[i]!.text;
      if (t === "<" || t === "(" || t === "[") depth2 += 1;
      else if (t === ">" || t === ")" || t === "]") depth2 -= 1;
      if (t === "=" && depth2 === 0) { end = i; break; }
    }
    const slice = rawParts.slice(0, end).filter((token, index) => {
      const t = token.text;
      if (t === "@") return false;
      if (["final", "ref", "out", "in", "params", "this", "scoped"].includes(t)) return false;
      if (t === "." || t === ",") return false;
      void index;
      return true;
    });
    if (slice.length === 0) continue;
    const nameToken = slice[slice.length - 1];
    if (!nameToken || nameToken.kind !== "identifier") continue;
    const name = nameToken.text;
    names.push(name);
    const typeTokens = slice.slice(0, -1);
    if (typeTokens.length > 0) {
      const typeName = firstTypeName(typeTokens);
      if (typeName) types.set(name, typeName.split(".").pop() ?? typeName);
    }
  }
  return { names, types };
}

function parseImportsForJvm(ctx: ParserContext): WikiImport[] {
  const imports: WikiImport[] = [];
  const lines = ctx.lines;
  lines.forEach((raw, index) => {
    const trimmed = raw.trim();
    if (ctx.language === "java") {
      const match = /^import\s+(?:static\s+)?([\w.]+)(\.\*)?\s*;/.exec(trimmed);
      if (match) {
        const full = match[1]!;
        const last = full.split(".").pop()!;
        imports.push({ source: full, imported: match[2] ? undefined : last, local: last, line: index + 1 });
      }
    } else {
      const match = /^(?:global\s+)?using\s+(?:(?:static|alias)\s+)?([\w.]+)(?:\s*=\s*[\w.]+)?\s*;/.exec(trimmed);
      if (match) {
        const full = match[1]!;
        const last = full.split(".").pop()!;
        imports.push({ source: full, local: last, line: index + 1 });
      }
    }
  });
  return imports;
}

function buildTypeInfo(
  ctx: ParserContext,
  name: string,
  nodeId: string,
  kind: string,
  bases: string[],
): TypeInfo {
  const existing = ctx.types.get(name);
  if (existing) return existing;
  const info: TypeInfo = { name, nodeId, methods: new Map(), bases, fields: new Map(), kind, typeParams: new Set() };
  ctx.types.set(name, info);
  return info;
}

function addRelationship(
  ctx: ParserContext,
  caller: string,
  callee: string,
  line: number | null,
  resolved: boolean,
): void {
  if (!callee || caller === callee) return;
  ctx.relationships.push({ caller, callee, call_line: line, is_resolved: resolved });
}

function parseTypeDeclaration(
  ctx: ParserContext,
  keywordIndex: number,
  declStartIndex: number,
  parent: TypeInfo | null,
  namespacePrefix: string,
): number {
  const keyword = ctx.tokens[keywordIndex]!.text;
  let i = keywordIndex + 1;
  let kind = keyword;
  if (keyword === "record" && (ctx.tokens[i]?.text === "class" || ctx.tokens[i]?.text === "struct")) {
    kind = ctx.tokens[i]!.text === "struct" ? "record struct" : "record";
    i += 1;
  } else if (keyword === "record") {
    kind = "record";
  }
  if (keyword === "annotation") kind = "annotation";
  let nameToken = ctx.tokens[i];
  if (!nameToken || nameToken.kind !== "identifier") return i + 1;
  const name = nameToken.text;
  i += 1;
  // Generic parameters `<T, U extends X>`.
  const typeParameters = new Set<string>();
  if (ctx.tokens[i]?.text === "<") {
    let depth = 0;
    let current: string | null = null;
    for (; i < ctx.tokens.length; i += 1) {
      const text = ctx.tokens[i]!.text;
      if (text === "<") {
        depth += 1;
        if (depth === 1) current = null;
        continue;
      }
      if (text === ">") {
        depth -= 1;
        if (current) typeParameters.add(current);
        if (depth === 0) { i += 1; break; }
        continue;
      }
      if (depth === 1) {
        if (text === ",") { if (current) typeParameters.add(current); current = null; }
        else if (current === null && ctx.tokens[i]!.kind === "identifier") current = text;
        else if (text === "extends" || text === "super") current = null;
      }
    }
  }
  // Header: record/primary constructor params, bases.
  const bases: string[] = [];
  let headerParamTokens: WikiToken[] = [];
  let sawBody = false;
  let bodyOpen = i;
  let bodyClose = i;
  while (i < ctx.tokens.length) {
    const token = ctx.tokens[i]!;
    if (token.text === "(") {
      // Primary/record constructor parameter list before the body.
      const close = matchBrace(ctx.tokens, i);
      if (headerParamTokens.length === 0) headerParamTokens = ctx.tokens.slice(i + 1, close);
      i = close + 1;
      continue;
    }
    if (token.text === "extends" || token.text === "implements") {
      let end = i + 1;
      let depth = 0;
      while (end < ctx.tokens.length) {
        const t = ctx.tokens[end]!.text;
        if (t === "(" || t === "<" || t === "[") depth += 1;
        else if (t === ")" || t === ">" || t === "]") depth = Math.max(0, depth - 1);
        if (depth === 0 && (t === "extends" || t === "implements" || t === "permits" || t === "where" || t === "{" || t === ":")) break;
        end += 1;
      }
      bases.push(...parseJvmTypeNames(ctx.tokens, i + 1, end));
      i = end;
      continue;
    }
    if (ctx.language === "csharp" && token.text === ":") {
      let end = i + 1;
      let depth = 0;
      while (end < ctx.tokens.length) {
        const t = ctx.tokens[end]!.text;
        if (t === "(" || t === "<" || t === "[") depth += 1;
        else if (t === ")" || t === ">" || t === "]") depth = Math.max(0, depth - 1);
        if (depth === 0 && (t === "{" || t === "where" || t === ";")) break;
        // Primary constructor base `Base(...)`.
        end += 1;
      }
      bases.push(...parseJvmTypeNames(ctx.tokens, i + 1, end));
      i = end;
      continue;
    }
    if (token.text === "permits") {
      while (i < ctx.tokens.length && ctx.tokens[i]!.text !== "{") i += 1;
      continue;
    }
    if (token.text === "where" && ctx.language === "csharp") {
      // Skip constraints until body.
      while (i < ctx.tokens.length && ctx.tokens[i]!.text !== "{") i += 1;
      continue;
    }
    if (token.text === "{") {
      sawBody = true;
      bodyOpen = i;
      bodyClose = matchBrace(ctx.tokens, i);
      break;
    }
    if (token.text === ";") break;
    i += 1;
  }

  const declStart = ctx.tokens[declStartIndex] ?? ctx.tokens[keywordIndex]!;
  const startLine = declStart.line;
  const endLine = sawBody ? ctx.tokens[bodyClose]!.line : ctx.tokens[Math.max(i - 1, keywordIndex)]!.line;

  let componentType = kind;
  let nodeType = kind;
  if (kind === "class") {
    const modifiers = new Set<string>();
    for (let k = declStartIndex; k < keywordIndex; k += 1) modifiers.add(ctx.tokens[k]!.text);
    if (ctx.language === "java") {
      nodeType = modifiers.has("abstract") ? "abstract class" : "class";
      componentType = "class";
    } else {
      nodeType = modifiers.has("static") ? "static class" : modifiers.has("abstract") ? "abstract class" : "class";
      componentType = "class";
    }
  } else if (kind === "interface") {
    componentType = "interface"; nodeType = "interface";
  } else if (kind === "enum") {
    componentType = "enum"; nodeType = "enum";
  } else if (kind === "record" || kind === "record struct") {
    componentType = "class"; nodeType = kind;
  } else if (kind === "struct") {
    componentType = "struct"; nodeType = "struct";
  } else if (kind === "annotation") {
    componentType = "interface"; nodeType = "annotation";
  } else if (kind === "delegate") {
    componentType = "delegate"; nodeType = "delegate";
  }

  // Delegates have no body: `delegate ReturnType Name(params);`
  if (kind === "delegate" || !sawBody) {
    const endIndex = headerIndexSemicolon(ctx.tokens, i);
    if (kind === "delegate") {
      // Find declared name: identifier immediately before first top-level `(`.
      let parenIndex = i;
      while (parenIndex < endIndex && ctx.tokens[parenIndex]!.text !== "(") parenIndex += 1;
      const delegateName = ctx.tokens[parenIndex - 1];
      if (delegateName?.kind === "identifier") {
        const id = `${ctx.relativePath}::${delegateName.text}`;
        const node = makeNode({
          relativePath: ctx.relativePath,
          name: delegateName.text,
          logicalName: delegateName.text,
          componentType: "delegate",
          nodeType: "delegate",
          language: ctx.language,
          lines: ctx.lines,
          startLine,
          endLine: ctx.tokens[Math.max(i, endIndex - 1)]?.line ?? startLine,
          qualifiedName: namespacePrefix ? `${namespacePrefix}.${delegateName.text}` : delegateName.text,
          displayName: `delegate ${delegateName.text}`,
          docstring: precedingDocstring(ctx.lines, startLine),
        });
        if (!ctx.nodeIds.has(id)) {
          ctx.nodes.push(node);
          ctx.nodeIds.set(id, node);
        }
      }
      return endIndex + (ctx.tokens[endIndex]?.text === ";" ? 1 : 0);
    }
    if (kind === "record" || kind === "record struct") {
      // Bodyless positional record declaration (C# `record R(int X);`).
      const ownerPrefix = parent ? `${parent.name}.` : "";
      const logicalName = `${ownerPrefix}${name}`;
      const id = `${ctx.relativePath}::${logicalName}`;
      const endLine2 = ctx.tokens[endIndex]?.line ?? startLine;
      const classNode = makeNode({
        relativePath: ctx.relativePath,
        name: logicalName,
        logicalName,
        componentType: "class",
        nodeType: kind,
        language: ctx.language,
        lines: ctx.lines,
        startLine,
        endLine: endLine2,
        baseClasses: bases.length > 0 ? bases : null,
        className: parent ? parent.name : null,
        qualifiedName: namespacePrefix ? `${namespacePrefix}.${logicalName}` : logicalName,
        displayName: `record ${logicalName}`,
        docstring: precedingDocstring(ctx.lines, startLine),
      });
      if (!ctx.nodeIds.has(id)) {
        ctx.nodes.push(classNode);
        ctx.nodeIds.set(id, classNode);
        const classInfo = buildTypeInfo(ctx, name, id, "class", bases.map((base) => base.split(".").pop() ?? base));
        if (headerParamTokens.length > 0) {
          const params = collectParameterNamesAndTypes(headerParamTokens);
          for (const [paramName, typeName] of params.types) {
            classInfo.fields.set(paramName, typeName);
            addRelationship(ctx, id, typeName, startLine, false);
          }
        }
        for (const base of bases) {
          const simple = base.split(".").pop() ?? base;
          if (!typeParameters.has(base)) addRelationship(ctx, id, base, startLine, ctx.types.has(simple) && ctx.types.get(simple)!.nodeId !== id);
        }
      }
    }
    return endIndex + (ctx.tokens[endIndex]?.text === ";" ? 1 : 0);
  }

  const ownerPrefix = parent ? `${parent.name}.` : "";
  const logicalName = `${ownerPrefix}${name}`;
  const id = `${ctx.relativePath}::${logicalName}`;
  const classNode = makeNode({
    relativePath: ctx.relativePath,
    name: logicalName,
    logicalName,
    componentType,
    nodeType,
    language: ctx.language,
    lines: ctx.lines,
    startLine,
    endLine,
    baseClasses: bases.length > 0 ? bases : null,
    className: parent ? parent.name : null,
    qualifiedName: namespacePrefix ? `${namespacePrefix}.${logicalName}` : logicalName,
    displayName: `${nodeType} ${logicalName}`,
    docstring: precedingDocstring(ctx.lines, startLine),
  });
  let classInfo = ctx.types.get(name);
  if (!ctx.nodeIds.has(id)) {
    ctx.nodes.push(classNode);
    ctx.nodeIds.set(id, classNode);
    classInfo = buildTypeInfo(ctx, name, id, componentType, bases.map((base) => base.split(".").pop() ?? base));
  } else {
    classInfo = buildTypeInfo(ctx, name, classNode.id, componentType, bases.map((base) => base.split(".").pop() ?? base));
  }
  for (const tp of typeParameters) classInfo.typeParams.add(tp);
  for (const base of bases) {
    const simple = base.split(".").pop() ?? base;
    if (CONTROL_OR_PRIMITIVE.has(base) || typeParameters.has(base)) continue;
    addRelationship(ctx, classNode.id, base, startLine, ctx.types.has(simple) && ctx.types.get(simple)!.nodeId !== classNode.id);
  }
  // Record component/primary-constructor field types.
  if (headerParamTokens.length > 0) {
    const params = collectParameterNamesAndTypes(headerParamTokens);
    for (const [paramName, typeName] of params.types) {
      classInfo.fields.set(paramName, typeName);
      if (!typeParameters.has(typeName)) addRelationship(ctx, classNode.id, typeName, startLine, false);
    }
  }

  parseClassBody(ctx, bodyOpen + 1, bodyClose, classInfo, name);
  let next = bodyClose + 1;
  if (ctx.tokens[next]?.text === ";") next += 1;
  return next;
}

function headerIndexSemicolon(tokens: readonly WikiToken[], start: number): number {
  let depth = 0;
  for (let i = start; i < tokens.length; i += 1) {
    const t = tokens[i]!.text;
    if (t === "(" || t === "[" || t === "{") depth += 1;
    else if (t === ")" || t === "]" || t === "}") depth = Math.max(0, depth - 1);
    else if (t === ";" && depth === 0) return i;
  }
  return tokens.length - 1;
}

function skipFieldExpression(ctx: ParserContext, start: number, limit: number): number {
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  for (let i = start; i < limit; i += 1) {
    const t = ctx.tokens[i]!.text;
    if (t === "(") paren += 1;
    else if (t === ")") paren = Math.max(0, paren - 1);
    else if (t === "[") bracket += 1;
    else if (t === "]") bracket = Math.max(0, bracket - 1);
    else if (t === "{") brace += 1;
    else if (t === "}") brace = Math.max(0, brace - 1);
    else if (t === ";" && paren === 0 && bracket === 0 && brace === 0) return i + 1;
  }
  return limit;
}

function parseClassBody(
  ctx: ParserContext,
  bodyStart: number,
  bodyEnd: number,
  classInfo: TypeInfo,
  simpleClassName: string,
): void {
  const languageModifiers = ctx.language === "java" ? JAVA_MODIFIERS : CSHARP_MODIFIERS;
  let i = bodyStart;
  while (i < bodyEnd) {
    const token = ctx.tokens[i]!;
    if (token.text === ";" || token.text === ",") { i += 1; continue; }
    // Enum constants before the first `;`.
    if (classInfo.kind === "enum") {
      // Enum constant declarations are comma-separated at the top of the body
      // until a `;`; nested method/field declarations only follow it.
      const nextSemicolon = findTopLevelSemicolon(ctx.tokens, i, bodyEnd);
      const nextBrace = findTopLevelToken(ctx.tokens, i, bodyEnd, "{");
      if (nextBrace < 0 && nextSemicolon < bodyEnd) {
        // No methods/fields after; skip constants.
        i = bodyEnd;
        break;
      }
      if (nextSemicolon < bodyEnd && (nextBrace < 0 || nextSemicolon < nextBrace)) {
        // Constants section ends here; check whether it contained declarations before semicolon.
        // For a normal enum constant list, skip directly to after the semicolon.
        const segment = ctx.tokens.slice(i, nextSemicolon).map((item) => item.text);
        const looksLikeMember = segment.some((text) => text === "public" || text === "private" || text === "static" || text === "void");
        if (!looksLikeMember) {
          i = nextSemicolon + 1;
          continue;
        }
      }
    }
    const declStart = i;
    const modifiers = new Set<string>(languageModifiers);
    const pre = parseModifiersAndAnnotations(ctx, i, bodyEnd, modifiers);
    i = pre.index;
    if (i >= bodyEnd) break;
    const current = ctx.tokens[i]!;
    // Empty member with block (instance/static initializer).
    if (current.text === "{") {
      i = matchBrace(ctx.tokens, i) + 1;
      continue;
    }
    // Nested type declaration.
    if (["class", "interface", "enum", "record", "struct"].includes(current.text)) {
      i = parseTypeDeclaration(ctx, i, declStart, classInfo, classInfo.name);
      continue;
    }
    // Annotation declaration `@interface Name`.
    if (current.text === "@" && ctx.tokens[i + 1]?.text === "interface") {
      const fakeIndex = i + 1;
      i = parseTypeDeclaration(ctx, fakeIndex, declStart, classInfo, classInfo.name);
      continue;
    }
    if (current.text === "delegate" || (modifiers.has("delegate") && current.text === "delegate")) {
      i = parseTypeDeclaration(ctx, i, declStart, classInfo, classInfo.name);
      continue;
    }
    if (current.text === "delegate") {
      i = parseTypeDeclaration(ctx, i, declStart, classInfo, classInfo.name);
      continue;
    }

    // Header scan until first top-level `(`, `{`, `;`, `=`, or `,`.
    const memberStart = i;
    let j = i;
    let angle = 0;
    let bracket = 0;
    let stop = "";
    for (; j < bodyEnd; j += 1) {
      const t = ctx.tokens[j]!.text;
      if (t === "[" && angle === 0) bracket += 1;
      else if (t === "]" && bracket > 0) bracket -= 1;
      else if (t === "<" && bracket === 0) angle += 1;
      else if (t === ">" && angle > 0) angle -= 1;
      if (angle > 0 || bracket > 0) continue;
      if (t === "(" || t === "{" || t === ";" || t === "=" || t === ",") {
        stop = t;
        break;
      }
    }
    void memberStart;
    if (j >= bodyEnd) break;
    if (stop === "(") {
      let methodNameToken = ctx.tokens[j - 1];
      const methodTypeParams = new Set<string>();
      let methodNameEnd = j - 1;
      if (methodNameToken?.text === ">") {
        let depth = 0;
        let open = -1;
        for (let k = j - 1; k >= i; k -= 1) {
          const t = ctx.tokens[k]!.text;
          if (t === ">") depth += 1;
          else if (t === "<") { depth -= 1; if (depth === 0) { open = k; break; } }
        }
        if (open > i && ctx.tokens[open - 1]?.kind === "identifier") {
          methodNameToken = ctx.tokens[open - 1];
          methodNameEnd = open - 1;
          for (let k = open + 1; k < j - 1; k += 1) {
            const t = ctx.tokens[k]!;
            if (t.kind === "identifier" && !["extends", "super", "where"].includes(t.text)) methodTypeParams.add(t.text);
          }
        }
      }
      const nameToken = methodNameToken;
      if (!nameToken || nameToken.kind !== "identifier") {
        // Operator overload or complex declarator: skip safely.
        const close = matchBrace(ctx.tokens, j);
        const after = ctx.tokens[close + 1]?.text === "{" ? matchBrace(ctx.tokens, close + 1) + 1 : skipFieldExpression(ctx, close + 1, bodyEnd);
        i = Math.max(after, close + 1);
        continue;
      }
      const methodName = nameToken.text;
      const prefixTokens = ctx.tokens.slice(i, methodNameEnd);
      // Strip method type parameters for constructor detection.
      let prefixNoGenerics = prefixTokens;
      if (prefixNoGenerics[0]?.text === "<") {
        let depth = 0;
        let k = 0;
        for (; k < prefixNoGenerics.length; k += 1) {
          const t = prefixNoGenerics[k]!.text;
          if (t === "<") depth += 1;
          else if (t === ">") { depth -= 1; if (depth === 0) { k += 1; break; } }
          if (depth >= 1 && prefixNoGenerics[k]!.kind === "identifier" && !["extends", "super"].includes(t)) methodTypeParams.add(t);
        }
        prefixNoGenerics = prefixNoGenerics.slice(k);
      }
      const prefixIsEmpty = prefixNoGenerics.length === 0;
      const isConstructor = prefixIsEmpty && methodName === simpleClassName;
      const closeParenIndex = matchBrace(ctx.tokens, j);
      const paramTokens = ctx.tokens.slice(j + 1, closeParenIndex);
      const { names: paramNames, types: paramTypes } = collectParameterNamesAndTypes(paramTokens);
      // Find body / semicolon / expression body after params.
      let after = closeParenIndex + 1;
      let bodyOpen = -1;
      let bodyClose = -1;
      let expressionStart = -1;
      let expressionEnd = -1;
      let endTokenIndex = closeParenIndex;
      let depthParen = 0;
      let sawThrowsOrClause = false;
      while (after < bodyEnd) {
        const t = ctx.tokens[after]!.text;
        if (t === "(") depthParen += 1;
        else if (t === ")") depthParen = Math.max(0, depthParen - 1);
        if (depthParen === 0 && t === "{") { bodyOpen = after; bodyClose = matchBrace(ctx.tokens, after); endTokenIndex = bodyClose; break; }
        if (depthParen === 0 && t === ";" && !sawThrowsOrClause) { endTokenIndex = after; after += 1; break; }
        if (depthParen === 0 && t === "=>") { expressionStart = after + 1; break; }
        if (depthParen === 0 && t === ";" && sawThrowsOrClause) { endTokenIndex = after; after += 1; break; }
        if (t === "throws" || t === "where" || t === ":") sawThrowsOrClause = true;
        if (t === "{" && depthParen > 0) { /* lambda default in annotation? */ }
        after += 1;
      }
      if (expressionStart >= 0) {
        expressionEnd = findTopLevelSemicolon(ctx.tokens, expressionStart, bodyEnd);
        endTokenIndex = expressionEnd;
        after = Math.min(bodyEnd, expressionEnd + 1);
      }
      // Validate it is a real method/constructor and not a strange block.
      if (!isConstructor && prefixNoGenerics.length === 0 && methodName !== simpleClassName) {
        // Call-like field initializer not preceded by `=` shouldn't happen; skip.
        i = after;
        continue;
      }
      const logicalName = `${classInfo.name}.${methodName}`;
      const id = `${ctx.relativePath}::${logicalName}`;
      const startLine = ctx.tokens[declStart]?.line ?? nameToken.line;
      const endLine = ctx.tokens[endTokenIndex]?.line ?? nameToken.line;
      const startOffset = ctx.tokens[bodyOpen]?.end ?? 0;
      const endOffset = bodyClose >= 0 ? ctx.tokens[bodyClose]!.start : 0;
      const expressionEndOffset = expressionEnd >= 0 ? ctx.tokens[expressionEnd]!.start : 0;
      const expressionStartOffset = expressionStart >= 0 ? ctx.tokens[expressionStart]!.start : 0;
      const node = makeNode({
        relativePath: ctx.relativePath,
        name: logicalName,
        logicalName,
        componentType: "method",
        nodeType: "method",
        language: ctx.language,
        lines: ctx.lines,
        startLine,
        endLine,
        parameters: parseParameters(ctx.raw.slice(
          ctx.tokens[j]!.end,
          ctx.tokens[closeParenIndex]?.start ?? ctx.tokens[j]!.end,
        )),
        className: classInfo.name,
        qualifiedName: `${classInfo.name}.${logicalName}`,
        displayName: `method ${logicalName}`,
        docstring: precedingDocstring(ctx.lines, startLine),
      });
      if (!ctx.nodeIds.has(id)) {
        ctx.nodes.push(node);
        ctx.nodeIds.set(id, node);
      }
      classInfo.methods.set(methodName, id);
      for (const [paramName, typeName] of paramTypes) classInfo.fields.set(paramName, typeName);
      void paramNames;
      if (bodyOpen >= 0 || expressionStart >= 0) {
        const callStart = bodyOpen >= 0 ? startOffset : expressionStartOffset;
        const callEnd = bodyOpen >= 0 ? endOffset : expressionEndOffset;
        ctx.declarations.push({ node, bodyStart: callStart, bodyEnd: callEnd });
      }
      // Type edges for parameter types (generic type parameters and annotations excluded).
      for (const [, typeName] of paramTypes) {
        if (!CONTROL_OR_PRIMITIVE.has(typeName) && !classInfo.typeParams.has(typeName) && !methodTypeParams.has(typeName) && !typeName.startsWith("@")) {
          addRelationship(ctx, node.id, typeName, startLine, false);
        }
      }
      i = Math.max(after, endTokenIndex + 1);
      continue;
    }

    // Field / property / event.
    const headerTokens = ctx.tokens.slice(i, j);
    const propertyBlock = stop === "{";
    if (propertyBlock) {
      // C# property / indexer with accessor block.
      const close = matchBrace(ctx.tokens, j);
      const typeName = firstTypeName(headerTokens);
      if (typeName && !classInfo.typeParams.has(typeName)) {
        addRelationship(ctx, classInfo.nodeId, typeName, ctx.tokens[declStart]?.line ?? token.line, false);
        // Associate property name (last identifier before `{`) with its type.
        const nameTokens = headerTokens.filter((item) => item.kind === "identifier");
        const propertyName = nameTokens[nameTokens.length - 1]?.text;
        if (propertyName) classInfo.fields.set(propertyName, typeName.split(".").pop() ?? typeName);
        // Calls in expression-bodied accessors: `get => Foo();`
        for (let k = j + 1; k < close; k += 1) {
          if (ctx.tokens[k]!.text === "=>") {
            const stmtEnd = findTopLevelSemicolon(ctx.tokens, k + 1, close);
            ctx.declarations.push({
              node: classNodeForType(ctx, classInfo) ?? ctx.nodeIds.get(classInfo.nodeId)!,
              bodyStart: ctx.tokens[k]!.end,
              bodyEnd: ctx.tokens[stmtEnd]?.start ?? ctx.tokens[close]!.start,
            });
            break;
          }
        }
      }
      let after = close + 1;
      if (ctx.tokens[after]?.text === "=") after = skipFieldExpression(ctx, after, bodyEnd);
      i = after;
      continue;
    }
    // If headerTokens contain no identifier (weird), skip statement.
    if (headerTokens.length === 0) {
      i = skipFieldExpression(ctx, j, bodyEnd);
      continue;
    }
    const typeName = firstTypeName(headerTokens);
    const identifierTokens = headerTokens.filter((item) => item.kind === "identifier");
    // Variable name is the last identifier before `=`, `;`, or `,`.
    const variableName = identifierTokens[identifierTokens.length - 1]?.text ?? "";
    if (typeName) {
      const line = ctx.tokens[declStart]?.line ?? token.line;
      if (!classInfo.typeParams.has(typeName)) addRelationship(ctx, classInfo.nodeId, typeName, line, false);
      if (variableName) classInfo.fields.set(variableName, typeName.split(".").pop() ?? typeName);
    }
    i = skipFieldExpression(ctx, j, bodyEnd);
  }
}

function classNodeForType(ctx: ParserContext, info: TypeInfo): WikiNode | undefined {
  return ctx.nodeIds.get(info.nodeId);
}

function findTopLevelSemicolon(tokens: readonly WikiToken[], start: number, limit: number): number {
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  for (let i = start; i < limit; i += 1) {
    const t = tokens[i]!.text;
    if (t === "(") paren += 1;
    else if (t === ")") paren = Math.max(0, paren - 1);
    else if (t === "[") bracket += 1;
    else if (t === "]") bracket = Math.max(0, bracket - 1);
    else if (t === "{") brace += 1;
    else if (t === "}") brace = Math.max(0, brace - 1);
    else if (t === ";" && paren === 0 && bracket === 0 && brace === 0) return i;
  }
  return limit;
}

function findTopLevelToken(tokens: readonly WikiToken[], start: number, limit: number, needle: string): number {
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  for (let i = start; i < limit; i += 1) {
    const t = tokens[i]!.text;
    if (t === "(") paren += 1;
    else if (t === ")") paren = Math.max(0, paren - 1);
    else if (t === "[") bracket += 1;
    else if (t === "]") bracket = Math.max(0, bracket - 1);
    else if (t === "{") {
      if (needle === "{" && paren === 0 && bracket === 0 && brace === 0) return i;
      brace += 1;
    } else if (t === "}") brace = Math.max(0, brace - 1);
    else if (t === needle && paren === 0 && bracket === 0 && brace === 0) return i;
  }
  return -1;
}

export function analyzeJvmFile(relativePath: string, text: string, language: JvmLanguage): AnalyzedFile {
  if (text.trim() === "") return { relative_path: relativePath, language, nodes: [], relationships: [], imports: [] };
  const masked = maskJvmSource(text);
  const tokens = tokenize(masked).filter((token) => token.kind !== "newline");
  const lines = linesOf(text);
  let packageName = "";
  if (language === "java") {
    const pkg = /^\s*package\s+([\w.]+)\s*;/m.exec(masked);
    if (pkg) packageName = pkg[1]!;
  }
  const ctx: ParserContext = {
    relativePath,
    language,
    raw: text,
    masked,
    lines,
    tokens,
    packageName,
    nodes: [],
    nodeIds: new Map(),
    types: new Map(),
    relationships: [],
    imports: [],
    declarations: [],
  };
  ctx.imports = parseImportsForJvm(ctx);

  const modifiers = language === "java" ? JAVA_MODIFIERS : CSHARP_MODIFIERS;
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i]!;
    if (token.text === ";") { i += 1; continue; }
    // C# file-scoped namespace `namespace X;`
    if (token.text === "package" && language === "java") {
      i = findTopLevelSemicolon(tokens, i, tokens.length) + 1;
      continue;
    }
    if (token.text === "import" && language === "java") {
      i = findTopLevelSemicolon(tokens, i, tokens.length) + 1;
      continue;
    }
    if (token.text === "using" && language === "csharp") {
      i = findTopLevelSemicolon(tokens, i, tokens.length) + 1;
      continue;
    }
    if (token.text === "namespace" && language === "csharp") {
      let j = i + 1;
      const parts: string[] = [];
      while (j < tokens.length && tokens[j]!.text !== "{" && tokens[j]!.text !== ";") {
        if (tokens[j]!.kind === "identifier") parts.push(tokens[j]!.text);
        j += 1;
      }
      if (tokens[j]?.text === "{") {
        const close = matchBrace(tokens, j);
        // Parse namespace contents recursively by temporarily slicing: emulate by
        // parsing declarations inside using a nested context view.
        const savedTokens = ctx.tokens;
        const innerTokens = savedTokens.slice(j + 1, close);
        // Offset line numbers are already absolute, offsets are absolute.
        const innerCtx: ParserContext = { ...ctx, tokens: innerTokens, nodes: ctx.nodes, nodeIds: ctx.nodeIds, types: ctx.types, relationships: ctx.relationships, declarations: ctx.declarations, packageName: parts.join(".") };
        parseCsharpNamespaceBody(innerCtx, modifiers);
        i = close + 1;
        continue;
      }
      i = findTopLevelSemicolon(tokens, i, tokens.length) + 1;
      continue;
    }
    const declStart = i;
    const mods = new Set<string>(modifiers);
    const pre = parseModifiersAndAnnotations(ctx, i, tokens.length, mods);
    i = pre.index;
    if (i >= tokens.length) break;
    const current = tokens[i]!;
    if (["class", "interface", "enum", "record", "struct"].includes(current.text)) {
      i = parseTypeDeclaration(ctx, i, declStart, null, packageName);
      continue;
    }
    if (current.text === "@" && tokens[i + 1]?.text === "interface") {
      i = parseTypeDeclaration(ctx, i + 1, declStart, null, packageName);
      continue;
    }
    if (current.text === "delegate") {
      i = parseTypeDeclaration(ctx, i, declStart, null, packageName);
      continue;
    }
    if (current.text === "{") { i = matchBrace(tokens, i) + 1; continue; }
    // Skip unexpected top-level statement.
    i = findTopLevelSemicolon(tokens, i, tokens.length) + 1;
    if (i <= declStart) i = declStart + 1;
  }

  // Extract calls from declaration bodies after all types/methods are known.
  const methodInfoByNode = new Map<string, TypeInfo>();
  for (const info of ctx.types.values()) {
    for (const methodId of info.methods.values()) methodInfoByNode.set(methodId, info);
  }
  const resolveMethod = (classInfo: TypeInfo | undefined, method: string): { id: string; info?: TypeInfo } | null => {
    if (!classInfo) return null;
    const direct = classInfo.methods.get(method);
    if (direct) return { id: direct, info: classInfo };
    const seen = new Set<string>();
    const queue = [...classInfo.bases];
    while (queue.length > 0) {
      const base = queue.shift()!;
      const simple = base.split(".").pop() ?? base;
      if (seen.has(simple)) continue;
      seen.add(simple);
      const baseInfo = ctx.types.get(simple);
      if (!baseInfo) continue;
      if (baseInfo.methods.has(method)) return { id: baseInfo.methods.get(method)!, info: baseInfo };
      queue.push(...baseInfo.bases);
    }
    return null;
  };

  const resolveBaseMethod = (classInfo: TypeInfo | undefined, method: string): { id: string } | null => {
    if (!classInfo) return null;
    const visited = new Set<string>();
    const queue = [...classInfo.bases];
    while (queue.length > 0) {
      const base = queue.shift()!;
      const simple = base.split(".").pop() ?? base;
      if (visited.has(simple)) continue;
      visited.add(simple);
      const baseInfo = ctx.types.get(simple);
      if (!baseInfo) continue;
      if (baseInfo.methods.has(method)) return { id: baseInfo.methods.get(method)! };
      queue.push(...baseInfo.bases);
    }
    return null;
  };

  const seen = new Set<string>();
  const pushRel = (caller: string, callee: string, line: number | null, resolved: boolean): void => {
    if (!callee || caller === callee) return;
    const key = `${caller}\u0000${callee}`;
    if (seen.has(key)) return;
    seen.add(key);
    ctx.relationships.push({ caller, callee, call_line: line, is_resolved: resolved });
  };

  for (const decl of ctx.declarations) {
    const classInfo = methodInfoByNode.get(decl.node.id) ?? ctx.types.get(decl.node.class_name ?? "");
    const slice = ctx.raw.slice(decl.bodyStart, decl.bodyEnd);
    const offset = lineAt(ctx.raw, decl.bodyStart) - 1;
    const localVars = new Map<string, string>();
    for (const match of slice.matchAll(/\b([A-Z][A-Za-z0-9_$.]*(?:<[^>{};=]*>)?)\s+([a-zA-Z_$][\w$]*)\s*(?==|;|,|\))/g)) {
      const typeName = match[1]!.split("<")[0]!.split(".").pop()!;
      localVars.set(match[2]!, typeName);
    }
    for (const match of slice.matchAll(/\b([A-Z][A-Za-z0-9_$.]*)\s+([a-zA-Z_$][\w$]*)\s*=\s*new\s+([A-Z][A-Za-z0-9_$.]*)/g)) {
      localVars.set(match[2]!, match[3]!.split(".").pop()!);
    }
    const calls = extractCallSites(slice, decl.node.id, { startLineOffset: offset });
    for (const call of calls) {
      let callee = call.callee;
      let resolved = call.is_resolved;
      const thisMatch = /^(?:this|base|super)\.(.+)$/.exec(callee);
      if (thisMatch) {
        const method = thisMatch[1]!;
        if (callee.startsWith("this.")) {
          const target = resolveMethod(classInfo, method);
          if (target) { callee = target.id; resolved = true; }
          else { callee = method; }
        } else {
          const target = resolveBaseMethod(classInfo, method);
          if (target) { callee = target.id; resolved = true; }
          else { callee = method; }
        }
      } else if (!callee.includes(".") && classInfo) {
        const target = resolveMethod(classInfo, callee);
        if (target) { callee = target.id; resolved = true; }
      } else if (callee.includes(".")) {
        const [receiver, ...rest] = callee.split(".");
        if (rest.length === 1 && receiver) {
          const receiverType = localVars.get(receiver) ?? classInfo?.fields.get(receiver) ?? receiver;
          const targetInfo = ctx.types.get(receiverType.split(".").pop() ?? receiverType) ?? ctx.types.get(receiver);
          const target = resolveMethod(targetInfo, rest[0]!);
          if (target) { callee = target.id; resolved = true; }
        }
      }
      // Filter obvious control keywords/language builtins that leaked as calls.
      if (["if", "for", "while", "switch", "catch", "return", "throw", "new", "super", "this"].includes(callee.split(".").pop() ?? callee)) continue;
      pushRel(decl.node.id, callee, call.call_line ?? null, resolved);
    }
    // `new Type(...)` class-level dependency edges.
    if (classInfo) {
      const newRegex = /\bnew\s+([A-Z][A-Za-z0-9_$.]*)/g;
      for (const match of slice.matchAll(newRegex)) {
        const typeName = match[1]!;
        if (typeName === "Object" || typeName === "Exception" || typeName === "String") continue;
        const targetInfo = ctx.types.get(typeName.split(".").pop() ?? typeName);
        const line = offset + 1 + (slice.slice(0, match.index ?? 0).match(/\n/g)?.length ?? 0);
        pushRel(classInfo.nodeId, targetInfo ? targetInfo.nodeId : typeName, line, Boolean(targetInfo));
      }
    }
  }

  return {
    relative_path: relativePath,
    language,
    nodes: ctx.nodes,
    relationships: dedupeRelationships(ctx.relationships),
    imports: ctx.imports,
  };
}

function parseCsharpNamespaceBody(ctx: ParserContext, modifiers: Set<string>): void {
  const tokens = ctx.tokens;
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i]!;
    if (token.text === ";") { i += 1; continue; }
    if (token.text === "using") { i = findTopLevelSemicolon(tokens, i, tokens.length) + 1; continue; }
    const declStart = i;
    const mods = new Set<string>(modifiers);
    const pre = parseModifiersAndAnnotations(ctx, i, tokens.length, mods);
    i = pre.index;
    if (i >= tokens.length) break;
    const current = tokens[i]!;
    if (["class", "interface", "enum", "record", "struct"].includes(current.text)) {
      i = parseTypeDeclaration(ctx, i, declStart, null, ctx.packageName);
      continue;
    }
    if (current.text === "delegate") {
      i = parseTypeDeclaration(ctx, i, declStart, null, ctx.packageName);
      continue;
    }
    if (current.text === "namespace") {
      i += 1;
      while (i < tokens.length && tokens[i]!.text !== "{") i += 1;
      if (tokens[i]?.text === "{") {
        const close = matchBrace(tokens, i);
        const innerCtx: ParserContext = { ...ctx, tokens: tokens.slice(i + 1, close) };
        parseCsharpNamespaceBody(innerCtx, modifiers);
        i = close + 1;
        continue;
      }
    }
    i = findTopLevelSemicolon(tokens, i, tokens.length) + 1;
    if (i <= declStart) i = declStart + 1;
    void mods;
  }
}

export function analyzeJavaFile(relativePath: string, text: string): AnalyzedFile {
  return analyzeJvmFile(relativePath, text, "java");
}

export function analyzeCsharpFile(relativePath: string, text: string): AnalyzedFile {
  return analyzeJvmFile(relativePath, text, "csharp");
}
