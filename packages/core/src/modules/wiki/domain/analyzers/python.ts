import type { CallRelationship, WikiNode } from "../types.js";
import {
  dedupeRelationships,
  docstringFromBody,
  isKeyword,
  linesOf,
  makeNode,
  tokenize,
} from "./common.js";
import type { AnalyzedFile, WikiImport } from "./analyzerTypes.js";

const PYTHON_OBJECT_METHODS = new Set([
  "append", "extend", "insert", "remove", "pop", "clear", "index", "count", "sort", "reverse",
  "copy", "keys", "values", "items", "get", "update", "setdefault", "popitem", "add", "discard",
  "union", "intersection", "difference", "issubset", "issuperset", "split", "rsplit", "join",
  "strip", "lstrip", "rstrip", "replace", "lower", "upper", "title", "capitalize", "startswith",
  "endswith", "find", "format", "encode", "decode", "isdigit", "isalpha", "isalnum", "read",
  "write", "close", "flush", "seek", "readline", "readlines", "writelines",
]);
const PYTHON_BUILTIN_BASES = new Set([
  "object", "dict", "list", "tuple", "set", "frozenset", "str", "bytes", "int", "float", "bool",
  "Exception", "ValueError", "TypeError", "KeyError", "RuntimeError", "Enum", "ABC", "Generic",
]);

interface PythonScope {
  kind: "class" | "function" | "local";
  name: string;
  dotted: string;
  indent: number;
  componentId: string | null;
  classDotted?: string;
}

/** Blank comments and all string literals while preserving newlines/offsets. */
function maskPythonSource(text: string): string {
  const out: string[] = [];
  let i = 0;
  const length = text.length;
  const blankRange = (start: number, end: number): void => {
    for (let k = start; k < end; k += 1) out.push(text[k] === "\n" ? "\n" : " ");
  };
  while (i < length) {
    const ch = text[i]!;
    if (ch === "#") {
      let j = i;
      while (j < length && text[j] !== "\n") j += 1;
      blankRange(i, j);
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const triple = text[i + 1] === ch && text[i + 2] === ch;
      let j = i + (triple ? 3 : 1);
      while (j < length) {
        if (text[j] === "\\") { j += 2; continue; }
        if (triple) {
          if (text[j] === ch && text[j + 1] === ch && text[j + 2] === ch) { j += 3; break; }
        } else if (text[j] === ch) {
          j += 1;
          break;
        } else if (text[j] === "\n") {
          break;
        }
        j += 1;
      }
      blankRange(i, Math.min(length, j));
      i = j;
      continue;
    }
    out.push(ch);
    i += 1;
  }
  return out.join("");
}

function pythonBlockEnd(lines: readonly string[], declIndex: number, indent: number, inlineRest: string): number {
  if (inlineRest.trim() !== "" && !inlineRest.trim().startsWith("#")) return declIndex + 1;
  let end = declIndex + 1;
  let lastNonBlank = declIndex + 1;
  let bracketDepth = 0;
  for (let i = declIndex + 1; i < lines.length; i += 1) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trim();
    if (trimmed === "") continue;
    const currentIndent = raw.match(/^\s*/)?.[0].length ?? 0;
    if (bracketDepth === 0 && currentIndent <= indent && !trimmed.startsWith(")")) break;
    // Continuation lines inside brackets are part of the block/header.
    for (const ch of raw) {
      if (ch === "(" || ch === "[" || ch === "{") bracketDepth += 1;
      else if (ch === ")" || ch === "]" || ch === "}") bracketDepth = Math.max(0, bracketDepth - 1);
      else if (ch === "#") break;
    }
    end = i + 1;
    lastNonBlank = i + 1;
  }
  void end;
  return lastNonBlank;
}

function splitPythonParams(raw: string): string[] {
  const params: string[] = [];
  let depth = 0;
  let current = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      if (current.trim() !== "") params.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim() !== "") params.push(current.trim());
  return params
    .map((part) => part.replace(/^[*]+/, "").split(":")[0]!.split("=")[0]!.trim())
    .filter((part) => part !== "" && part !== "/");
}

function parsePythonImports(
  lines: readonly string[],
  modulePath: string,
): { imports: WikiImport[]; moduleImports: Map<string, string>; fromImports: Map<string, string> } {
  const imports: WikiImport[] = [];
  const moduleImports = new Map<string, string>();
  const fromImports = new Map<string, string>();
  let index = 0;
  while (index < lines.length) {
    const trimmed = (lines[index] ?? "").trim();
    // Join parenthesized multiline from-imports.
    let statement = trimmed;
    let line = index + 1;
    if (/^(?:from\s+\S+\s+)?import\s+\(/.test(statement) || /^from\s+\S+\s+import\s+\($/.test(statement)) {
      while (!statement.includes(")") && index + 1 < lines.length) {
        index += 1;
        statement += ` ${(lines[index] ?? "").trim()}`;
      }
    }
    index += 1;
    if (!statement.startsWith("import ") && !statement.startsWith("from ")) continue;
    const fromMatch = /^from\s+(\.*)([\w.]*)\s+import\s+(.+)$/.exec(statement);
    if (fromMatch) {
      const dots = fromMatch[1] ?? "";
      const moduleName = fromMatch[2] ?? "";
      let base: string;
      if (dots !== "") {
        const packageParts = modulePath.split(".").slice(0, -1);
        const drop = Math.max(0, dots.length - 1);
        const kept = packageParts.slice(0, Math.max(0, packageParts.length - drop));
        base = [...kept, ...(moduleName ? moduleName.split(".") : [])].filter(Boolean).join(".");
      } else {
        base = moduleName;
      }
      const names = (fromMatch[3] ?? "").replace(/[()]/g, "").split(",");
      for (const rawPart of names) {
        const part = rawPart.trim();
        if (part === "" || part === "*") continue;
        const aliasMatch = /^([A-Za-z_]\w*)\s+as\s+([A-Za-z_]\w*)$/.exec(part);
        const imported = aliasMatch ? aliasMatch[1]! : part;
        const local = aliasMatch ? aliasMatch[2]! : imported;
        const target = base ? `${base}.${imported}` : imported;
        fromImports.set(local, target);
        imports.push({ source: base || ".", imported, local, line });
      }
      continue;
    }
    const moduleMatch = /^import\s+(.+)$/.exec(statement);
    if (moduleMatch) {
      for (const rawPart of (moduleMatch[1] ?? "").split(",")) {
        const part = rawPart.trim();
        if (part === "") continue;
        const aliasMatch = /^([\w.]+)\s+as\s+([A-Za-z_]\w*)$/.exec(part);
        const full = aliasMatch ? aliasMatch[1]! : part;
        const local = aliasMatch ? aliasMatch[2]! : full.split(".")[0]!;
        moduleImports.set(local, aliasMatch ? full : local);
        imports.push({ source: full, local, line });
      }
    }
  }
  return { imports, moduleImports, fromImports };
}

interface PythonCall {
  chain: string[];
  line: number;
}

function extractPythonCalls(masked: string): PythonCall[] {
  const tokens = tokenize(masked).filter((token) => token.kind !== "newline");
  const calls: PythonCall[] = [];
  const skipNames = new Set([
    "if", "elif", "for", "while", "return", "yield", "raise", "assert", "with", "except", "def",
    "class", "lambda", "not", "and", "or", "in", "is", "del", "global", "nonlocal", "import",
    "from", "as", "print", "super",
  ]);
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.kind !== "identifier" || tokens[i + 1]?.text !== "(") continue;
    if (skipNames.has(token.text) || isKeyword(token.text)) continue;
    const prev = tokens[i - 1];
    if (prev && (prev.text === "def" || prev.text === "class")) continue;
    // `from x import (a, b)` and grouping parentheses after keywords aren't calls.
    if (prev?.text === "import" || prev?.text === "from") continue;
    let chain: string[];
    if (prev?.text === ".") {
      const parts: string[] = [token.text];
      let cursor = i - 1;
      let simple = true;
      while (cursor >= 0 && tokens[cursor]!.text === ".") {
        const receiver = tokens[cursor - 1];
        if (receiver?.kind === "identifier") {
          parts.unshift(receiver.text);
          cursor -= 2;
          continue;
        }
        if (receiver?.text === ")" && tokens[cursor - 2]?.text === "(" && tokens[cursor - 3]?.text === "super") {
          parts.unshift("super()");
          cursor -= 4;
          break;
        }
        simple = false;
        break;
      }
      // If the receiver is itself a call/subscript result, the attribute name alone is used.
      chain = simple ? parts : [token.text];
    } else {
      chain = [token.text];
    }
    calls.push({ chain, line: token.line });
  }
  return calls;
}

export function analyzePythonFile(relativePath: string, text: string): AnalyzedFile {
  if (text.trim() === "") return { relative_path: relativePath, language: "python", nodes: [], relationships: [], imports: [] };
  const lines = linesOf(text);
  const masked = maskPythonSource(text);
  const maskedLines = linesOf(masked);
  let modulePath = relativePath.replace(/\\/g, "/").replace(/\.[^.]+$/, "").replaceAll("/", ".");
  if (modulePath.endsWith(".__init__")) modulePath = modulePath.slice(0, -".__init__".length);
  const { imports, moduleImports, fromImports } = parsePythonImports(maskedLines, modulePath);

  const nodes: WikiNode[] = [];
  const scopes: PythonScope[] = [];
  const topLevelNodes = new Map<string, WikiNode>();
  const classMethods = new Map<string, Set<string>>();
  const classBases = new Map<string, string[]>();
  const classNodes = new Map<string, WikiNode>();
  const nestedDefNames = new Map<string, Set<string>>();
  const varTypes = new Map<string, string>();
  const varOrigins = new Map<string, string>();

  const enclosingClasses = (): string[] => scopes.filter((scope) => scope.kind === "class").map((scope) => scope.dotted);
  const insideFunction = (): boolean => scopes.some((scope) => scope.kind === "function" || scope.kind === "local");
  const currentComponent = (): string | null => {
    for (let i = scopes.length - 1; i >= 0; i -= 1) if (scopes[i]!.componentId) return scopes[i]!.componentId;
    return null;
  };
  const enclosingFunctionComponent = (): string | null => {
    for (let i = scopes.length - 1; i >= 0; i -= 1) {
      if (scopes[i]!.kind === "function" || scopes[i]!.kind === "local") return scopes[i]!.componentId ?? currentComponentBefore(i);
    }
    return currentComponent();
  };
  const currentComponentBefore = (index: number): string | null => {
    for (let i = index - 1; i >= 0; i -= 1) if (scopes[i]!.componentId) return scopes[i]!.componentId;
    return null;
  };

  let index = 0;
  while (index < lines.length) {
    const rawLine = lines[index]!;
    const maskedLine = maskedLines[index] ?? "";
    const trimmed = maskedLine.trim();
    const rawTrimmed = rawLine.trim();
    if (trimmed === "" || rawTrimmed.startsWith("#")) {
      index += 1;
      continue;
    }
    // Track simple assignments for receiver typing (processed as encountered).
    const indent = rawLine.match(/^\s*/)?.[0].length ?? 0;
    while (scopes.length > 0 && indent <= scopes[scopes.length - 1]!.indent) scopes.pop();

    // Imports may appear anywhere; they're parsed separately above.
    const classMatch = /^(?:async\s+)?class\s+([A-Za-z_]\w*)\s*(?:\(([^)]*)\))?\s*:(.*)$/.exec(maskedLine.trimStart());
    if (classMatch) {
      const name = classMatch[1]!;
      const basesRaw = classMatch[2] ?? "";
      const bases = basesRaw.split(",").map((part) => part.trim()).filter((part) => part !== "");
      const localEnclosing = insideFunction();
      const enclosing = enclosingClasses();
      const dotted = enclosing.length > 0 ? `${enclosing.join(".")}.${name}` : name;
      const declLine = index + 1;
      const endLine = pythonBlockEnd(lines, index, indent, classMatch[3] ?? "");
      if (!localEnclosing) {
        const id = `${relativePath}::${dotted}`;
        const node = makeNode({
          relativePath,
          name: dotted,
          logicalName: dotted,
          componentType: "class",
          nodeType: "class",
          language: "python",
          lines,
          startLine: declLine,
          endLine,
          baseClasses: bases.length > 0 ? bases : null,
          className: enclosing.length > 0 ? enclosing.join(".") : null,
          qualifiedName: `${modulePath}.${dotted}`,
          displayName: `class ${dotted}`,
          docstring: docstringFromBody(lines, declLine + 1, endLine),
        });
        nodes.push(node);
        classNodes.set(dotted, node);
        classMethods.set(dotted, new Set());
        classBases.set(dotted, bases.map((base) => base.split(".").pop() ?? base));
        if (enclosing.length === 0) topLevelNodes.set(name, node);
        // Base-class edges resolved after all classes exist (handled below).
        scopes.push({
          kind: "class",
          name,
          dotted,
          indent,
          componentId: id,
          classDotted: dotted,
        });
      } else {
        scopes.push({ kind: "class", name, dotted, indent, componentId: null, classDotted: dotted });
      }
      index += 1;
      // Inline class suite on one line is rare; skip carefully.
      continue;
    }

    const funcMatch = /^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([\s\S]*?)\)\s*(?:->\s*[^:]+)?\s*:(.*)$/.exec(maskedLine.trimStart());
    if (funcMatch) {
      const name = funcMatch[1]!;
      let paramsRaw = funcMatch[2] ?? "";
      let rest = funcMatch[3] ?? "";
      // Multiline parameter lists.
      let headerEndIndex = index;
      if (!maskedLine.includes(")") || (maskedLine.indexOf(")") < maskedLine.indexOf("def") + name.length)) {
        let scan = index + 1;
        while (scan < lines.length) {
          paramsRaw += ` ${maskedLines[scan]!.trim()}`;
          const closeMatch = /\)\s*(?:->\s*[^:]+)?\s*:(.*)$/.exec(maskedLines[scan] ?? "");
          if (closeMatch) {
            rest = closeMatch[1] ?? "";
            headerEndIndex = scan;
            break;
          }
          scan += 1;
        }
      }
      const params = splitPythonParams(paramsRaw);
      const declLine = index + 1;
      const endLine = pythonBlockEnd(lines, headerEndIndex, indent, rest);
      const localEnclosing = insideFunction();
      const topMost = scopes.length === 0;
      const topScope = scopes[scopes.length - 1];
      if (topMost) {
        if (!name.startsWith("_test_")) {
          const id = `${relativePath}::${name}`;
          const node = makeNode({
            relativePath,
            name,
            logicalName: name,
            componentType: "function",
            nodeType: "function",
            language: "python",
            lines,
            startLine: declLine,
            endLine,
            parameters: params,
            qualifiedName: `${modulePath}.${name}`,
            displayName: `function ${name}`,
            docstring: docstringFromBody(lines, declLine + 1, endLine),
          });
          nodes.push(node);
          topLevelNodes.set(name, node);
          scopes.push({ kind: "function", name, dotted: name, indent, componentId: id });
        } else {
          scopes.push({ kind: "local", name, dotted: name, indent, componentId: null });
        }
      } else if (!localEnclosing && topScope?.kind === "class" && topScope.componentId) {
        const classDotted = topScope.dotted;
        const dotted = `${classDotted}.${name}`;
        const id = `${relativePath}::${dotted}`;
        const node = makeNode({
          relativePath,
          name: dotted,
          logicalName: dotted,
          componentType: "method",
          nodeType: "method",
          language: "python",
          lines,
          startLine: declLine,
          endLine,
          parameters: params,
          className: classDotted,
          qualifiedName: `${modulePath}.${dotted}`,
          displayName: `method ${dotted}`,
          docstring: docstringFromBody(lines, declLine + 1, endLine),
        });
        nodes.push(node);
        classMethods.get(classDotted)?.add(name);
        scopes.push({
          kind: "function",
          name,
          dotted,
          indent,
          componentId: id,
          classDotted,
        });
      } else {
        // Nested function/local method: calls still belong to the enclosing component.
        const owner = enclosingFunctionComponent() ?? currentComponent();
        if (owner) {
          const set = nestedDefNames.get(owner) ?? new Set<string>();
          set.add(name);
          nestedDefNames.set(owner, set);
        }
        scopes.push({ kind: "local", name, dotted: name, indent, componentId: null });
      }
      index = headerEndIndex + 1;
      continue;
    }

    // Simple receiver type / origin tracking for assignments at any scope.
    const assign = /^\s*([A-Za-z_]\w*)\s*(?::[^=]+)?=\s*([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*\(/.exec(maskedLine);
    if (assign) {
      const target = assign[1]!;
      const chain = assign[2]!.split(".");
      const root = chain[0]!;
      const rest = chain.slice(1);
      if (classNodes.has(root) && rest.length === 0) {
        varTypes.set(target, root);
      } else if (fromImports.has(root)) {
        varOrigins.set(target, [fromImports.get(root)!, ...rest].join("."));
      } else if (moduleImports.has(root)) {
        varOrigins.set(target, [moduleImports.get(root)!, ...rest].join("."));
      }
    }
    index += 1;
  }

  // Resolve helper methods.
  const resolveMethodOnClass = (classDotted: string | null, method: string): [string, boolean] | null => {
    if (!classDotted) return [method, false];
    if (classMethods.get(classDotted)?.has(method)) {
      return [`${relativePath}::${classDotted}.${method}`, true];
    }
    return null;
  };
  const resolveMethodViaBases = (classDotted: string, method: string): [string, boolean] | null => {
    const seen = new Set<string>();
    const queue = [...(classBases.get(classDotted) ?? [])];
    while (queue.length > 0) {
      const base = queue.shift()!;
      if (seen.has(base)) continue;
      seen.add(base);
      if (classMethods.get(base)?.has(method)) {
        return [`${relativePath}::${base}.${method}`, true];
      }
      if (classBases.has(base)) {
        queue.push(...(classBases.get(base) ?? []));
        continue;
      }
      if (fromImports.has(base)) {
        return [`${fromImports.get(base)}.${method}`, false];
      }
    }
    return null;
  };
  const resolveNameReference = (name: string): [string, boolean] | null => {
    if (name === "") return null;
    if (name.includes(".")) {
      const [head, ...rest] = name.split(".");
      if (fromImports.has(head!)) return [[fromImports.get(head!)!, ...rest].join("."), false];
      if (moduleImports.has(head!)) return [[moduleImports.get(head!)!, ...rest].join("."), false];
      return [name, false];
    }
    const sameFile = topLevelNodes.get(name);
    if (sameFile) return [sameFile.id, true];
    if (fromImports.has(name)) return [fromImports.get(name)!, false];
    if (moduleImports.has(name)) return [moduleImports.get(name)!, false];
    return [name, false];
  };
  const classifyCall = (chain: string[], callerClass: string | null): [string, boolean] | null => {
    if (chain.length === 1) {
      const name = chain[0]!;
      return resolveNameReference(name);
    }
    const root = chain[0]!;
    const rest = chain.slice(1);
    if ((root === "self" || root === "cls") && rest.length === 1) {
      const method = rest[0]!;
      if (callerClass) {
        const own = resolveMethodOnClass(callerClass, method);
        if (own) return own;
        const inherited = resolveMethodViaBases(callerClass, method);
        if (inherited) return inherited;
        return [`${modulePath}.${callerClass}.${method}`, false];
      }
      return [method, false];
    }
    if (root === "super()" && rest.length === 1) {
      const method = rest[0]!;
      if (callerClass) {
        const inherited = resolveMethodViaBases(callerClass, method);
        if (inherited) return inherited;
      }
      return [method, false];
    }
    const method = rest[rest.length - 1]!;
    if (varTypes.has(root)) {
      const ownerClass = varTypes.get(root)!;
      if (rest.length === 1) {
        const own = resolveMethodOnClass(ownerClass, method);
        if (own) return own;
        return [`${modulePath}.${ownerClass}.${method}`, false];
      }
      return [`${ownerClass}.${rest.join(".")}`, false];
    }
    if (classMethods.has(root) && rest.length === 1) {
      const own = resolveMethodOnClass(root, method);
      if (own) return own;
      const inherited = resolveMethodViaBases(root, method);
      if (inherited) return inherited;
    }
    if (fromImports.has(root)) return [[fromImports.get(root)!, ...rest].join("."), false];
    if (moduleImports.has(root)) return [[moduleImports.get(root)!, ...rest].join("."), false];
    if (varOrigins.has(root)) return [[varOrigins.get(root)!, ...rest].join("."), false];
    return [chain.join("."), false];
  };

  // Calls, attributed to the innermost component whose range covers the line.
  const relationships: CallRelationship[] = [];
  const callNodes = [...nodes].sort((a, b) => (b.start_line - a.start_line) || (a.end_line - b.end_line) || a.id.localeCompare(b.id));
  const callerLineCache = new Map<number, WikiNode | undefined>();
  const callerForLine = (line: number): WikiNode | undefined => {
    if (callerLineCache.has(line)) return callerLineCache.get(line);
    const found = callNodes.find((node) => node.start_line <= line && line <= node.end_line);
    callerLineCache.set(line, found);
    return found;
  };
  const calls = extractPythonCalls(masked);
  const seen = new Set<string>();
  for (const call of calls) {
    const caller = callerForLine(call.line);
    if (!caller) continue;
    const chain = call.chain;
    if (chain.length === 1) {
      const name = chain[0]!;
      if (nestedDefNames.get(caller.id)?.has(name)) continue;
    }
    const callerDef = caller;
    const callerClass = callerDef.component_type === "class"
      ? callerDef.name
      : (callerDef?.class_name ?? null);
    if (callerClass && chain.length === 1 && classMethods.get(callerClass)?.has(chain[0]!) && callerDef?.component_type !== "class") {
      // Unqualified sibling method call inside a class method (not typical Python, but resolves).
      const resolved = resolveMethodOnClass(callerClass, chain[0]!);
      if (resolved) {
        const key = `${caller.id}\u0000${resolved[0]}`;
        if (!seen.has(key)) {
          seen.add(key);
          relationships.push({ caller: caller.id, callee: resolved[0], call_line: call.line, is_resolved: resolved[1] });
        }
        continue;
      }
    }
    const classified = classifyCall(chain, callerClass);
    if (!classified) continue;
    let [callee, resolved] = classified;
    if (resolved && callee === caller.id) continue;
    // Python object methods on unknown receivers are not emitted.
    if (!resolved && chain.length === 1 && PYTHON_OBJECT_METHODS.has(callee)) {
      // Builtin string/list/dict method names on bare receivers are still calls in
      // AST terms only when resolved; leave them for the global filter instead.
    }
    const key = `${caller.id}\u0000${callee}`;
    if (seen.has(key)) continue;
    seen.add(key);
    relationships.push({ caller: caller.id, callee, call_line: call.line, is_resolved: resolved });
  }

  // Base-class relationships.
  for (const [classDotted, bases] of classBases) {
    const classNode = classNodes.get(classDotted);
    if (!classNode) continue;
    for (const rawBase of bases) {
      if (rawBase === "" || PYTHON_BUILTIN_BASES.has(rawBase)) continue;
      const resolved = resolveNameReference(rawBase);
      if (!resolved) continue;
      if (resolved[1] && resolved[0] === classNode.id) continue;
      const key = `${classNode.id}\u0000${resolved[0]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      relationships.push({ caller: classNode.id, callee: resolved[0], call_line: classNode.start_line, is_resolved: resolved[1] });
    }
  }

  return {
    relative_path: relativePath,
    language: "python",
    nodes,
    relationships: dedupeRelationships(relationships),
    imports,
  };
}
