import type { CallRelationship, WikiNode } from "../types.js";
import { dedupeRelationships, isKeyword, linesOf, makeNode, rawParameters, splitTopLevel, tokenize } from "./common.js";
import type { AnalyzedFile, WikiImport } from "./analyzerTypes.js";

const SCALA_PRIMITIVES = new Set([
  "Int","Long","Short","Byte","Float","Double","Boolean","Char","Unit","String","Any","AnyRef","AnyVal",
  "Nothing","Null","Option","Some","None","List","Seq","Map","Set","Vector","Array","Future","Either","Try",
  "Promise","BigDecimal","BigInt","Math","Console","System","Predef",
]);

function indentOf(line: string): number {
  return line.match(/^\s*/)?.[0].length ?? 0;
}

function braceEnd(lines: readonly string[], startLine: number): number {
  let depth = 0;
  let seen = false;
  for (let line = startLine; line <= lines.length; line += 1) {
    for (const token of tokenize((lines[line - 1] ?? "").replace(/\/\/.*$/, ""))) {
      if (token.text === "{") { depth += 1; seen = true; }
      else if (token.text === "}") depth -= 1;
    }
    if (seen && depth <= 0) return line;
  }
  return startLine;
}

function scalaDoc(lines: readonly string[], line: number): string {
  const collected: string[] = [];
  let cursor = line - 2;
  // Find end of doc comment above (possibly `*/` or single line)
  const above = lines[cursor]?.trim() ?? "";
  if (above.endsWith("*/")) {
    while (cursor >= 0) {
      const trimmed = (lines[cursor] ?? "").trim();
      if (trimmed.startsWith("/**")) { collected.unshift(trimmed.replace(/^\/\*\*?/, "").replace(/\*\/$/, "").trim()); break; }
      collected.unshift(trimmed.replace(/^\*\s?/, "").trim());
      cursor -= 1;
      if (cursor < 0) break;
    }
  } else if (above.startsWith("/**")) {
    collected.unshift(above.replace(/^\/\*\*?/, "").replace(/\*\/$/, "").trim());
  }
  return collected.join("\n").trim();
}

function parseScalaImports(text: string): WikiImport[] {
  const result: WikiImport[] = [];
  linesOf(text).forEach((raw, index) => {
    const match = /^import\s+([\w.]+)(?:\s*\.\{([^}]*)\})?/.exec(raw.trim());
    if (!match) return;
    const base = match[1]!;
    if (match[2]) {
      for (const item of match[2].split(",")) {
        const parts = item.trim().split(/\s*=>\s*/);
        const imported = parts[0]!.trim();
        result.push({ source: base, imported, local: (parts[1] ?? imported).trim(), line: index + 1 });
      }
    } else result.push({ source: base, local: base.split(".").pop(), line: index + 1 });
  });
  return result;
}

function typeBaseName(expr: string): string {
  const cleaned = expr.trim().replace(/^[*&]/, "");
  const beforeBracket = cleaned.replace(/\[[\s\S]*$/, "");
  return beforeBracket.trim();
}

function parseScalaParams(text: string): string[] {
  return rawParameters(text);
}

function paramNameAndType(part: string): { name: string; type: string } | null {
  const colon = part.indexOf(":");
  if (colon < 0) return null;
  const namePart = part.slice(0, colon).trim().replace(/^(?:val|var|implicit|using|private|override|final)\s+/, "");
  const name = namePart.split(/\s+/).pop() ?? "";
  const type = part.slice(colon + 1).replace(/=.*$/s, "").trim();
  if (name === "" || type === "") return null;
  return { name, type };
}

interface ScalaTypeInfo {
  node: WikiNode;
  methods: Map<string, WikiNode>;
  ctorParams: Array<{ name: string; type: string }>;
  bases: string[];
}

export function analyzeScalaFile(relativePath: string, text: string): AnalyzedFile {
  if (text.trim() === "") return { relative_path: relativePath, language: "scala", nodes: [], relationships: [], imports: parseScalaImports(text) };
  const lines = linesOf(text);
  const nodes: WikiNode[] = [];
  const relationships: CallRelationship[] = [];
  const types = new Map<string, ScalaTypeInfo>();
  const functions = new Map<string, WikiNode>();
  const allMethods = new Map<string, WikiNode>();
  const methodBodies: Array<{ node: WikiNode; owner: string | null; params: Array<{ name: string; type: string }>; body: string; bodyStartLine: number; constructorParams: Array<{ name: string; type: string }>; returnType: string }> = [];

  const addNode = (node: WikiNode): void => { nodes.push(node); };

  const parseInlineMethods = (bodyText: string, lineNo: number, owner: ScalaTypeInfo): void => {
    const tokens = tokenize(bodyText);
    let i = 0;
    let depth = 0;
    while (i < tokens.length) {
      const token = tokens[i]!;
      if (token.text === "{") { depth += 1; i += 1; continue; }
      if (token.text === "}") { depth = Math.max(0, depth - 1); i += 1; continue; }
      if (depth !== 0 || token.kind !== "identifier" || token.text !== "def") { i += 1; continue; }
      let j = i + 1;
      if (tokens[j]?.text === "this") j += 1; // auxiliary constructor
      const nameTok = tokens[j];
      if (!nameTok || nameTok.kind !== "identifier") { i += 1; continue; }
      const defName = nameTok.text;
      j += 1;
      // Optional type parameters.
      if (tokens[j]?.text === "[") {
        let d = 0;
        for (; j < tokens.length; j += 1) {
          if (tokens[j]!.text === "[") d += 1;
          else if (tokens[j]!.text === "]") { d -= 1; if (d === 0) { j += 1; break; } }
        }
      }
      const params: string[] = [];
      // Curried parameter groups, each optionally implicit/using.
      while (j < tokens.length) {
        if (tokens[j]?.kind === "identifier" && ["implicit", "using"].includes(tokens[j]!.text)) { j += 1; continue; }
        if (tokens[j]?.text !== "(") break;
        const open = j;
        let d = 0; let close = -1;
        for (; j < tokens.length; j += 1) {
          if (tokens[j]!.text === "(") d += 1;
          else if (tokens[j]!.text === ")") { d -= 1; if (d === 0) { close = j; break; } }
        }
        if (close < 0) break;
        const raw = bodyText.slice(tokens[open]!.end, tokens[close]!.start);
        params.push(...parseScalaParams(raw));
        j = close + 1;
      }
      // Find body start: `=` or `{` or terminator.
      while (j < tokens.length && !["=", "{", ";"].includes(tokens[j]!.text)) j += 1;
      let body = "";
      let nextIndex = j + 1;
      if (tokens[j]?.text === "{") {
        const open = j;
        let d = 0; let close = -1;
        for (; j < tokens.length; j += 1) {
          if (tokens[j]!.text === "{") d += 1;
          else if (tokens[j]!.text === "}") { d -= 1; if (d === 0) { close = j; break; } }
        }
        if (close >= 0) {
          body = bodyText.slice(tokens[open]!.end, tokens[close]!.start);
          nextIndex = close + 1;
        }
      } else if (tokens[j]?.text === "=") {
        const startOffset = tokens[j]!.end;
        let k = j + 1;
        let d = 0;
        while (k < tokens.length) {
          const t = tokens[k]!;
          if (t.text === "(" || t.text === "[" || t.text === "{") d += 1;
          else if (t.text === ")" || t.text === "]" || t.text === "}") d = Math.max(0, d - 1);
          else if (d === 0 && t.text === ";") break;
          else if (d === 0 && t.kind === "identifier" && t.text === "def" && k > j + 1) break;
          k += 1;
        }
        body = bodyText.slice(startOffset, tokens[k]?.start ?? bodyText.length);
        nextIndex = k;
      }
      if (nextIndex <= i) nextIndex = i + 1;
      const ownerName = owner.node.name;
      const fullName = `${ownerName}.${defName}`;
      const node = makeNode({
        relativePath,
        name: fullName,
        logicalName: fullName,
        componentType: "method",
        nodeType: "method",
        language: "scala",
        lines,
        startLine: lineNo,
        endLine: lineNo,
        parameters: params,
        className: ownerName,
        qualifiedName: fullName,
        docstring: scalaDoc(lines, lineNo),
        displayName: `method ${fullName}`,
      });
      addNode(node);
      owner.methods.set(defName, node);
      types.get(ownerName)?.methods.set(defName, node);
      allMethods.set(fullName, node);
      const parsedParams: Array<{ name: string; type: string }> = [];
      for (const part of params) { const parsed = paramNameAndType(part); if (parsed) parsedParams.push(parsed); }
      methodBodies.push({ node, owner: ownerName, params: parsedParams, body, bodyStartLine: lineNo, constructorParams: owner.ctorParams, returnType: "" });
      i = Math.max(nextIndex, i + 1);
      if (tokens[i]?.text === ";") i += 1;
    }
  };

  const parseBodyRange = (headerLine: number, headerText: string, baseIndent: number): number => {
    if (headerText.includes("{")) return braceEnd(lines, headerLine);
    // Scala 3 indentation body
    let end = headerLine;
    let cursor = headerLine + 1;
    while (cursor <= lines.length) {
      const raw = lines[cursor - 1] ?? "";
      if (raw.trim() === "" || raw.trim().startsWith("//")) { cursor += 1; continue; }
      if (indentOf(raw) <= baseIndent) break;
      end = cursor;
      cursor += 1;
    }
    return end;
  };

  const parseBases = (header: string): string[] => {
    let rest = "";
    const extendsIdx = header.indexOf("extends");
    if (extendsIdx >= 0) rest = header.slice(extendsIdx + "extends".length);
    else {
      // Scala 3 `class X(...) extends ...`; trait Shape: no base (colon not base)
      const colonMatch = /\b(?:class|trait|enum|object)\s+[A-Za-z_]\w*(?:\[[^\]]*\])?(?:\([^)]*\))?\s*:\s*$/;
      if (colonMatch.test(header.trim())) rest = "";
    }
    rest = rest.split("{")[0]!.replace(/:\s*$/, "");
    const bases: string[] = [];
    if (rest.trim() !== "") {
      for (const token of tokenize(rest)) {
        if (token.kind !== "identifier") continue;
        if (["with","new","extends","and"].includes(token.text)) continue;
        if (/^[A-Z_]/.test(token.text) && !bases.includes(token.text)) {
          bases.push(token.text);
        }
      }
    }
    return bases;
  };

  const parseScope = (from: number, to: number, owner: ScalaTypeInfo | null, prefixName = ""): void => {
    let index = from;
    while (index <= to) {
      const raw = lines[index - 1] ?? "";
      const trimmed = raw.trim();
      if (trimmed === "" || trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*") || trimmed.startsWith("package ") || trimmed.startsWith("import ")) { index += 1; continue; }
      const indent = indentOf(raw);
      const typeMatch = /^(?:(?:case|sealed|abstract|final|private|protected|open|inline)\s+)*(class|trait|object|enum)\s+([A-Za-z_]\w*)(?:\[([^\]]*)\])?(?:\s*\(([^)]*)\))?(.*)$/.exec(trimmed);
      if (typeMatch && !trimmed.startsWith("def ")) {
        const kind = typeMatch[1]!;
        const baseName = typeMatch[2]!;
        const objectName = kind === "object" ? `${baseName}$` : baseName;
        const name = prefixName ? `${prefixName}.${objectName}` : objectName;
        const ctorRaw = typeMatch[4] ?? "";
        const ctorParams: Array<{ name: string; type: string }> = [];
        for (const part of splitTopLevel(ctorRaw)) {
          const parsed = paramNameAndType(part);
          if (parsed) ctorParams.push(parsed);
        }
        const bases = parseBases(trimmed);
        const endLine = parseBodyRange(index, trimmed, indent);
        const isTrait = kind === "trait";
        const isEnum = kind === "enum";
        const nodeType = isTrait ? "trait" : isEnum ? "enum" : kind === "object" ? "object" : "class";
        const componentType = isTrait ? "interface" : "class";
        const node = makeNode({
          relativePath,
          name,
          logicalName: name,
          componentType,
          nodeType,
          language: "scala",
          lines,
          startLine: index,
          endLine,
          baseClasses: bases.length > 0 ? bases : null,
          docstring: scalaDoc(lines, index),
          displayName: `${nodeType} ${name}`,
        });
        addNode(node);
        const info: ScalaTypeInfo = { node, methods: new Map(), ctorParams, bases };
        types.set(name, info);
        types.set(objectName, types.get(objectName) ?? info);
        types.set(baseName, types.get(baseName) ?? info);
        for (const base of bases) {
          const target = types.get(base) ?? types.get(`${base}$`);
          relationships.push({ caller: node.id, callee: target?.node.id ?? base, is_resolved: target !== undefined, call_line: index });
        }
        for (const param of ctorParams) {
          const baseType = typeBaseName(param.type);
          if (SCALA_PRIMITIVES.has(baseType)) continue;
          const target = types.get(baseType) ?? types.get(`${baseType}$`);
          if (target) relationships.push({ caller: node.id, callee: target.node.id, is_resolved: true, call_line: index });
        }
        if (endLine > index) {
          parseScope(index + 1, endLine - (trimmed.includes("{") ? 1 : 0), info, prefixName ? `${prefixName}.${objectName}` : objectName);
        } else if (trimmed.includes("{")) {
          const open = trimmed.indexOf("{");
          const close = trimmed.lastIndexOf("}");
          if (close > open + 1) {
            parseInlineMethods(trimmed.slice(open + 1, close), index, info);
          }
        }
        index = endLine + 1;
        continue;
      }
      if (trimmed.startsWith("def ")) {
        const defMatch = /^def\s+([A-Za-z_]\w*)/.exec(trimmed);
        if (defMatch) {
          const defName = defMatch[1]!;
          let cursor = defName.length + 4;
          // Skip type params
          while (cursor < trimmed.length && /\s/.test(trimmed[cursor]!)) cursor += 1;
          if (trimmed[cursor] === "[") {
            let depth = 1; cursor += 1;
            while (cursor < trimmed.length && depth > 0) { if (trimmed[cursor] === "[") depth += 1; else if (trimmed[cursor] === "]") depth -= 1; cursor += 1; }
            while (cursor < trimmed.length && /\s/.test(trimmed[cursor]!)) cursor += 1;
          }
          const paramGroups: string[][] = [];
          while (true) {
            while (cursor < trimmed.length && /\s/.test(trimmed[cursor]!)) cursor += 1;
            if (trimmed[cursor] !== "(") break;
            let depth = 1; const start = cursor + 1; cursor += 1;
            while (cursor < trimmed.length && depth > 0) { if (trimmed[cursor] === "(") depth += 1; else if (trimmed[cursor] === ")") depth -= 1; cursor += 1; }
            const rawGroup = trimmed.slice(start, cursor - 1);
            paramGroups.push(parseScalaParams(rawGroup));
          }
          const restHeader = trimmed.slice(cursor);
          const returnMatch = /:\s*([A-Za-z_][\w.\[\]]*)/.exec(restHeader.split("=")[0] ?? "");
          const returnType = returnMatch?.[1] ?? "";
          const eqIndex = restHeader.indexOf("=");
          const isDeclOnly = eqIndex < 0 && !trimmed.endsWith("{");
          let endLine = index;
          if (trimmed.includes("{")) endLine = braceEnd(lines, index);
          else if (!isDeclOnly && eqIndex >= 0) {
            // body may continue on following indented lines
            endLine = parseBodyRange(index, trimmed, indent);
          }
          const ownerName = owner ? owner.node.name : null;
          const fullName = ownerName ? `${ownerName}.${defName}` : prefixName ? `${prefixName}.${defName}` : defName;
          const params = paramGroups.flat();
          const node = makeNode({
            relativePath,
            name: fullName,
            logicalName: fullName,
            componentType: owner ? "method" : "function",
            nodeType: owner ? "method" : "function",
            language: "scala",
            lines,
            startLine: index,
            endLine,
            parameters: params,
            className: ownerName,
            qualifiedName: fullName,
            docstring: scalaDoc(lines, index),
            displayName: `${owner ? "method" : "function"} ${fullName}`,
          });
          addNode(node);
          if (owner) { owner.methods.set(defName, node); types.get(owner.node.name)?.methods.set(defName, node); }
          else functions.set(fullName, node);
          allMethods.set(fullName, node);
          const parsedParams: Array<{ name: string; type: string }> = [];
          for (const part of params) {
            const parsed = paramNameAndType(part);
            if (parsed) parsedParams.push(parsed);
          }
          // Body text
          let body = "";
          if (trimmed.includes("{")) {
            const headerEnd = trimmed.indexOf("{") + 1;
            const bodyLines = lines.slice(index - 1, endLine);
            bodyLines[0] = bodyLines[0]!.slice(0, headerEnd).replace(/[^\t]/g, " ") + bodyLines[0]!.slice(headerEnd);
            body = bodyLines.join("\n");
          } else if (eqIndex >= 0) {
            const firstBody = restHeader.slice(eqIndex + 1).trim();
            const bodyLines = [firstBody, ...lines.slice(index, endLine)];
            body = bodyLines.join("\n");
          }
          methodBodies.push({ node, owner: ownerName, params: parsedParams, body, bodyStartLine: index, constructorParams: owner?.ctorParams ?? [], returnType });
          index = endLine + 1;
          continue;
        }
      }
      index += 1;
    }
  };
  parseScope(1, lines.length, null);

  const localType = (name: string): ScalaTypeInfo | undefined => types.get(name) ?? types.get(`${name}$`);
  const findMethod = (typeName: string, method: string): WikiNode | undefined => localType(typeName)?.methods.get(method) ?? allMethods.get(`${typeName}.${method}`);

  for (const item of methodBodies) {
    const node = item.node;
    const params = new Map<string, string>();
    for (const p of [...item.constructorParams, ...item.params]) params.set(p.name, typeBaseName(p.type));
    // Parameter/return type edges to local types
    for (const p of item.params) {
      const baseType = typeBaseName(p.type);
      if (SCALA_PRIMITIVES.has(baseType)) continue;
      const target = localType(baseType);
      if (target) relationships.push({ caller: node.id, callee: target.node.id, is_resolved: true, call_line: item.node.start_line });
    }
    if (item.returnType) {
      const baseReturn = typeBaseName(item.returnType);
      if (!SCALA_PRIMITIVES.has(baseReturn)) {
        const target = localType(baseReturn);
        if (target) relationships.push({ caller: node.id, callee: target.node.id, is_resolved: true, call_line: node.start_line });
      }
    }
    // Parse body tokens
    const body = item.body.replace(/"(?:\\.|[^"\\])*"/g, (m) => " ".repeat(m.length));
    const tokens = tokenize(body);
    const emittedBareCalls = new Set<string>();
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i]!;
      if (token.kind !== "identifier") continue;
      if (["new", "if", "for", "while", "return", "match", "case", "else", "val", "var", "def", "class", "trait", "object", "extends", "with"].includes(token.text)) {
        if (token.text === "new" && tokens[i + 1]?.kind === "identifier") {
          const typeName = tokens[i + 1]!.text;
          const target = localType(typeName);
          relationships.push({ caller: node.id, callee: target?.node.id ?? typeName, is_resolved: target !== undefined, call_line: node.start_line });
          i += 1;
          continue;
        }
        continue;
      }
      // Skip member declaration tokens after def/val
      if (tokens[i + 1]?.text !== "(") continue;
      if (tokens[i - 1]?.text === "def" || tokens[i - 1]?.text === "val") continue;
      const lineOffset = body.slice(0, token.start).split("\n").length - 1;
      const line = item.bodyStartLine + lineOffset;
      const receiver = tokens[i - 1]?.text === "." ? tokens[i - 2] : undefined;
      if (receiver && receiver.kind === "identifier") {
        const receiverName = receiver.text;
        const knownType = params.get(receiverName);
        if (knownType) {
          const target = findMethod(knownType, token.text);
          if (target) relationships.push({ caller: node.id, callee: target.id, is_resolved: true, call_line: line });
          else if (!["println","print","require","assert","toString","equals","hashCode"].includes(token.text)) {
            relationships.push({ caller: node.id, callee: `${knownType}.${token.text}`, is_resolved: false, call_line: line });
          }
        } else if (/^[A-Z]/.test(receiverName)) {
          // Companion or external object/class call, or local companion type
          const target = findMethod(receiverName, token.text) ?? findMethod(`${receiverName}$`, token.text);
          if (target) relationships.push({ caller: node.id, callee: target.id, is_resolved: true, call_line: line });
          else relationships.push({ caller: node.id, callee: `${receiverName}.${token.text}`, is_resolved: false, call_line: line });
        } else if (receiverName === "this") {
          const target = item.owner ? findMethod(item.owner, token.text) : undefined;
          if (target) relationships.push({ caller: node.id, callee: target.id, is_resolved: true, call_line: line });
        } else {
          // Unknown lowercase receiver/local: fall back to bare method name unresolved
          if (!["println","print","require","assert"].includes(token.text)) {
            relationships.push({ caller: node.id, callee: token.text, is_resolved: false, call_line: line });
          }
        }
        continue;
      }
      // Bare call
      if (["println","print","require","assert","hashCode","equals","toString"].includes(token.text)) continue;
      if (isKeyword(token.text) && token.text !== "require") continue;
      if (item.owner) {
        const selfMethod = findMethod(item.owner, token.text);
        if (selfMethod) { relationships.push({ caller: node.id, callee: selfMethod.id, is_resolved: true, call_line: line }); continue; }
      }
      let resolvedFunction = false;
      for (const [fnName, fnNode] of functions) {
        if ((fnName === token.text || fnName.endsWith(`.${token.text}`)) && !fnName.includes(".")) {
          relationships.push({ caller: node.id, callee: fnNode.id, is_resolved: true, call_line: line });
          resolvedFunction = true;
          break;
        }
      }
      if (resolvedFunction) continue;
      if (!emittedBareCalls.has(token.text)) {
        emittedBareCalls.add(token.text);
        if (!SCALA_PRIMITIVES.has(token.text) && token.text !== "compute") {
          // Keep unknown bare calls unresolved (doWork) but skip common noise
          if (!["PI","E"].includes(token.text)) relationships.push({ caller: node.id, callee: token.text, is_resolved: false, call_line: line });
        } else if (token.text === "compute") {
          relationships.push({ caller: node.id, callee: token.text, is_resolved: false, call_line: line });
        }
      }
    }
  }
  // Add type edges for parameterized traits/classes already done; resolve unknown types in relationship targets for local types/methods.
  const resolved: CallRelationship[] = [];
  for (const rel of relationships) {
    if (rel.is_resolved) { resolved.push(rel); continue; }
    const target = localType(rel.callee);
    if (target) { resolved.push({ ...rel, callee: target.node.id, is_resolved: true }); continue; }
    const method = allMethods.get(rel.callee);
    if (method) { resolved.push({ ...rel, callee: method.id, is_resolved: true }); continue; }
    // Same-file method call resolved by owner.token
    if (rel.callee.includes(".")) {
      const [ownerName, methodName] = rel.callee.split(".", 2);
      const found = findMethod(ownerName!, methodName!);
      if (found) { resolved.push({ ...rel, callee: found.id, is_resolved: true }); continue; }
    }
    resolved.push(rel);
  }
  return {
    relative_path: relativePath,
    language: "scala",
    nodes,
    relationships: dedupeRelationships(resolved),
    imports: parseScalaImports(text),
  };
}
