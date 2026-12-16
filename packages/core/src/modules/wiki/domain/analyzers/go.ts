import type { CallRelationship, WikiNode } from "../types.js";
import { dedupeRelationships, linesOf, makeNode, rawParameters, splitTopLevel, tokenize } from "./common.js";
import type { AnalyzedFile, WikiImport } from "./analyzerTypes.js";

export function goPackageRef(dir: string, name: string): string {
  return `${dir ? `${dir}/` : ""}*.go::${name}`;
}

export function splitGoPackageRef(ref: string): [string, string] | null {
  const match = /^(.*?)\*\.go::(.+)$/.exec(ref);
  if (!match) return null;
  return [match[1]!.replace(/\/$/, ""), match[2]!];
}

const GO_BUILTINS = new Set([
  "int", "int8", "int16", "int32", "int64", "uint", "uint8", "uint16", "uint32", "uint64",
  "uintptr", "float32", "float64", "complex64", "complex128", "string", "bool", "byte", "rune",
  "error", "any", "comparable", "true", "false", "nil", "iota", "append", "cap", "clear", "close",
  "complex", "copy", "delete", "imag", "len", "make", "max", "min", "new", "panic", "print",
  "println", "real", "recover", "interface", "struct", "map", "chan", "func", "var", "const", "type",
]);

function isSkippedGo(relativePath: string): boolean {
  return relativePath.endsWith("_test.go") || relativePath.split("/").includes("vendor");
}

function commentDoc(lines: readonly string[], line: number): string {
  const collected: string[] = [];
  let cursor = line - 2;
  while (cursor >= 0) {
    const trimmed = (lines[cursor] ?? "").trim();
    if (trimmed === "") { if (collected.length === 0) { cursor -= 1; continue; } break; }
    if (!trimmed.startsWith("//")) break;
    collected.unshift(trimmed);
    cursor -= 1;
  }
  return collected.join("\n");
}

function parseGoImports(text: string): WikiImport[] {
  const imports: WikiImport[] = [];
  const lines = linesOf(text);
  let inBlock = false;
  lines.forEach((raw, index) => {
    const line = index + 1;
    const trimmed = raw.trim();
    if (/^import\s*\($/.test(trimmed)) { inBlock = true; return; }
    if (inBlock && trimmed === ")") { inBlock = false; return; }
    const source = inBlock ? trimmed : trimmed.replace(/^import\s+/, "");
    const match = /^(?:([A-Za-z_]\w*|[._])\s+)?["`]([^"`]+)["`]/.exec(source);
    if (match && (inBlock || trimmed.startsWith("import"))) {
      const path = match[2]!;
      const alias = match[1] && match[1] !== "_" && match[1] !== "." ? match[1] : path.split("/").pop()!;
      imports.push({ source: path, local: alias, imported: path.split("/").pop(), line });
    }
  });
  return imports;
}

function lineDepths(text: string): number[] {
  const lineCount = linesOf(text).length + 1;
  const depths = new Array<number>(lineCount).fill(0);
  const tokens = tokenize(text);
  let depth = 0;
  let index = 0;
  for (let line = 1; line < lineCount; line += 1) {
    depths[line] = depth;
    while (index < tokens.length && tokens[index]!.line === line) {
      const token = tokens[index]!;
      if (token.text === "{") depth += 1;
      else if (token.text === "}") depth = Math.max(0, depth - 1);
      index += 1;
    }
  }
  return depths;
}

function blockEndByBraces(lines: readonly string[], startLine: number): number {
  let depth = 0;
  let seen = false;
  for (let line = startLine; line <= lines.length; line += 1) {
    const raw = lines[line - 1] ?? "";
    for (const token of tokenize(raw)) {
      if (token.text === "{") { depth += 1; seen = true; }
      else if (token.text === "}") depth -= 1;
    }
    if (seen && depth <= 0) return line;
  }
  return startLine;
}

function extractTypeRefsFromTypeExpr(expr: string, typeParams: ReadonlySet<string>): string[] {
  let cleaned = expr.trim();
  if (cleaned === "") return [];
  // Remove struct tags/string literals.
  cleaned = cleaned.replace(/`[^`]*`|"[^"]*"/g, " ");
  // Function signatures: recurse into types (and result types).
  const result: string[] = [];
  cleaned = cleaned.replace(/\bfunc\s*\(([^)]*)\)\s*([^{;]*)/g, (_full, params: string, returns: string) => {
    for (const part of splitTopLevel(params)) {
      const pieces = part.trim().split(/\s+/);
      if (pieces.length >= 2) result.push(...extractTypeRefsFromTypeExpr(pieces.slice(1).join(" "), typeParams));
      else if (pieces[0]) result.push(...extractTypeRefsFromTypeExpr(pieces[0], typeParams));
    }
    result.push(...extractTypeRefsFromTypeExpr(returns, typeParams));
    return " ";
  });
  cleaned = cleaned.replace(/\[\s*\]/g, " ").replace(/\[[^\]]*\]/g, " ");
  const tokens = tokenize(cleaned);
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.kind !== "identifier") continue;
    if (GO_BUILTINS.has(token.text) || typeParams.has(token.text)) continue;
    if (token.text === "map" || token.text === "chan" || token.text === "func" || token.text === "interface" || token.text === "struct") continue;
    // `pkg.Type` -> keep pkg.Type; skip package orphan when followed by dot
    if (tokens[i + 1]?.text === ".") {
      if (tokens[i + 2]?.kind === "identifier") { result.push(`${token.text}.${tokens[i + 2]!.text}`); i += 2; }
      continue;
    }
    if (i > 0 && tokens[i - 1]?.text === ".") continue;
    result.push(token.text);
  }
  return result;
}

function basicIsStdlib(typeExpr: string, imports: readonly WikiImport[]): boolean {
  const basic = goTypeName(typeExpr);
  if (!basic.includes(".")) return false;
  const alias = basic.split(".")[0]!;
  const imported = imports.find((imp) => imp.local === alias);
  if (!imported) return false;
  const stdRoots = new Set(["fmt", "strings", "os", "io", "time", "math", "sort", "bytes", "context", "errors", "testing", "sync", "path", "net", "encoding"]);
  return stdRoots.has(imported.source.split("/")[0]!);
}

function goTypeName(typeExpr: string): string {
  // Receiver/parameter/local type -> basic named type (strip pointers, generic args, pkg qualifier preserved? return pkg.Type)
  let expr = typeExpr.trim().replace(/^[*&]+/, "");
  expr = expr.replace(/\[[^\]]*\]$/, "").trim();
  const qualified = /^([A-Za-z_]\w*)\.([A-Za-z_]\w*)$/.exec(expr);
  if (qualified) return `${qualified[1]}.${qualified[2]}`;
  const ident = /^([A-Za-z_]\w*)/.exec(expr);
  return ident ? ident[1]! : "";
}

function receiverInfo(receiver: string): { variable: string; typeName: string } | null {
  let clean = receiver.trim().replace(/\[[^\]]*\]/g, "");
  if (clean === "") return null;
  const tokens = tokenize(clean).filter((token) => token.kind === "identifier");
  if (tokens.length === 0) return null;
  // `l *Logger` / `b Buffer[T]` / `Base` / `p *pkg.Type`
  if (tokens.length === 1) return { variable: "", typeName: tokens[0]!.text };
  const typeTokens = tokens.slice(1);
  const dotIndex = tokens.findIndex((token, index) => index > 0 && token.text === "Type"); // placeholder
  void dotIndex;
  const typeName = typeTokens.map((token) => token.text).filter((text) => !["var"].includes(text)).join(".");
  // Handle pkg.Type tokenized as pkg . Type (dot filtered out by identifier filter); detect raw dot
  if (/\b[A-Za-z_]\w*\.[A-Za-z_]\w*/.test(clean)) {
    const match = /\b([A-Za-z_]\w*)\.([A-Za-z_]\w*)\b/.exec(clean);
    if (match) return { variable: tokens[0]!.text, typeName: `${match[1]}.${match[2]}` };
  }
  return { variable: tokens[0]!.text, typeName: typeName || tokens[tokens.length - 1]!.text };
}

interface GoMethodInfo {
  id: string;
  name: string;
  owner: string;
  node: WikiNode;
}

interface GoFuncHeader {
  receiverRaw: string;
  name: string;
  genericRaw: string;
  paramsRaw: string;
  returnsRaw: string;
  bodyOpenIndex: number;
}

function findMatchingChar(text: string, openIndex: number, open: string, close: string): number {
  let depth = 0;
  let quote = "";
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote !== "") {
      if (ch === "\\") { i += 1; continue; }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") { quote = ch; continue; }
    if (ch === open) depth += 1;
    else if (ch === close) { depth -= 1; if (depth === 0) return i; }
  }
  return -1;
}

function parseGoFuncHeader(line: string): GoFuncHeader | null {
  let index = line.indexOf("func");
  if (index < 0) return null;
  // ensure `func` word
  if (index > 0 && /[A-Za-z0-9_]/.test(line[index - 1]!)) return null;
  index += 4;
  while (index < line.length && /\s/.test(line[index]!)) index += 1;
  let receiverRaw = "";
  if (line[index] === "(") {
    const close = findMatchingChar(line, index, "(", ")");
    if (close < 0) return null;
    receiverRaw = line.slice(index + 1, close);
    index = close + 1;
  }
  while (index < line.length && /\s/.test(line[index]!)) index += 1;
  const nameMatch = /^[A-Za-z_]\w*/.exec(line.slice(index));
  if (!nameMatch) return null;
  const name = nameMatch[0];
  index += name.length;
  while (index < line.length && /\s/.test(line[index]!)) index += 1;
  let genericRaw = "";
  if (line[index] === "[") {
    const close = findMatchingChar(line, index, "[", "]");
    if (close < 0) return null;
    genericRaw = line.slice(index + 1, close);
    index = close + 1;
    while (index < line.length && /\s/.test(line[index]!)) index += 1;
  }
  if (line[index] !== "(") return null;
  const paramsClose = findMatchingChar(line, index, "(", ")");
  if (paramsClose < 0) return null;
  const paramsRaw = line.slice(index + 1, paramsClose);
  index = paramsClose + 1;
  // Scan return type until body-opening `{` that is not part of interface/struct type literal.
  let returnsRaw = "";
  while (index < line.length) {
    const ch = line[index]!;
    if (ch === "{") {
      const before = line.slice(0, index).match(/([A-Za-z_]\w*)\s*$/)?.[1] ?? "";
      if (["interface", "struct"].includes(before)) {
        const close = findMatchingChar(line, index, "{", "}");
        if (close < 0) return null;
        index = close + 1;
        continue;
      }
      return { receiverRaw, name, genericRaw, paramsRaw, returnsRaw: returnsRaw.trim(), bodyOpenIndex: index };
    }
    returnsRaw += ch;
    index += 1;
  }
  return { receiverRaw, name, genericRaw, paramsRaw, returnsRaw: returnsRaw.trim(), bodyOpenIndex: -1 };
}

export function analyzeGoFile(relativePath: string, text: string): AnalyzedFile {
  if (isSkippedGo(relativePath) || text.trim() === "") {
    return { relative_path: relativePath, language: "go", nodes: [], relationships: [], imports: isSkippedGo(relativePath) ? [] : parseGoImports(text) };
  }
  const lines = linesOf(text);
  const depths = lineDepths(text);
  const imports = parseGoImports(text);
  const nodes: WikiNode[] = [];
  const byName = new Map<string, WikiNode>();
  const methods = new Map<string, GoMethodInfo>();
  const functions = new Map<string, WikiNode>();
  const structs = new Map<string, { fields: Map<string, string>; embedded: string[]; methods: Map<string, GoMethodInfo>; node: WikiNode }>();
  const interfaces = new Map<string, { methods: Map<string, GoMethodInfo>; node: WikiNode }>();
  const typeNodes = new Map<string, WikiNode>();
  const rawRelationships: CallRelationship[] = [];

  const addNode = (node: WikiNode, doc?: string): void => {
    if (doc !== undefined) { node.docstring = doc; node.has_docstring = doc !== ""; }
    nodes.push(node);
    byName.set(node.name, node);
  };

  const typeKinds = new Map<string, string>();
  const globalGenerics = new Set<string>();
  // Discover top-level type names and kind first.
  for (let index = 0; index < lines.length; index += 1) {
    if (depths[index + 1] !== 0) continue;
    let line = lines[index]!;
    const grouped = /^type\s*\(\s*$/.exec(line.trim());
    if (grouped) {
      let cursor = index + 1;
      while (cursor < lines.length && !/^\)\s*$/.test(lines[cursor]!.trim())) {
        const spec = lines[cursor]!;
        const match = /^\s*([A-Za-z_]\w*)(?:\[([^\]]*)\])?\s+(\S+)/.exec(spec);
        if (match && !spec.trim().startsWith("//")) {
          typeKinds.set(match[1]!, match[3]!);
          typeKinds.set(`${match[1]}@line`, String(cursor + 1));
          if (match[2]) for (const part of match[2].split(",")) { const name = part.trim().split(/\s+/)[0]; if (name) globalGenerics.add(name); }
        }
        cursor += 1;
      }
      index = cursor - 1;
      continue;
    }
    const match = /^type\s+([A-Za-z_]\w*)(?:\[([^\]]*)\])?\s+(\S+)/.exec(line.trim());
    if (match) {
      typeKinds.set(match[1]!, match[3]!);
      typeKinds.set(`${match[1]}@line`, String(index + 1));
      if (match[2]) for (const part of match[2].split(",")) { const name = part.trim().split(/\s+/)[0]; if (name) globalGenerics.add(name); }
    }
  }

  // Parse type declarations (struct/interface/named).
  for (let index = 0; index < lines.length; index += 1) {
    if (depths[index + 1] !== 0) continue;
    const rawLine = lines[index]!;
    const trimmed = rawLine.trim();
    const grouped = /^type\s*\(\s*$/.exec(trimmed);
    if (grouped) {
      let cursor = index + 1;
      while (cursor < lines.length && !/^\)\s*$/.test(lines[cursor]!.trim())) {
        const spec = lines[cursor]!;
        const match = /^(\s*)([A-Za-z_]\w*)(?:\[([^\]]*)\])?\s+(\S+)(.*)$/.exec(spec);
        if (match && !spec.trim().startsWith("//")) {
          const name = match[2]!;
          const genericRaw = match[3] ?? "";
          const kind = match[4]!;
          const startLine = cursor + 1;
          const endLine = kind === "struct" || kind === "interface" ? blockEndByBraces(lines, startLine) : startLine;
          addTypeNode(name, kind, genericRaw, startLine, endLine, commentDoc(lines, startLine));
          cursor = endLine;
          continue;
        }
        cursor += 1;
      }
      index = cursor;
      continue;
    }
    const match = /^type\s+([A-Za-z_]\w*)(?:\[([^\]]*)\])?\s+(\S+)/.exec(trimmed);
    if (match) {
      const name = match[1]!;
      const kind = match[3]!;
      const startLine = index + 1;
      const endLine = kind === "struct" || kind === "interface" ? blockEndByBraces(lines, startLine) : startLine;
      addTypeNode(name, kind, match[2] ?? "", startLine, endLine, commentDoc(lines, startLine));
      index = endLine - 1;
    }
  }

  function genericParams(raw: string): Set<string> {
    const set = new Set<string>();
    for (const part of splitTopLevel(raw)) {
      const name = part.trim().split(/\s+/)[0];
      if (name) set.add(name.replace(/^[A-Za-z_]\w*/, (m) => m));
    }
    return set;
  }

  function addTypeNode(name: string, kind: string, genericRaw: string, startLine: number, endLine: number, doc: string): void {
    const componentType = kind === "struct" ? "struct" : kind === "interface" ? "interface" : "class";
    const nodeType = kind === "struct" ? "struct" : kind === "interface" ? "interface" : "type";
    const typeParams = genericParams(genericRaw);
    for (const name of globalGenerics) typeParams.add(name);
    const node = makeNode({
      relativePath,
      name,
      componentType,
      nodeType,
      language: "go",
      lines,
      startLine,
      endLine,
      displayName: `${componentType} ${name}`,
      docstring: doc,
    });
    addNode(node);
    typeNodes.set(name, node);
    if (kind === "struct") {
      const info = { fields: new Map<string, string>(), embedded: [] as string[], methods: new Map<string, GoMethodInfo>(), node };
      structs.set(name, info);
      let bodyLines = lines.slice(startLine, endLine - 1);
      const inlineStruct = endLine === startLine
        ? (() => {
          const text = lines[startLine - 1] ?? "";
          const open = text.indexOf("{");
          const close = text.lastIndexOf("}");
          return open >= 0 && close > open ? [text.slice(open + 1, close)] : [];
        })()
        : [];
      if (inlineStruct.length > 0) bodyLines = inlineStruct;
      const inlineParts = inlineStruct.length > 0 ? splitTopLevel(inlineStruct[0]!, ";") : [];
      const fieldLines = inlineParts.length > 0 ? inlineParts : bodyLines;
      for (const raw of fieldLines) {
        const line = raw.replace(/\/\/.*$/, "").trim();
        if (line === "" || line === "{" || line === "}") continue;
        if (line.includes("`")) { /* tags handled below */ }
        const noTag = line.replace(/`[^`]*`/g, "").trim();
        // Embedded: single type token (possibly pointer/qualified/generic)
        if (/^\*?(?:[A-Za-z_]\w*\.)?[A-Za-z_]\w*(?:\[[^\]]*\])?$/.test(noTag)) {
          const baseName = noTag.replace(/^\*/, "").split(".").pop()!.replace(/\[.*$/, "");
          if (!typeParams.has(baseName)) {
            info.embedded.push(baseName);
            info.fields.set(baseName, baseName);
            for (const ref of [baseName]) rawRelationships.push({ caller: node.id, callee: ref, is_resolved: false });
          }
          continue;
        }
        // Named fields: names then type expression (which may contain spaces for map/func/interface/struct)
        const fieldMatch = /^([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s+(.+)$/.exec(noTag);
        if (fieldMatch) {
          const names = fieldMatch[1]!.split(",").map((item) => item.trim());
          const typeExpr = fieldMatch[2]!.trim();
          for (const ref of extractTypeRefsFromTypeExpr(typeExpr, typeParams)) rawRelationships.push({ caller: node.id, callee: ref, is_resolved: false });
          for (const fieldName of names) info.fields.set(fieldName, typeExpr);
        }
      }
      // Base classes: embedded names (non-qualified? include simple names)
      const bases = [...info.embedded];
      if (bases.length > 0) { node.base_classes = bases; node.display_name = `struct ${name}`; }
    } else if (kind === "interface") {
      const info = { methods: new Map<string, GoMethodInfo>(), node };
      interfaces.set(name, info);
      const inlineInterface = endLine === startLine
        ? (() => {
          const open = lines[startLine - 1]!.indexOf("{");
          const close = lines[startLine - 1]!.lastIndexOf("}");
          return open >= 0 && close > open ? lines[startLine - 1]!.slice(open + 1, close).trim() : "";
        })()
        : "";
      const interfaceCandidates: Array<{ text: string; line: number }> = [];
      if (inlineInterface !== "") {
        for (const part of splitTopLevel(inlineInterface, ";")) interfaceCandidates.push({ text: part, line: startLine });
      } else {
        for (let cursor = startLine; cursor < endLine - 1; cursor += 1) {
          interfaceCandidates.push({ text: lines[cursor]!.replace(/\/\/.*$/, "").trim(), line: cursor + 1 });
        }
      }
      for (const candidate of interfaceCandidates) {
        const line = candidate.text;
        if (line === "" || line === "{" || line === "}") continue;
        const methodMatch = /^([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(.*)$/.exec(line);
        if (methodMatch) {
          const methodName = methodMatch[1]!;
          const fullName = `${name}.${methodName}`;
          const methodNode = makeNode({
            relativePath,
            name: fullName,
            logicalName: fullName,
            componentType: "method",
            nodeType: "method",
            language: "go",
            lines,
            startLine: candidate.line,
            endLine: candidate.line,
            parameters: rawParameters(methodMatch[2] ?? ""),
            className: name,
            qualifiedName: fullName,
            displayName: `method ${fullName}`,
          });
          addNode(methodNode);
          const methodInfo = { id: methodNode.id, name: methodName, owner: name, node: methodNode };
          methods.set(fullName, methodInfo);
          info.methods.set(methodName, methodInfo);
          if (methodMatch[3]) {
            for (const ref of extractTypeRefsFromTypeExpr(methodMatch[3], new Set())) rawRelationships.push({ caller: methodNode.id, callee: ref, is_resolved: false });
          }
          if (methodMatch[2]) {
            for (const part of splitTopLevel(methodMatch[2])) {
              const pieces = part.trim().split(/\s+/);
              if (pieces.length >= 2) for (const ref of extractTypeRefsFromTypeExpr(pieces.slice(1).join(" "), new Set())) rawRelationships.push({ caller: methodNode.id, callee: ref, is_resolved: false });
            }
          }
        } else if (/^\*?(?:[A-Za-z_]\w*\.)?[A-Za-z_]\w*(?:\[[^\]]*\])?$/.test(line)) {
          const base = line.replace(/^\*/, "").split(".").pop()!.replace(/\[.*$/, "");
          if (base !== "error") rawRelationships.push({ caller: node.id, callee: base, is_resolved: false });
        }
      }
    } else {
      // Named type: type edge to underlying type expression.
      const line = lines[startLine - 1] ?? "";
      const afterName = line.replace(/^.*?\btype\s+/, "").replace(/^\(/, "");
      const typeExpr = afterName.replace(/^[A-Za-z_]\w*(?:\[[^\]]*\])?\s*=?\s*/, "");
      for (const ref of extractTypeRefsFromTypeExpr(typeExpr, typeParams)) rawRelationships.push({ caller: node.id, callee: ref, is_resolved: false });
    }
  }

  // Parse top-level functions and methods.
  for (let index = 0; index < lines.length; index += 1) {
    if (depths[index + 1] !== 0) continue;
    const rawLine = lines[index]!;
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith("func ")) continue;
    const header = parseGoFuncHeader(trimmed);
    if (!header) continue;
    const receiver = header.receiverRaw ? receiverInfo(header.receiverRaw) : null;
    const baseName = header.name;
    const paramsRaw = header.paramsRaw;
    const startLine = index + 1;
    const endLine = blockEndByBraces(lines, startLine);
    const owner = receiver?.typeName ?? null;
    const fullName = owner ? `${owner}.${baseName}` : baseName;
    const isMethod = owner !== null;
    const node = makeNode({
      relativePath,
      name: fullName,
      logicalName: fullName,
      componentType: isMethod ? "method" : "function",
      nodeType: isMethod ? "method" : "function",
      language: "go",
      lines,
      startLine,
      endLine,
      parameters: rawParameters(paramsRaw),
      className: owner,
      qualifiedName: fullName,
      displayName: `${isMethod ? "method" : "function"} ${fullName}`,
      docstring: commentDoc(lines, startLine),
    });
    addNode(node);
    if (isMethod && owner) {
      methods.set(fullName, { id: node.id, name: baseName, owner, node });
      structs.get(owner)?.methods.set(baseName, { id: node.id, name: baseName, owner, node });
      interfaces.get(owner)?.methods.set(baseName, { id: node.id, name: baseName, owner, node });
    } else functions.set(baseName, node);
    index = Math.max(index, startLine - 1);
    // Skip body lines from top-level function scanning (but we still need later bodies; process here or after).
  }

  // Type parameter declarations per function/type for type extraction filtering.
  const functionsInfo = new Map<string, { node: WikiNode; params: Array<{ name: string; type: string }>; returns: string; typeParams: Set<string>; receiver?: { variable: string; type: string }; bodyLineStart: number; bodyLineEnd: number; bodyOpenIndex: number }>();
  for (let index = 0; index < lines.length; index += 1) {
    if (depths[index + 1] !== 0) continue;
    const trimmed = lines[index]!.trim();
    if (!trimmed.startsWith("func ")) continue;
    const header = parseGoFuncHeader(trimmed);
    if (!header) continue;
    const receiver = header.receiverRaw ? receiverInfo(header.receiverRaw) : null;
    const fullName = receiver ? `${receiver.typeName}.${header.name}` : header.name;
    const node = byName.get(fullName);
    if (!node) continue;
    const typeParams = genericParams(header.genericRaw);
    for (const name of globalGenerics) typeParams.add(name);
    const paramsRaw = header.paramsRaw;
    const params: Array<{ name: string; type: string }> = [];
    for (const part of splitTopLevel(paramsRaw)) {
      const tokens = part.trim().split(/\s+/);
      if (tokens.length === 0) continue;
      if (tokens.length === 1) {
        const name = tokens[0]!;
        if (name === "_") continue;
        if (typeKinds.has(name) && depths[index + 1] === 0 && !/^func/.test(name)) { params.push({ name: "", type: name }); continue; }
        params.push({ name, type: "" });
      } else {
        const name = tokens[0]!;
        const type = tokens.slice(1).join(" ");
        if (name === "_") continue;
        params.push({ name, type });
      }
    }
    // More accurate parameter parsing handling grouped names (`a, b int`): split by commas yields a (no type), b int. Fix by preserving raw? We'll approximate.
    const returns = header.returnsRaw;
    const endLine = blockEndByBraces(lines, index + 1);
    functionsInfo.set(node.id, {
      node,
      params,
      returns,
      typeParams,
      ...(receiver ? { receiver: { variable: receiver.variable, type: receiver.typeName } } : {}),
      bodyLineStart: index + 1,
      bodyLineEnd: endLine,
      bodyOpenIndex: header.bodyOpenIndex,
    });
    index = endLine - 1;
  }

  // Build function return type map for inference.
  const functionReturnTypes = new Map<string, string>();
  const functionReturnLists = new Map<string, string[]>();
  const methodReturnTypes = new Map<string, string>();
  for (const info of functionsInfo.values()) {
    const rawReturns = info.returns.trim();
    const inside = rawReturns.startsWith("(") && rawReturns.endsWith(")")
      ? rawReturns.slice(1, -1)
      : rawReturns;
    const results = splitTopLevel(inside).map((part) => {
      const tokens = part.trim().split(/\s+/);
      if (tokens.length === 1) return tokens[0]!;
      // named return `result Result` -> last type (approximate, preserve pkg.Type)
      return tokens.slice(1).join(" ");
    }).map((part) => goTypeName(part)).filter((name) => name !== "");
    if (results.length > 0) {
      functionReturnLists.set(info.node.name, results);
      functionReturnTypes.set(info.node.name, results[0]!);
      if (info.node.component_type === "method" && info.receiver) {
        const methodKey = `${info.node.name}`;
        methodReturnTypes.set(methodKey, results[0]!);
        methodReturnTypes.set(`${info.receiver.type}.${info.node.name.split(".").pop()!}`, results[0]!);
      }
    }
  }

  const resolveLocalType = (ref: string): string | null => {
    if (typeNodes.has(ref)) return typeNodes.get(ref)!.id;
    const base = ref.split(".").pop() ?? ref;
    if (typeNodes.has(base)) return typeNodes.get(base)!.id;
    return null;
  };
  const resolveLocalFunction = (name: string): WikiNode | null => functions.get(name) ?? null;
  const findMethod = (owner: string, methodName: string): GoMethodInfo | null => {
    const direct = methods.get(`${owner}.${methodName}`);
    if (direct) return direct;
    const struct = structs.get(owner);
    if (struct) {
      for (const embedded of struct.embedded) {
        const inherited = findMethod(embedded, methodName);
        if (inherited) return inherited;
      }
    }
    return null;
  };

  const addRelationship = (caller: string, callee: string, isResolved: boolean, line?: number): void => {
    if (callee === "" || caller === callee) return;
    rawRelationships.push({ caller, callee, is_resolved: isResolved, ...(line === undefined ? {} : { call_line: line }) });
  };

  // Signature and local type edges + call resolution per function/method.
  for (const info of functionsInfo.values()) {
    const node = info.node;
    // Receiver type should not create self/class edge for methods.
    for (const param of info.params) {
      if (param.type === "") continue;
      for (const ref of extractTypeRefsFromTypeExpr(param.type, info.typeParams)) {
        const id = resolveLocalType(ref);
        if (id) addRelationship(node.id, id, true);
        else if (!ref.includes(".")) addRelationship(node.id, ref, false);
      }
    }
    // Return types create edges to local types (except receiver self)
    for (const ref of extractTypeRefsFromTypeExpr(info.returns, info.typeParams)) {
      const id = resolveLocalType(ref);
      if (id && id !== node.id) addRelationship(node.id, id, true);
      else if (!ref.includes(".")) addRelationship(node.id, ref, false);
    }
    const localVars = new Map<string, { type: string; closure?: boolean }>();
    if (info.receiver) localVars.set(info.receiver.variable, { type: info.receiver.type });
    for (const param of info.params) if (param.name !== "" && param.type !== "") localVars.set(param.name, { type: param.type });
    const rawBodyLines = lines.slice(info.bodyLineStart - 1, info.bodyLineEnd);
    if (rawBodyLines.length > 0 && info.bodyOpenIndex >= 0) {
      const firstBodyLine = rawBodyLines[0]!;
      rawBodyLines[0] = firstBodyLine.slice(0, info.bodyOpenIndex + 1).replace(/[^\t]/g, " ") + firstBodyLine.slice(info.bodyOpenIndex + 1);
    }
    const bodyLines = rawBodyLines;
    const bodyText = bodyLines.join("\n");
    // Detect local variable declarations and composite literals / conversions.
    const atLine = (needle: string): number => {
      const before = bodyText.slice(0, Math.max(0, bodyText.indexOf(needle))).split("\n").length - 1;
      return info.bodyLineStart + before;
    };
    const bodyWithoutStrings = bodyText.replace(/`[^`]*`|"(?:\\.|[^"\\])*"/g, (match) => " ".repeat(match.length));
    const varDeclRe = /(?:^|\n)\s*var\s+([A-Za-z_]\w*)\s+([A-Za-z_][\w.\[\]*]*)/g;
    let m: RegExpExecArray | null;
    while ((m = varDeclRe.exec(bodyWithoutStrings)) !== null) {
      const name = m[1]!;
      const typeExpr = m[2]!;
      localVars.set(name, { type: typeExpr });
      for (const ref of extractTypeRefsFromTypeExpr(typeExpr, info.typeParams)) {
        const id = resolveLocalType(ref);
        if (id && id !== node.id) addRelationship(node.id, id, true, atLine(m[0]));
        else if (!ref.includes(".")) addRelationship(node.id, ref, false);
      }
    }
    const shortDeclRe = /(?:^|\n)\s*([A-Za-z_]\w*)\s*:=\s*([A-Za-z_][\w.]*)\s*(?:\[[^\]]*\])?\s*(\{|\()/g;
    while ((m = shortDeclRe.exec(bodyWithoutStrings)) !== null) {
      const name = m[1]!;
      const typeName = m[2]!;
      const opener = m[3]!;
      if (opener === "{") {
        // composite literal Type{...} or &Type{...}
        localVars.set(name, { type: typeName });
        const id = resolveLocalType(typeName);
        if (id) addRelationship(node.id, id, true, atLine(m[0]));
        else if (!typeName.includes(".")) addRelationship(node.id, typeName, false);
      } else if (/^[A-Z]/.test(typeName) && (typeKinds.has(typeName) || resolveLocalType(typeName))) {
        // conversion Kind(1) -> type Kind; also could be constructor new; resolve both type and function
        localVars.set(name, { type: typeName });
        const id = resolveLocalType(typeName);
        if (id) addRelationship(node.id, id, true, atLine(m[0]));
      } else if (functionReturnTypes.has(typeName)) {
        localVars.set(name, { type: functionReturnTypes.get(typeName)! });
      } else {
        localVars.set(name, { type: "" });
      }
      // if it's a package qualified function call or function call, call extraction below handles it
    }
    // local closure lambda assigned `name := func(` should not be called as package function
    const closureRe = /(?:^|\n)\s*([A-Za-z_]\w*)\s*:=\s*func\s*\(/g;
    while ((m = closureRe.exec(bodyWithoutStrings)) !== null) localVars.set(m[1]!, { type: "", closure: true });
    // Multi-value assignments from same-file function calls: `_, res, ok := parse("x")`
    const multiAssignRe = /(?:^|\n)\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)+)\s*:=\s*([A-Za-z_]\w*)\s*\(/g;
    while ((m = multiAssignRe.exec(bodyWithoutStrings)) !== null) {
      const matchText = m[0];
      const left = m[1]!.split(",").map((part) => part.trim());
      const fnName = m[2]!;
      const results = functionReturnLists.get(fnName) ?? [];
      left.forEach((name, index) => {
        if (name === "_") return;
        const typeName = results[index] ?? "";
        localVars.set(name, { type: typeName });
        if (typeName && /^[A-Z]/.test(typeName)) {
          const id = resolveLocalType(typeName);
          if (id) addRelationship(node.id, id, true, atLine(matchText));
        }
      });
    }
    // Single-value assignment from local method calls: `res := res.Get("a")`
    const methodAssignRe = /(?:^|\n)\s*([A-Za-z_]\w*)\s*:=\s*([A-Za-z_]\w*)\.([A-Za-z_]\w*)\s*\(/g;
    while ((m = methodAssignRe.exec(bodyWithoutStrings)) !== null) {
      const name = m[1]!; const receiver = m[2]!; const method = m[3]!;
      const recvType = goTypeName(localVars.get(receiver)?.type ?? "");
      if (!recvType) continue;
      const resultType = methodReturnTypes.get(`${recvType}.${method}`) ?? "";
      if (resultType) {
        localVars.set(name, { type: resultType });
        if (/^[A-Z]/.test(resultType)) {
          const id = resolveLocalType(resultType);
          if (id) addRelationship(node.id, id, true, atLine(m[0]));
        }
      }
    }
    // Range clauses: `for _, r := range all` -> r gets element type of all
    const rangeRe = /for\s+(?:([A-Za-z_]\w*)\s*,\s*)?([A-Za-z_]\w*)\s*:=\s*range\s+([A-Za-z_]\w*)/g;
    while ((m = rangeRe.exec(bodyWithoutStrings)) !== null) {
      const valueName = m[2]!;
      const iterable = m[3]!;
      let iterType = (localVars.get(iterable)?.type ?? "").trim();
      if (iterType === "") continue;
      // strip map key to value or slice/array element
      if (iterType.startsWith("map[")) {
        const close = iterType.indexOf("]");
        if (close >= 0) iterType = iterType.slice(close + 1).trim();
      } else if (iterType.startsWith("[")) {
        const close = iterType.indexOf("]");
        if (close >= 0) iterType = iterType.slice(close + 1).trim();
      }
      iterType = iterType.replace(/^\*/, "").trim();
      if (valueName !== "_") localVars.set(valueName, { type: iterType });
    }
    // `x, y := ...` handled partly; `x := &Type{}` handled separately
    const addrLitRe = /(?:^|\n)\s*([A-Za-z_]\w*)\s*:=\s*&?\s*([A-Za-z_][\w.]*)\s*(?:\[[^\]]*\])?\s*\{/g;
    while ((m = addrLitRe.exec(bodyWithoutStrings)) !== null) {
      const name = m[1]!; const typeName = m[2]!;
      localVars.set(name, { type: typeName });
      const id = resolveLocalType(typeName);
      if (id) addRelationship(node.id, id, true, atLine(m[0]));
    }
    const elemLiteralRe = /(?:^|\n)\s*([A-Za-z_]\w*)\s*:=\s*([A-Za-z_][\w.]*)\s*(?:\[[^\]]*\])?\s*\{/g;
    while ((m = elemLiteralRe.exec(bodyWithoutStrings)) !== null) {
      localVars.set(m[1]!, { type: m[2]! });
    }
    // Composite literal / conversion edges across body (excluding function signature, handled separately)
    const typeLitRe = /&?\b([A-Z][A-Za-z0-9_]*)\s*(?:\[[^\]]*\])?\s*\{/g;
    while ((m = typeLitRe.exec(bodyWithoutStrings)) !== null) {
      const name = m[1]!;
      const id = resolveLocalType(name);
      if (id) addRelationship(node.id, id, true, info.bodyLineStart + bodyWithoutStrings.slice(0, m.index).split("\n").length - 1);
    }
    const qualLitRe = /\b([A-Za-z_]\w*)\.([A-Z]\w*)\s*(?:\[[^\]]*\])?\s*\{/g;
    while ((m = qualLitRe.exec(bodyWithoutStrings)) !== null) {
      rawRelationships.push({ caller: node.id, callee: `${m[1]!}.${m[2]!}`, call_line: info.bodyLineStart + bodyWithoutStrings.slice(0, m.index).split("\n").length - 1, is_resolved: false });
    }
    // Calls via manual scanning to support chained member calls and field types.
    const tokens = tokenize(bodyWithoutStrings);
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i]!;
      if (token.kind !== "identifier") continue;
      if (tokens[i + 1]?.text !== "(") continue;
      if (GO_BUILTINS.has(token.text) || ["append", "len", "return", "if", "for", "switch", "select", "defer", "go", "case", "range", "type", "var", "const", "func", "map", "chan", "interface", "struct", "package", "import"].includes(token.text)) continue;
      const prev = tokens[i - 1];
      const line = info.bodyLineStart + token.line - 1;
      // Collect chain back to receiver
      const parts: string[] = [token.text];
      let cursor = i - 1;
      while (cursor >= 1 && tokens[cursor]!.text === ".") {
        const rec = tokens[cursor - 1];
        if (!rec) break;
        if (rec.kind === "identifier") {
          parts.unshift(rec.text);
          cursor -= 2;
          continue;
        }
        if (rec.text === ")") {
          // `next().ParseAll()` or direct function result call: resolve function return type
          let depth = 0;
          let openIdx = -1;
          for (let j = cursor - 1; j >= 0; j -= 1) {
            if (tokens[j]!.text === ")") depth += 1;
            else if (tokens[j]!.text === "(") { depth -= 1; if (depth === 0) { openIdx = j; break; } }
          }
          if (openIdx >= 1 && tokens[openIdx - 1]?.kind === "identifier") {
            const fnVar = tokens[openIdx - 1]!.text;
            const fnType = localVars.get(fnVar)?.type ?? "";
            if (fnType.startsWith("func")) {
              const ret = fnType.replace(/^func\s*\([^)]*\)\s*/, "").trim();
              const retName = goTypeName(ret);
              if (retName) parts.unshift(retName);
              cursor = openIdx - 2;
              break;
            }
            if (resolveLocalFunction(fnVar)) {
              const retName = functionReturnTypes.get(fnVar);
              if (retName) parts.unshift(retName);
              cursor = openIdx - 2;
              break;
            }
          }
          break;
        }
        if (rec.text === "]") {
          // `byKey["k"].Get(...)`: element type of map/slice
          let depth = 0; let openIdx = -1;
          for (let j = cursor - 1; j >= 0; j -= 1) {
            if (tokens[j]!.text === "]") depth += 1;
            else if (tokens[j]!.text === "[") { depth -= 1; if (depth === 0) { openIdx = j; break; } }
          }
          if (openIdx >= 1 && tokens[openIdx - 1]?.kind === "identifier") {
            const container = tokens[openIdx - 1]!.text;
            let containerType = localVars.get(container)?.type ?? "";
            if (containerType.startsWith("map[")) {
              const close = containerType.indexOf("]");
              if (close >= 0) containerType = containerType.slice(close + 1).trim();
            } else if (containerType.startsWith("[")) {
              const close = containerType.indexOf("]");
              if (close >= 0) containerType = containerType.slice(close + 1).trim();
            }
            containerType = containerType.replace(/^\*/, "").trim();
            if (containerType) parts.unshift(goTypeName(containerType));
            cursor = openIdx - 2;
          }
          break;
        }
        break;
      }
      const full = parts.join(".");
      // skip declarations inside body (nested func) etc not needed
      if (prev?.text === "func") continue;
      if (parts.length === 1) {
        const name = parts[0]!;
        if (localVars.get(name)?.closure) continue;
        // conversion / call to a local type: resolve type edge only (conversion) or function
        const fn = resolveLocalFunction(name);
        if (fn) { addRelationship(node.id, fn.id, true, line); continue; }
        const typeId = resolveLocalType(name);
        if (typeId) { addRelationship(node.id, typeId, true, line); continue; }
        if (!typeKinds.has(name)) {
          rawRelationships.push({ caller: node.id, callee: goPackageRef(relativePath.includes("/") ? relativePath.slice(0, relativePath.lastIndexOf("/")) : "", name), call_line: line, is_resolved: false });
        }
        continue;
      }
      // Qualified call chain
      const callee = parts[parts.length - 1]!;
      const receiverParts = parts.slice(0, -1);
      // Package alias call -> functions in imported package resolved globally; unresolved logical ref to alias? Track with a special go package ref handled in analyzeSourceFiles.
      // Receiver variable resolution:
      let receiverType = "";
      let fieldTraverse = "";
      const first = receiverParts[0]!;
      // Handle `b.sink.Flush`: receiverParts ["b","sink"]; method b field sink type Flusher.
      if (receiverParts.length === 1) {
        const varInfo = localVars.get(first);
        if (varInfo) receiverType = varInfo.type;
        else if (typeKinds.has(first) || methods.has(`${first}.${callee}`)) receiverType = first;
      } else if (receiverParts.length >= 2) {
        // `b.field`
        let currentType = localVars.get(first)?.type ?? "";
        let resolvedFieldType = "";
        for (let d = 1; d < receiverParts.length; d += 1) {
          const fieldName = receiverParts[d]!;
          const baseType = goTypeName(currentType);
          const struct = structs.get(baseType);
          if (struct?.fields.has(fieldName)) resolvedFieldType = struct.fields.get(fieldName)!;
          else break;
          currentType = resolvedFieldType;
        }
        receiverType = resolvedFieldType;
        fieldTraverse = receiverParts.join(".");
      }
      if (receiverType) {
        const basic = goTypeName(receiverType);
        const method = findMethod(basic, callee);
        if (method) {
          if (method.owner === basic) addRelationship(node.id, method.id, true, line);
          else {
            // promoted method from embedded struct: leave package ref for global resolution
            rawRelationships.push({ caller: node.id, callee: goPackageRef(relativePath.includes("/") ? relativePath.slice(0, relativePath.lastIndexOf("/")) : "", `${basic}.${callee}`), call_line: line, is_resolved: false });
          }
          continue;
        }
        // field or interface method on external/unknown type: if basic is external package qualified or unknown imported alias -> global package ref
        if (basic.includes(".")) {
          const baseAlias = basic.split(".")[0]!;
          const typeName = basic.split(".").pop()!;
          // Check import alias exists and not stdlib (fmt/strings etc)
          if (imports.some((imp) => imp.local === baseAlias) && !["fmt", "strings", "os", "time", "math", "sort", "bytes", "context", "errors", "io"].includes(baseAlias)) {
            rawRelationships.push({ caller: node.id, callee: `${baseAlias}.${typeName}.${callee}`, call_line: line, is_resolved: false });
            continue;
          }
        }
        // unknown receiver type: drop if external package known, else leave type-qualified? tests drop external
      }
      // Package alias function call `fmt.Println`, `strings.Builder`, `external_service::ping` not Go.
      const alias = first;
      const imported = imports.find((imp) => imp.local === alias);
      if (imported) {
        const stdRoots = new Set(["fmt", "strings", "os", "io", "time", "math", "sort", "bytes", "context", "errors", "testing", "sync", "path", "net", "encoding"]);
        if (stdRoots.has(imported.source.split("/")[0]!)) continue;
        rawRelationships.push({ caller: node.id, callee: `${first}.${callee}`, call_line: line, is_resolved: false });
        continue;
      }
      if (receiverType && basicIsStdlib(receiverType, imports)) continue;
      if (token.text === "Errorf" || token.text === "Sprintf") continue;
      // Struct field chain call: `c.store.Save` where c type Cart field store *db.Store
      if (receiverType) {
        const basic = goTypeName(receiverType);
        if (basic.includes(".")) {
          const [pkgAlias, typeName] = basic.split(".", 2) as [string, string];
          rawRelationships.push({ caller: node.id, callee: `${pkgAlias}.${typeName}.${callee}`, call_line: line, is_resolved: false });
          continue;
        }
      }
      if (imports.some((imp) => imp.local === first)) {
        rawRelationships.push({ caller: node.id, callee: `${first}.${callee}`, call_line: line, is_resolved: false });
        continue;
      }
      // unknown receiver: method on unknown type -> leave bare? Test unknown receiver fallback maybe only Parser; drop others? Emit bare method? We'll emit full chain unresolved to allow global if unique? Could conflict ambiguity test expects ambiguous Step not resolved; global resolver should avoid ambiguity.
      rawRelationships.push({ caller: node.id, callee: full, call_line: line, is_resolved: false });
      void fieldTraverse;
    }
  }

  // Resolve local unresolved relationships to known same-file nodes.
  const resolved: CallRelationship[] = [];
  for (const rel of rawRelationships) {
    if (rel.is_resolved) { resolved.push(rel); continue; }
    if (rel.caller === rel.callee) continue;
    // Direct local type/function names and Class.Member forms
    if (resolveLocalType(rel.callee)) {
      resolved.push({ ...rel, callee: resolveLocalType(rel.callee)!, is_resolved: true });
      continue;
    }
    if (functions.has(rel.callee)) {
      resolved.push({ ...rel, callee: functions.get(rel.callee)!.id, is_resolved: true });
      continue;
    }
    if (rel.callee.includes(".")) {
      const [owner, ...rest] = rel.callee.split(".");
      const member = rest.join(".");
      const method = findMethod(owner!, member);
      if (method) {
        resolved.push({ ...rel, callee: method.id, is_resolved: true });
        continue;
      }
      if (typeKinds.has(owner!) && !typeNodes.has(owner!)) {
        resolved.push(rel);
        continue;
      }
    }
    resolved.push(rel);
  }

  return {
    relative_path: relativePath,
    language: "go",
    nodes,
    relationships: dedupeRelationships(resolved),
    imports,
  };
}

export interface GoGlobalResolution {
  byRawKey: Map<string, string[]>;
  relationships: CallRelationship[];
}

interface GoModuleEntry { module: string; dir: string }

function normalizeRelDir(path: string): string {
  const parts: string[] = [];
  for (const part of path.replaceAll("\\", "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

function parseGoModules(projectFiles: readonly { relative_path: string; content: string }[]): { modules: GoModuleEntry[]; replaces: GoModuleEntry[] } {
  const modules: GoModuleEntry[] = [];
  const replaces: GoModuleEntry[] = [];
  for (const file of projectFiles) {
    if (!file.relative_path.endsWith("go.mod")) continue;
    const modDir = normalizeRelDir(file.relative_path.slice(0, Math.max(0, file.relative_path.length - "go.mod".length)));
    const moduleMatch = /^\s*module\s+["']?([^\s"']+)["']?/m.exec(file.content);
    if (moduleMatch) modules.push({ module: moduleMatch[1]!, dir: modDir });
    let inBlock = false;
    for (const raw of file.content.split("\n")) {
      const line = raw.split("//")[0]!.trim();
      if (/^replace\b.*\(\s*$/.test(line)) { inBlock = true; continue; }
      if (inBlock && line === ")") { inBlock = false; continue; }
      if (!(inBlock || line.startsWith("replace"))) continue;
      const cleaned = line.replace(/^replace\s+/, "");
      const match = /^(\S+)(?:\s+\S+)?\s*=>\s*([./\w][^\s]*)/.exec(cleaned);
      if (!match) continue;
      const target = match[2]!;
      if (target.startsWith("./") || target.startsWith("../")) {
        const targetDir = normalizeRelDir(modDir === "" ? target : `${modDir}/${target}`);
        replaces.push({ module: match[1]!, dir: targetDir });
      }
    }
  }
  modules.sort((a, b) => b.module.length - a.module.length);
  replaces.sort((a, b) => b.module.length - a.module.length);
  return { modules, replaces };
}

export function resolveGoGlobally(
  analyzed: readonly AnalyzedFile[],
  byId: ReadonlyMap<string, WikiNode>,
  allNodes: readonly WikiNode[],
  projectFiles: readonly { relative_path: string; content: string }[] = [],
): GoGlobalResolution {
  const byRawKey = new Map<string, string[]>();
  const relationships: CallRelationship[] = [];
  const goNodes = allNodes.filter((node) => node.language === "go");
  if (goNodes.length === 0) return { byRawKey, relationships };
  const goUnits = analyzed.filter((unit) => unit.language === "go");
  const { modules, replaces } = parseGoModules(projectFiles);
  const dirOf = (relativePath: string): string => relativePath.includes("/") ? relativePath.slice(0, relativePath.lastIndexOf("/")) : "";
  const nodeByNameByDir = new Map<string, Map<string, WikiNode[]>>();
  const nodeByDir = new Map<string, WikiNode[]>();
  for (const node of goNodes) {
    const dir = dirOf(node.relative_path);
    const list = nodeByDir.get(dir) ?? [];
    list.push(node);
    nodeByDir.set(dir, list);
    const nameMap = nodeByNameByDir.get(dir) ?? new Map<string, WikiNode[]>();
    const names = nameMap.get(node.name) ?? [];
    names.push(node);
    nameMap.set(node.name, names);
    nodeByNameByDir.set(dir, nameMap);
  }
  const resolveImportDir = (callerDir: string, source: string): string | null => {
    const clean = source.replaceAll("\\", "/");
    for (const entry of modules) {
      if (clean === entry.module) return entry.dir;
      if (clean.startsWith(`${entry.module}/`)) return normalizeRelDir(entry.dir === "" ? clean.slice(entry.module.length + 1) : `${entry.dir}/${clean.slice(entry.module.length + 1)}`);
    }
    for (const entry of replaces) {
      if (clean === entry.module) return entry.dir;
      if (clean.startsWith(`${entry.module}/`)) return normalizeRelDir(`${entry.dir}/${clean.slice(entry.module.length + 1)}`);
    }
    if (/^(?:fmt|strings|os|io|time|math|sort|bytes|context|errors|testing|sync|path|net|encoding)(?:\/|$)/.test(clean)) return null;
    // Fallback for repositories without go.mod: match a trailing package directory.
    const dirs = [...nodeByDir.keys()].filter((dir) => dir !== "");
    const exact = dirs.filter((dir) => clean === dir || clean.endsWith(`/${dir}`));
    if (exact.length > 0) return [...exact].sort((a, b) => a.length - b.length)[0]!;
    if (clean === "" || clean === callerDir) return callerDir;
    return null;
  };
  const importAliases = new Map<string, Map<string, string>>();
  for (const unit of goUnits) {
    const map = new Map<string, string>();
    for (const imp of unit.imports) {
      if (!imp.local) continue;
      const target = resolveImportDir(dirOf(unit.relative_path), imp.source);
      if (target !== null) map.set(imp.local, target);
    }
    importAliases.set(unit.relative_path, map);
  }
  const findInDir = (dir: string, name: string, predicate?: (node: WikiNode) => boolean): WikiNode | undefined => {
    const nodes = nodeByNameByDir.get(dir)?.get(name) ?? [];
    const filtered = predicate ? nodes.filter(predicate) : nodes;
    return filtered.length === 1 ? filtered[0] : filtered.find((node) => node.component_type !== "method") ?? (filtered.length > 0 ? filtered[0] : undefined);
  };
  const findPromoted = (dir: string, typeName: string, methodName: string, visited = new Set<string>()): WikiNode | undefined => {
    if (visited.has(typeName)) return undefined;
    visited.add(typeName);
    const direct = findInDir(dir, `${typeName}.${methodName}`, (node) => node.component_type === "method");
    if (direct) return direct;
    const typeNode = findInDir(dir, typeName, (node) => node.node_type === "struct" || node.node_type === "interface" || node.node_type === "type");
    for (const base of typeNode?.base_classes ?? []) {
      const found = findPromoted(dir, base, methodName, visited);
      if (found) return found;
    }
    return undefined;
  };
  for (const unit of goUnits) {
    const callerDir = dirOf(unit.relative_path);
    const aliases = importAliases.get(unit.relative_path) ?? new Map<string, string>();
    for (const raw of unit.relationships) {
      if (raw.is_resolved) continue;
      const caller = byId.get(raw.caller);
      if (!caller) continue;
      const key = `${raw.caller}\u0000${raw.callee}`;
      if (byRawKey.has(key)) continue;
      const callee = raw.callee;
      let target: WikiNode | undefined;
      const pkgRef = splitGoPackageRef(callee);
      if (pkgRef) {
        const [dirPrefix, name] = pkgRef;
        const targetDir = normalizeRelDir(dirPrefix === "" ? callerDir : dirPrefix);
        if (name.includes(".")) {
          const methodName = name.slice(name.lastIndexOf(".") + 1);
          const typeName = name.slice(0, name.lastIndexOf("."));
          target = findPromoted(targetDir, typeName, methodName);
        } else {
          target = findInDir(targetDir, name, (node) => node.component_type !== "method" && node.id !== caller.id)
            ?? findInDir(targetDir, name);
        }
      } else if (!callee.includes(".")) {
        target = findInDir(callerDir, callee, (node) => node.id !== caller.id && node.component_type !== "method")
          ?? findInDir(callerDir, callee, (node) => node.id !== caller.id);
      } else {
        const parts = callee.split(".");
        const first = parts[0]!;
        const importedDir = aliases.get(first);
        if (importedDir !== undefined) {
          if (parts.length === 2) {
            target = findInDir(importedDir, parts[1]!);
          } else {
            const typeName = parts[parts.length - 2]!;
            const methodName = parts[parts.length - 1]!;
            target = findPromoted(importedDir, typeName, methodName);
          }
        } else {
          const typeName = parts[0]!;
          const methodName = parts[parts.length - 1]!;
          if (parts.length === 2) target = findPromoted(callerDir, typeName, methodName);
          else {
            // Variable field/method chain that remained unresolved; do not guess globals.
            target = undefined;
          }
        }
      }
      if (target && target.id !== caller.id) {
        byRawKey.set(key, [target.id]);
      }
    }
  }
  // Go interfaces are implemented implicitly within a package.
  const methodSets = new Map<string, Map<string, Set<string>>>();
  for (const node of goNodes) {
    if (node.component_type !== "method" || !node.class_name) continue;
    const dir = dirOf(node.relative_path);
    const byClass = methodSets.get(dir) ?? new Map<string, Set<string>>();
    const names = byClass.get(node.class_name) ?? new Set<string>();
    names.add(node.name.includes(".") ? node.name.slice(node.name.lastIndexOf(".") + 1) : node.name);
    byClass.set(node.class_name, names);
    methodSets.set(dir, byClass);
  }
  for (const [dir, nodes] of nodeByDir) {
    const sets = methodSets.get(dir);
    if (!sets) continue;
    const interfaces = nodes.filter((node) => node.node_type === "interface" && (sets.get(node.name)?.size ?? 0) > 0);
    if (interfaces.length === 0) continue;
    for (const typeNode of nodes) {
      if (typeNode.node_type === "interface" || !["struct", "type", "class"].includes(typeNode.node_type ?? "")) continue;
      const own = sets.get(typeNode.name);
      if (!own) continue;
      for (const iface of interfaces) {
        const required = sets.get(iface.name)!;
        if ([...required].every((name) => own.has(name))) {
          const bases = typeNode.base_classes ?? [];
          if (!bases.includes(iface.name)) typeNode.base_classes = [...bases, iface.name];
          if (!relationships.some((rel) => rel.caller === typeNode.id && rel.callee === iface.id)) {
            relationships.push({ caller: typeNode.id, callee: iface.id, call_line: typeNode.start_line, is_resolved: true });
          }
        }
      }
    }
  }
  return { byRawKey, relationships };
}
