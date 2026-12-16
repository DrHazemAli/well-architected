import type { CallRelationship, WikiNode } from "../types.js";
import {
  dedupeRelationships,
  extractCallSites,
  isKeyword,
  linesOf,
  makeNode,
  matchBrace,
  parseParameters,
  precedingDocstring,
  tokenize,
  type WikiToken,
} from "./common.js";
import type { AnalyzedFile, WikiImport } from "./analyzerTypes.js";

const MODIFIER_WORDS = new Set([
  "export", "default", "declare", "abstract", "async", "public", "private", "protected",
  "readonly", "override", "static", "accessor",
]);
const METHOD_MODIFIER_WORDS = new Set([
  "public", "private", "protected", "static", "async", "get", "set", "readonly",
  "override", "abstract", "declare", "accessor",
]);


function lineAtOffset(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) if (text[i] === "\n") line += 1;
  return line;
}

function syntaxTokens(text: string): WikiToken[] {
  return tokenize(text).filter((token) => token.kind !== "newline");
}

function matchingToken(tokens: readonly WikiToken[], openIndex: number): number {
  return matchBrace(tokens, openIndex);
}

function unquote(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0]!;
    const last = trimmed[trimmed.length - 1]!;
    if ((first === '"' || first === "'" || first === "`") && first === last) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function parseParamsText(raw: string): string[] {
  // Drop default values while keeping names.
  return parseParameters(raw);
}

export function parseJsImports(text: string, lineOffset = 0): WikiImport[] {
  const tokens = syntaxTokens(text);
  const imports: WikiImport[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.text !== "import") continue;
    const next = tokens[i + 1];
    if (!next || next.text === "(" || next.text === ".") continue;
    // Must be at the start of a statement.
    const prev = tokens[i - 1];
    if (prev && prev.line === token.line && prev.text !== ";" && prev.text !== "}" && prev.text !== "{") continue;
    const line = token.line + lineOffset;
    if (next.kind === "string") {
      imports.push({ source: unquote(next.text), line });
      i += 1;
      continue;
    }
    let j = i + 1;
    if (tokens[j]?.text === "type") j += 1;
    // Find `from` and the source string.
    let fromIndex = -1;
    let endIndex = -1;
    for (let k = j; k < tokens.length; k += 1) {
      if (tokens[k]!.text === ";") { endIndex = k; break; }
      if (tokens[k]!.text === "from") { fromIndex = k; break; }
      // A bare import without from ends at the next statement keyword.
      if (tokens[k]!.text === "import" || tokens[k]!.text === "export") break;
    }
    if (fromIndex < 0) continue;
    const sourceToken = tokens[fromIndex + 1];
    if (!sourceToken || sourceToken.kind !== "string") continue;
    const source = unquote(sourceToken.text);
    const clause = tokens.slice(j, fromIndex);
    let cursor = 0;
    let sawNamed = false;
    while (cursor < clause.length) {
      const part = clause[cursor]!;
      if (part.text === ",") { cursor += 1; continue; }
      if (part.text === "*") {
        // `* as ns`
        const asIndex = clause.findIndex((item, index) => index > cursor && item.text === "as");
        const localToken = asIndex >= 0 ? clause[asIndex + 1] : undefined;
        if (localToken) imports.push({ source, local: localToken.text, line });
        cursor = asIndex >= 0 ? asIndex + 2 : clause.length;
        continue;
      }
      if (part.text === "{") {
        sawNamed = true;
        let depth = 0;
        let k = cursor;
        for (; k < clause.length; k += 1) {
          if (clause[k]!.text === "{") depth += 1;
          else if (clause[k]!.text === "}") {
            depth -= 1;
            if (depth === 0) break;
          }
        }
        const inner = clause.slice(cursor + 1, k);
        const groups: WikiToken[][] = [];
        let currentGroup: WikiToken[] = [];
        let braceDepth = 0;
        for (const piece of inner) {
          if (piece.text === "," && braceDepth === 0) {
            if (currentGroup.length > 0) groups.push(currentGroup);
            currentGroup = [];
            continue;
          }
          if (piece.text === "{" || piece.text === "(" || piece.text === "[") braceDepth += 1;
          else if (piece.text === "}" || piece.text === ")" || piece.text === "]") braceDepth -= 1;
          currentGroup.push(piece);
        }
        if (currentGroup.length > 0) groups.push(currentGroup);
        for (const group of groups) {
          let spec = group;
          if (spec[0]?.text === "type") spec = spec.slice(1);
          if (spec.length === 0) continue;
          const imported = unquote(spec[0]!.text);
          let local = imported;
          const asIndex = spec.findIndex((item) => item.text === "as");
          if (asIndex >= 0 && spec[asIndex + 1]) local = spec[asIndex + 1]!.text;
          imports.push({ source, imported, local, line });
        }
        cursor = k + 1;
        continue;
      }
      if (part.kind === "identifier" && !sawNamed) {
        imports.push({ source, local: part.text, line });
        cursor += 1;
        continue;
      }
      cursor += 1;
    }
    void endIndex;
    i = fromIndex + 1;
  }
  // CommonJS require assignments.
  for (const match of text.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*["']([^"']+)["']\s*\)/g)) {
    const line = lineAtOffset(text, match.index ?? 0) + lineOffset;
    imports.push({ source: match[2]!, local: match[1]!, line });
  }
  return imports;
}

interface ClassInfo {
  name: string;
  methods: Set<string>;
}

type Language = "javascript" | "typescript";

export function analyzeJavaScriptFile(relativePath: string, text: string, language: Language = "javascript"): AnalyzedFile {
  const lines = linesOf(text);
  const tokens = syntaxTokens(text);
  const nodes: WikiNode[] = [];
  const relationships: CallRelationship[] = [];
  const nodeIds = new Set<string>();
  const classInfos = new Map<string, ClassInfo>();

  const addNode = (node: WikiNode): WikiNode | null => {
    if (nodeIds.has(node.id)) return null;
    nodeIds.add(node.id);
    nodes.push(node);
    return node;
  };

  const lineOfToken = (token: WikiToken): number => token.line;

  const callsInSlice = (startOffset: number, endOffset: number, callerId: string): void => {
    if (endOffset <= startOffset) return;
    const slice = text.slice(startOffset, endOffset);
    const offset = lineAtOffset(text, startOffset) - 1;
    for (const call of extractCallSites(slice, callerId, { startLineOffset: offset })) {
      relationships.push(call);
    }
  };

  const findStatementEnd = (from: number, end: number): number => {
    let paren = 0;
    let bracket = 0;
    let brace = 0;
    for (let i = from; i < end; i += 1) {
      const token = tokens[i]!;
      if (token.text === "(") paren += 1;
      else if (token.text === ")") paren = Math.max(0, paren - 1);
      else if (token.text === "[") bracket += 1;
      else if (token.text === "]") bracket = Math.max(0, bracket - 1);
      else if (token.text === "{") brace += 1;
      else if (token.text === "}") {
        if (brace === 0) return i;
        brace -= 1;
      } else if (token.text === ";" && paren === 0 && bracket === 0 && brace === 0) {
        return i;
      }
    }
    return end;
  };

  const skipTypeAnnotation = (start: number, end: number): number => {
    // Called at a `:` token; advance past a type expression, stopping before `{`
    // when that brace starts a function body rather than an object type.
    let i = start + 1;
    let angle = 0;
    let paren = 0;
    let bracket = 0;
    while (i < end) {
      const token = tokens[i]!;
      if (token.text === "<") angle += 1;
      else if (token.text === ">") angle = Math.max(0, angle - 1);
      else if (token.text === "(") paren += 1;
      else if (token.text === ")") paren = Math.max(0, paren - 1);
      else if (token.text === "[") bracket += 1;
      else if (token.text === "]") bracket = Math.max(0, bracket - 1);
      if (token.text === "{" && angle === 0 && paren === 0 && bracket === 0) {
        const prev = tokens[i - 1]?.text;
        const isTypeLiteral = prev === ":" || prev === "|" || prev === "&" || prev === "<" || prev === "," || prev === "=>" || prev === "(" || prev === "[";
        if (isTypeLiteral) {
          const close = matchingToken(tokens, i);
          i = Math.min(end, close + 1);
          continue;
        }
        return i;
      }
      if ((token.text === "=>" || token.text === "=" || token.text === ";") && angle === 0 && paren === 0 && bracket === 0) {
        return i;
      }
      if (token.text === "{" || token.text === "}") return i;
      i += 1;
    }
    return i;
  };

  const findBodyOrSemicolon = (start: number, end: number): number => {
    let i = start;
    while (i < end) {
      const token = tokens[i]!;
      if (token.text === "{") return i;
      if (token.text === ";") return i;
      if (token.text === ":") {
        i = skipTypeAnnotation(i, end);
        continue;
      }
      if (token.text === "=>") return i;
      i += 1;
    }
    return end;
  };

  const parseParametersBetween = (openParen: number): { params: string[]; closeParen: number } => {
    const close = matchingToken(tokens, openParen);
    const openToken = tokens[openParen]!;
    const closeToken = tokens[close]!;
    const raw = text.slice(openToken.end, closeToken.start);
    return { params: parseParamsText(raw), closeParen: close };
  };

  const createFunctionNode = (
    name: string,
    startToken: WikiToken,
    endLine: number,
    params: string[],
    className: string | null,
    componentType: "function" | "method",
    nodeType: string,
  ): WikiNode | null => {
    const logical = className ? `${className}.${name}` : name;
    const startLine = lineOfToken(startToken);
    const node = makeNode({
      relativePath,
      name: logical,
      logicalName: logical,
      componentType,
      nodeType,
      language,
      lines,
      startLine,
      endLine,
      parameters: params,
      className,
      qualifiedName: logical,
      docstring: precedingDocstring(lines, startLine),
      displayName: `${componentType} ${logical}`,
    });
    return addNode(node);
  };

  const parseClassBody = (openBrace: number, closeBrace: number, className: string): void => {
    const info = classInfos.get(className) ?? { name: className, methods: new Set<string>() };
    classInfos.set(className, info);
    // First pass: discover method names so forward calls resolve.
    const methodRanges: Array<{
      nameToken: WikiToken;
      startToken: WikiToken;
      params: string[];
      bodyStartOffset: number;
      bodyEndOffset: number;
      endLine: number;
      kind: "method" | "field";
    }> = [];
    let i = openBrace + 1;
    while (i < closeBrace) {
      const token = tokens[i]!;
      if (token.text === ";" || token.text === ",") { i += 1; continue; }
      if (token.text === "@") {
        // Decorator: skip to end of line / matching call.
        i += 1;
        if (tokens[i]?.kind === "identifier") i += 1;
        if (tokens[i]?.text === "(") i = matchingToken(tokens, i) + 1;
        continue;
      }
      const startToken = token;
      let cursor = i;
      const modifiers: string[] = [];
      while (cursor < closeBrace && METHOD_MODIFIER_WORDS.has(tokens[cursor]!.text)) {
        const mod = tokens[cursor]!.text;
        if (mod === "static" && tokens[cursor + 1]?.text === "{") {
          // Static initializer block.
          cursor = matchingToken(tokens, cursor + 1) + 1;
          modifiers.length = 0;
          break;
        }
        modifiers.push(mod);
        cursor += 1;
      }
      if (cursor >= closeBrace) break;
      if (cursor !== i && tokens[cursor]?.text === "{" && modifiers.length === 0) {
        i = matchingToken(tokens, cursor) + 1;
        continue;
      }
      const nameToken = tokens[cursor]!;
      if (nameToken.text === "{") { i = matchingToken(tokens, cursor) + 1; continue; }
      if (nameToken.text === "[") {
        // Computed property or index signature: skip to the end of the member.
        const end = findStatementEnd(cursor, closeBrace);
        i = end + 1;
        continue;
      }
      const rawName = nameToken.kind === "string" ? unquote(nameToken.text) : nameToken.text;
      cursor += 1;
      if (tokens[cursor]?.text === "?" || tokens[cursor]?.text === "!") cursor += 1;
      if (tokens[cursor]?.text === "<") {
        let depth = 0;
        for (; cursor < closeBrace; cursor += 1) {
          if (tokens[cursor]!.text === "<") depth += 1;
          else if (tokens[cursor]!.text === ">") { depth -= 1; if (depth === 0) { cursor += 1; break; } }
        }
      }
      if (tokens[cursor]?.text === "(") {
        const { params, closeParen } = parseParametersBetween(cursor);
        const after = findBodyOrSemicolon(closeParen + 1, closeBrace);
        if (after < closeBrace && tokens[after]?.text === "{") {
          const bodyClose = matchingToken(tokens, after);
          methodRanges.push({
            nameToken,
            startToken,
            params,
            bodyStartOffset: tokens[after]!.end,
            bodyEndOffset: tokens[bodyClose]!.start,
            endLine: tokens[bodyClose]!.line,
            kind: "method",
          });
          info.methods.add(rawName);
          i = bodyClose + 1;
          continue;
        }
        // Abstract/overload signature without body.
        i = after + 1;
        continue;
      }
      // Field declaration, possibly with an arrow/function initializer.
      let fieldCursor = cursor;
      if (tokens[fieldCursor]?.text === ":") fieldCursor = skipTypeAnnotation(fieldCursor, closeBrace);
      if (tokens[fieldCursor]?.text === "=") {
        let valueStart = fieldCursor + 1;
        if (tokens[valueStart]?.text === "async") valueStart += 1;
        let arrow = valueStart;
        let isFunctionValue = false;
        if (tokens[valueStart]?.text === "function") {
          isFunctionValue = true;
          // Find body brace.
          let scan = valueStart + 1;
          if (tokens[scan]?.text === "*") scan += 1;
          if (tokens[scan]?.kind === "identifier") scan += 1;
          if (tokens[scan]?.text === "(") scan = matchingToken(tokens, scan) + 1;
          if (tokens[scan]?.text === ":") scan = skipTypeAnnotation(scan, closeBrace);
          if (tokens[scan]?.text === "{") {
            const bodyClose = matchingToken(tokens, scan);
            methodRanges.push({
              nameToken,
              startToken,
              params: [],
              bodyStartOffset: tokens[scan]!.end,
              bodyEndOffset: tokens[bodyClose]!.start,
              endLine: tokens[bodyClose]!.line,
              kind: "field",
            });
            info.methods.add(rawName);
            i = bodyClose + 1;
            continue;
          }
        } else {
          // `(args) =>` or `x =>`
          let scan = valueStart;
          if (tokens[scan]?.text === "(") scan = matchingToken(tokens, scan) + 1;
          else if (tokens[scan]?.kind === "identifier") scan += 1;
          if (tokens[scan]?.text === ":") scan = skipTypeAnnotation(scan, closeBrace);
          if (tokens[scan]?.text === "=>") {
            arrow = scan;
            isFunctionValue = true;
          }
        }
        if (isFunctionValue) {
          let bodyStartOffset: number;
          let bodyEndOffset: number;
          let endLine: number;
          const afterArrow = tokens[arrow + 1];
          if (afterArrow?.text === "{") {
            const bodyClose = matchingToken(tokens, arrow + 1);
            bodyStartOffset = tokens[arrow + 1]!.end;
            bodyEndOffset = tokens[bodyClose]!.start;
            endLine = tokens[bodyClose]!.line;
            i = bodyClose + 1;
          } else {
            const end = findStatementEnd(arrow + 1, closeBrace);
            bodyStartOffset = tokens[arrow + 1]?.start ?? tokens[arrow]!.end;
            bodyEndOffset = tokens[end]?.start ?? tokens[closeBrace - 1]!.end;
            endLine = tokens[Math.max(arrow + 1, end - 1)]?.line ?? tokens[arrow]!.line;
            i = end;
          }
          methodRanges.push({
            nameToken,
            startToken,
            params: [],
            bodyStartOffset,
            bodyEndOffset,
            endLine,
            kind: "field",
          });
          info.methods.add(rawName);
          if (tokens[i]?.text === ";") i += 1;
          continue;
        }
      }
      // Skip to the next member.
      let end = findStatementEnd(cursor, closeBrace);
      if (end === cursor || tokens[end]?.text !== ";") {
        // ASI: stop at the next line starting a member.
        const startLine = nameToken.line;
        let scan = cursor;
        while (scan < closeBrace && tokens[scan]!.line === startLine) scan += 1;
        end = scan;
      }
      i = Math.max(cursor + 1, end + (tokens[end]?.text === ";" ? 1 : 0));
    }

    for (const method of methodRanges) {
      const name = method.nameToken.kind === "string" ? unquote(method.nameToken.text) : method.nameToken.text;
      const node = createFunctionNode(
        name,
        method.startToken,
        method.endLine,
        method.params,
        className,
        "method",
        "method",
      );
      if (node) callsInSlice(method.bodyStartOffset, method.bodyEndOffset, node.id);
    }
  };

  const parseClass = (start: number, end: number, startToken: WikiToken): number => {
    let i = start + 1;
    const nameToken = tokens[i];
    if (!nameToken || nameToken.text === "extends" || nameToken.text === "implements" || nameToken.text === "{") {
      return skipUnknown(i, end);
    }
    const className = nameToken.text;
    i += 1;
    const bases: string[] = [];
    while (i < end && tokens[i]!.text !== "{") {
      const token = tokens[i]!;
      if (token.text === "extends" || token.text === "implements") {
        i += 1;
        while (i < end && tokens[i]!.text !== "{" && tokens[i]!.text !== "extends" && tokens[i]!.text !== "implements") {
          if (tokens[i]!.kind === "identifier") bases.push(tokens[i]!.text);
          i += 1;
        }
        continue;
      }
      i += 1;
    }
    if (i >= end) return end;
    const close = matchingToken(tokens, i);
    const classNode = makeNode({
      relativePath,
      name: className,
      logicalName: className,
      componentType: "class",
      nodeType: "class",
      language,
      lines,
      startLine: lineOfToken(startToken),
      endLine: tokens[close]!.line,
      baseClasses: bases.length > 0 ? bases : null,
      qualifiedName: className,
      displayName: `class ${className}`,
      docstring: precedingDocstring(lines, lineOfToken(startToken)),
    });
    addNode(classNode);
    for (const base of bases) {
      relationships.push({
        caller: classNode.id,
        callee: base,
        call_line: lineOfToken(nameToken),
        is_resolved: false,
      });
    }
    parseClassBody(i, close, className);
    return close + 1;
  };

  const parseInterface = (start: number, end: number, startToken: WikiToken): number => {
    const nameToken = tokens[start + 1];
    if (!nameToken || nameToken.kind !== "identifier") return skipUnknown(start + 1, end);
    const interfaceName = nameToken.text;
    let i = start + 2;
    const bases: string[] = [];
    if (tokens[i]?.text === "extends") {
      i += 1;
      while (i < end && tokens[i]!.text !== "{") {
        if (tokens[i]!.kind === "identifier") bases.push(tokens[i]!.text);
        i += 1;
      }
    }
    while (i < end && tokens[i]!.text !== "{") i += 1;
    if (i >= end) return end;
    const close = matchingToken(tokens, i);
    const node = makeNode({
      relativePath,
      name: interfaceName,
      logicalName: interfaceName,
      componentType: "interface",
      nodeType: "interface",
      language,
      lines,
      startLine: lineOfToken(startToken),
      endLine: tokens[close]!.line,
      baseClasses: bases.length > 0 ? bases : null,
      qualifiedName: interfaceName,
      displayName: `interface ${interfaceName}`,
      docstring: precedingDocstring(lines, lineOfToken(startToken)),
    });
    addNode(node);
    for (const base of bases) {
      relationships.push({ caller: node.id, callee: base, call_line: lineOfToken(nameToken), is_resolved: false });
    }
    return close + 1;
  };

  const parseEnum = (start: number, end: number, startToken: WikiToken): number => {
    const nameToken = tokens[start + 1];
    if (!nameToken || nameToken.kind !== "identifier") return skipUnknown(start + 1, end);
    let i = start + 2;
    while (i < end && tokens[i]!.text !== "{") i += 1;
    if (i >= end) return end;
    const close = matchingToken(tokens, i);
    const node = makeNode({
      relativePath,
      name: nameToken.text,
      logicalName: nameToken.text,
      componentType: "enum",
      nodeType: "enum",
      language,
      lines,
      startLine: lineOfToken(startToken),
      endLine: tokens[close]!.line,
      qualifiedName: nameToken.text,
      displayName: `enum ${nameToken.text}`,
      docstring: precedingDocstring(lines, lineOfToken(startToken)),
    });
    addNode(node);
    return close + 1;
  };

  const parseTypeAlias = (start: number, end: number, startToken: WikiToken): number => {
    const nameToken = tokens[start + 1];
    if (!nameToken || nameToken.kind !== "identifier") return skipUnknown(start + 1, end);
    let i = start + 2;
    if (tokens[i]?.text === "<") {
      let depth = 0;
      for (; i < end; i += 1) {
        if (tokens[i]!.text === "<") depth += 1;
        else if (tokens[i]!.text === ">") { depth -= 1; if (depth === 0) { i += 1; break; } }
      }
    }
    if (tokens[i]?.text !== "=") return skipUnknown(i, end);
    let depth = 0;
    let endLine = tokens[i]!.line;
    let endToken = i;
    for (; i < end; i += 1) {
      const token = tokens[i]!;
      if (token.text === "{" || token.text === "(" || token.text === "[" || token.text === "<") depth += 1;
      else if (token.text === "}" || token.text === ")" || token.text === "]" || token.text === ">") depth = Math.max(0, depth - 1);
      if (depth === 0 && token.text === ";") break;
      if (depth === 0 && token.line > tokens[endToken]!.line && tokens[i - 1]?.text !== "|" && tokens[i - 1]?.text !== "&" && tokens[i - 1]?.text !== "=" && tokens[i - 1]?.text !== "=>" && token.text !== "|" && token.text !== "&") {
        break;
      }
      endToken = i;
      endLine = token.line;
    }
    const node = makeNode({
      relativePath,
      name: nameToken.text,
      logicalName: nameToken.text,
      componentType: "type",
      nodeType: "type_alias",
      language,
      lines,
      startLine: lineOfToken(startToken),
      endLine,
      qualifiedName: nameToken.text,
      displayName: `type ${nameToken.text}`,
      docstring: precedingDocstring(lines, lineOfToken(startToken)),
    });
    addNode(node);
    return i;
  };

  const parseFunctionDeclaration = (start: number, end: number, startToken: WikiToken): number => {
    let i = start + 1;
    if (tokens[i]?.text === "*") i += 1;
    let name = "";
    const nameToken = tokens[i];
    if (nameToken?.kind === "identifier" && !isKeyword(nameToken.text)) {
      name = nameToken.text;
      i += 1;
    } else {
      // Anonymous default export: still model it if needed.
      name = "default";
    }
    if (tokens[i]?.text === "<") {
      let depth = 0;
      for (; i < end; i += 1) {
        if (tokens[i]!.text === "<") depth += 1;
        else if (tokens[i]!.text === ">") { depth -= 1; if (depth === 0) { i += 1; break; } }
      }
    }
    let params: string[] = [];
    if (tokens[i]?.text === "(") {
      const parsed = parseParametersBetween(i);
      params = parsed.params;
      i = parsed.closeParen + 1;
    }
    const bodyOrSemi = findBodyOrSemicolon(i, end);
    let endLine = tokens[Math.max(i, bodyOrSemi - 1)]?.line ?? startToken.line;
    let bodyStartOffset = 0;
    let bodyEndOffset = 0;
    let next = bodyOrSemi;
    const hasBody = bodyOrSemi < end && tokens[bodyOrSemi]?.text === "{";
    if (hasBody) {
      const close = matchingToken(tokens, bodyOrSemi);
      endLine = tokens[close]!.line;
      bodyStartOffset = tokens[bodyOrSemi]!.end;
      bodyEndOffset = tokens[close]!.start;
      next = close + 1;
    } else {
      // Ambient declarations and overload signatures without a body are not
      // components; the concrete implementation (when present) is extracted.
      next = bodyOrSemi < end && tokens[bodyOrSemi]?.text === ";" ? bodyOrSemi + 1 : bodyOrSemi;
    }
    if (hasBody) {
      const node = createFunctionNode(name, startToken, endLine, params, null, "function", "function");
      if (node && bodyEndOffset > bodyStartOffset) callsInSlice(bodyStartOffset, bodyEndOffset, node.id);
    }
    return next;
  };

  const parseVariableDeclaration = (start: number, end: number): number => {
    let i = start + 1;
    while (i < end) {
      const token = tokens[i]!;
      if (token.text === ";" || token.text === "}" || token.text === "{") return i < end && token.text === ";" ? i + 1 : i;
      let nameToken: WikiToken | null = null;
      if (token.kind === "identifier") {
        nameToken = token;
        i += 1;
      } else if (token.text === "{" || token.text === "[") {
        // Destructuring pattern.
        const close = matchingToken(tokens, i);
        i = close + 1;
      } else {
        i += 1;
        continue;
      }
      if (tokens[i]?.text === ":") i = skipTypeAnnotation(i, end);
      if (tokens[i]?.text === "=") {
        let valueStart = i + 1;
        if (tokens[valueStart]?.text === "async") valueStart += 1;
        let isFunction = false;
        let arrowIndex = -1;
        let bodyOpen = -1;
        let params: string[] = [];
        if (tokens[valueStart]?.text === "function") {
          isFunction = true;
          let scan = valueStart + 1;
          if (tokens[scan]?.text === "*") scan += 1;
          if (tokens[scan]?.kind === "identifier") scan += 1;
          if (tokens[scan]?.text === "(") {
            const parsed = parseParametersBetween(scan);
            params = parsed.params;
            scan = parsed.closeParen + 1;
          }
          if (tokens[scan]?.text === ":") scan = skipTypeAnnotation(scan, end);
          if (tokens[scan]?.text === "{") bodyOpen = scan;
        } else {
          let scan = valueStart;
          if (tokens[scan]?.text === "(") scan = matchingToken(tokens, scan) + 1;
          else if (tokens[scan]?.kind === "identifier") scan += 1;
          if (tokens[scan]?.text === ":") scan = skipTypeAnnotation(scan, end);
          if (tokens[scan]?.text === "=>") {
            arrowIndex = scan;
            isFunction = true;
            const after = tokens[arrowIndex + 1];
            if (after?.text === "{") bodyOpen = arrowIndex + 1;
          }
        }
        if (isFunction && nameToken) {
          let endLine: number;
          let bodyStartOffset: number;
          let bodyEndOffset: number;
          if (bodyOpen >= 0) {
            const close = matchingToken(tokens, bodyOpen);
            endLine = tokens[close]!.line;
            bodyStartOffset = tokens[bodyOpen]!.end;
            bodyEndOffset = tokens[close]!.start;
            i = close + 1;
          } else {
            const arrowToken = tokens[arrowIndex]!;
            const endTokenIndex = findStatementEnd(arrowIndex + 1, end);
            const lastToken = tokens[Math.max(arrowIndex + 1, endTokenIndex - 1)] ?? arrowToken;
            endLine = lastToken.line;
            bodyStartOffset = tokens[arrowIndex + 1]?.start ?? arrowToken.end;
            bodyEndOffset = lastToken.end;
            i = endTokenIndex;
          }
          if (tokens[valueStart]?.text === "(") {
            const scan = matchingToken(tokens, valueStart);
            const raw = text.slice(tokens[valueStart]!.end, tokens[scan]!.start);
            params = parseParamsText(raw);
          } else if (arrowIndex >= 0 && tokens[valueStart]?.kind === "identifier") {
            params = [tokens[valueStart]!.text];
          }
          const node = createFunctionNode(nameToken.text, nameToken, endLine, params, null, "function", "function");
          if (node && bodyEndOffset > bodyStartOffset) callsInSlice(bodyStartOffset, bodyEndOffset, node.id);
        } else {
          i = findStatementEnd(valueStart, end);
        }
        if (tokens[i]?.text === ",") { i += 1; continue; }
        if (tokens[i]?.text === ";") { i += 1; return i; }
        return i;
      }
      // No initializer: skip to comma/semicolon.
      while (i < end && tokens[i]!.text !== "," && tokens[i]!.text !== ";") {
        if (tokens[i]!.text === "{") i = matchingToken(tokens, i);
        if (tokens[i]!.line > token.line && tokens[i]!.text !== "," && tokens[i]!.text !== ";") break;
        i += 1;
      }
      if (tokens[i]?.text === ",") { i += 1; continue; }
      if (tokens[i]?.text === ";") return i + 1;
      return i;
    }
    return i;
  };

  const skipUnknown = (start: number, end: number): number => {
    let i = start;
    const startLine = tokens[i]?.line ?? 1;
    while (i < end) {
      const token = tokens[i]!;
      if (token.text === "{") {
        const close = matchingToken(tokens, i);
        // Object literal at the start of an expression: skip it and maybe `;`.
        i = close + 1;
        if (tokens[i]?.text === ";" || tokens[i]?.text === "," || tokens[i]?.text === ")") return i + (tokens[i]?.text === ";" ? 1 : 0);
        if (tokens[i] && tokens[i]!.line > startLine) return i;
        continue;
      }
      if (token.text === ";") return i + 1;
      if (token.text === "(" || token.text === "[") { i = matchingToken(tokens, i) + 1; continue; }
      if (token.line > startLine && token.text !== "from" && token.text !== "as") {
        // New line starting a fresh declaration keyword.
        if (["class", "function", "const", "let", "var", "interface", "type", "enum", "export", "import", "async"].includes(token.text)) return i;
      }
      i += 1;
    }
    return i;
  };

  // Parse namespace/module blocks by recursing into their bodies with the same
  // top-level parser (nested declarations are exposed by simple names).
  const parseTopLevelRange = (start: number, end: number, depth: number): void => {
    let i = start;
    while (i < end) {
      const token = tokens[i]!;
      if (token.text === ";") { i += 1; continue; }
      if (token.text === "import") {
        // Skip import statement tokens.
        let j = i + 1;
        while (j < end && tokens[j]!.text !== ";") {
          if (tokens[j]!.kind === "string" && tokens[j - 1]?.text === "from") { j += 1; break; }
          if (tokens[j]!.kind === "string" && j === i + 1) { j += 1; break; }
          j += 1;
        }
        i = j < end && tokens[j]?.text === ";" ? j + 1 : j;
        continue;
      }
      if (token.text === "@" && depth === 0) {
        i += 1;
        if (tokens[i]?.kind === "identifier") i += 1;
        if (tokens[i]?.text === "(") i = matchingToken(tokens, i) + 1;
        continue;
      }
      let statementStart = i;
      const modifiers: string[] = [];
      while (i < end && MODIFIER_WORDS.has(tokens[i]!.text)) {
        modifiers.push(tokens[i]!.text);
        // `async` preceding an arrow variable/function is handled inside declaration too;
        // consume only when followed by a declaration keyword or another modifier.
        const nextTok = tokens[i + 1];
        if (tokens[i]!.text === "async" && nextTok && nextTok.text !== "function" && nextTok.text !== "class" && nextTok.kind !== "identifier") break;
        i += 1;
      }
      if (i >= end) break;
      const current = tokens[i]!;
      const startTok = tokens[statementStart]!;
      if (current.text === "class") {
        i = parseClass(i, end, startTok);
        continue;
      }
      if (current.text === "interface") {
        i = parseInterface(i, end, startTok);
        continue;
      }
      if (current.text === "enum") {
        i = parseEnum(i, end, startTok);
        continue;
      }
      if (current.text === "type" && tokens[i + 1]?.kind === "identifier") {
        i = parseTypeAlias(i, end, startTok);
        continue;
      }
      if (current.text === "function") {
        i = parseFunctionDeclaration(i, end, current);
        continue;
      }
      if (current.text === "const" || current.text === "let" || current.text === "var") {
        i = parseVariableDeclaration(i, end);
        continue;
      }
      if (current.text === "namespace" || current.text === "module") {
        let j = i + 1;
        if (tokens[j]?.kind === "string") j += 1;
        else if (tokens[j]?.kind === "identifier") j += 1;
        while (j < end && tokens[j]!.text !== "{" && tokens[j]!.text !== ";") j += 1;
        if (tokens[j]?.text === "{") {
          const close = matchingToken(tokens, j);
          parseTopLevelRange(j + 1, close, depth + 1);
          i = close + 1;
        } else {
          i = j < end ? j + 1 : j;
        }
        continue;
      }
      i = skipUnknown(i, end);
      void statementStart;
    }
  };

  parseTopLevelRange(0, tokens.length, 0);

  // Resolve member calls within classes and calls to class methods.
  const finalized: CallRelationship[] = [];
  const nodeIdByLogicalName = new Map(nodes.map((node) => [node.name, node.id]));
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  for (const rel of relationships) {
    const caller = nodeById.get(rel.caller);
    let callee = rel.callee;
    let isResolved = rel.is_resolved;
    if (caller?.class_name) {
      const info = classInfos.get(caller.class_name);
      const memberMatch = /^(?:this|self)\.(.+)$/.exec(callee);
      if (memberMatch) {
        const method = memberMatch[1]!;
        if (info?.methods.has(method)) {
          callee = nodeIdByLogicalName.get(`${caller.class_name}.${method}`) ?? `${caller.class_name}.${method}`;
          isResolved = true;
        } else {
          callee = method;
        }
      } else if (!callee.includes(".") && info?.methods.has(callee)) {
        callee = nodeIdByLogicalName.get(`${caller.class_name}.${callee}`) ?? `${caller.class_name}.${callee}`;
        isResolved = true;
      }
    }
    finalized.push({ ...rel, callee, is_resolved: isResolved });
  }

  return {
    relative_path: relativePath,
    language,
    nodes,
    relationships: dedupeRelationships(finalized),
    imports: parseJsImports(text),
  };
}

export function analyzeTypeScriptFile(relativePath: string, text: string): AnalyzedFile {
  return analyzeJavaScriptFile(relativePath, text, "typescript");
}
