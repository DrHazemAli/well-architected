import type { CallRelationship, WikiNode } from "../types.js";
import { dedupeRelationships, extractCallSites, linesOf, makeNode, parseParameters, splitTopLevel } from "./common.js";
import type { AnalyzedFile, WikiImport } from "./analyzerTypes.js";

const RUBY_BUILTINS = new Set([
  "Enumerable","Comparable","Kernel","Object","BasicObject","Module","Class","String","Array","Hash","Integer",
  "Float","Symbol","Range","Regexp","Time","File","Dir","IO","Struct","Math","JSON","Enumerable::Hash",
]);
const RUBY_NOISE = new Set(["raise","fail","puts","print","p","require","require_relative","include","extend","attr_reader","attr_accessor","attr_writer","to_s","to_i","to_f","nil?","empty?","push","pop","each","map","select","sort","puts"]);

function rubyBlockEnd(lines: readonly string[], startIndex: number): number {
  let depth = 0;
  let end = startIndex + 1;
  const opener = /^(?:class|module|def|if|unless|case|while|until|for|begin|do)\b/;
  for (let i = startIndex; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? "").replace(/#.*$/, "").trim();
    if (opener.test(trimmed)) depth += 1;
    // modifier if/unless don't open blocks; `do` in comment stripped; `end` closes
    if (/^end\b/.test(trimmed)) depth -= 1;
    if (i > startIndex) {
      end = i + 1;
      if (depth <= 0) break;
    }
  }
  return end;
}

function parseRubyImports(text: string): WikiImport[] {
  const result: WikiImport[] = [];
  linesOf(text).forEach((raw, index) => {
    const match = /^(require_relative|require)\s+["']([^"']+)["']/.exec(raw.trim());
    if (!match) return;
    const source = match[2]!;
    result.push({ source: match[1] === "require_relative" ? `./${source.replace(/^\.\//, "")}` : source, local: source.split("/").pop()!.replace(/\.[^.]+$/, ""), line: index + 1 });
  });
  return result;
}

export function analyzeRubyFile(relativePath: string, text: string): AnalyzedFile {
  if (text.trim() === "") return { relative_path: relativePath, language: "ruby", nodes: [], relationships: [], imports: [] };
  const lines = linesOf(text);
  const nodes: WikiNode[] = [];
  const rawRelationships: CallRelationship[] = [];
  const stack: Array<{ kind: "class" | "module" | "def"; logical: string; id: string; indent: number }> = [];

  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index]!;
    const cleaned = raw.replace(/#.*$/, "");
    const trimmed = cleaned.trim();
    if (trimmed === "") continue;
    const indent = raw.match(/^\s*/)?.[0].length ?? 0;
    while (stack.length > 0 && (trimmed === "end" || /^end\b/.test(trimmed)) && indent <= stack[stack.length - 1]!.indent) stack.pop();
    const classMatch = /^(class|module)\s+([\w:]+)(?:\s*<\s*([\w:]+))?/.exec(trimmed);
    if (classMatch) {
      const kind = classMatch[1] as "class" | "module";
      const rawName = classMatch[2]!;
      const name = rawName.split("::").pop()!;
      const enclosing = [...stack].reverse().find((entry) => entry.kind === "class" || entry.kind === "module");
      const logical = enclosing && enclosing.kind !== kind ? `${enclosing.logical}.${name}` : enclosing ? `${enclosing.logical}.${name}` : name;
      // Reference top-level names do not prefix nested modules except dotted? Ruby sample module Pipeline contains class Buffer -> name Buffer (not Pipeline.Buffer)
      const displayName = name;
      const endLine = rubyBlockEnd(lines, index);
      const node = makeNode({
        relativePath,
        name,
        logicalName: logical,
        componentType: kind,
        nodeType: kind,
        language: "ruby",
        lines,
        startLine: index + 1,
        endLine,
        baseClasses: classMatch[3] ? [classMatch[3]!.split("::").pop()!] : null,
        displayName: `${kind} ${displayName}`,
      });
      node.name = name;
      // makeNode computed id from logical; override to reference behavior (top-level/nested short name for sample)
      node.id = `${relativePath}::${name}`;
      node.component_id = node.id;
      nodes.push(node);
      const doc = precedingRubyDoc(lines, index);
      if (doc) { node.docstring = doc; node.has_docstring = true; }
      stack.push({ kind, logical: name, id: node.id, indent });
      if (classMatch[3]) {
        const base = classMatch[3]!.split("::").pop()!;
        if (!RUBY_BUILTINS.has(base)) rawRelationships.push({ caller: node.id, callee: base, call_line: index + 1, is_resolved: false });
      }
      continue;
    }
    const includeMatch = /^(include|extend)\s+([\w:]+)/.exec(trimmed);
    if (includeMatch) {
      const current = [...stack].reverse().find((entry) => entry.kind === "class" || entry.kind === "module");
      const mixin = includeMatch[2]!.split("::").pop()!;
      if (current && !RUBY_BUILTINS.has(mixin)) {
        rawRelationships.push({ caller: current.id, callee: mixin, call_line: index + 1, is_resolved: false });
      }
      continue;
    }
    const defMatch = /^def\s+(self\.)?([\w!?=]+)(?:\s*\(([^)]*)\))?/.exec(trimmed);
    if (defMatch) {
      const name = defMatch[2]!;
      const owner = [...stack].reverse().find((entry) => entry.kind === "class" || entry.kind === "module");
      const isMethod = owner !== undefined && owner.kind === "class" || (owner !== undefined && (trimmed.includes("self.") || owner.kind === "module"));
      // In Ruby all defs directly inside class/module become methods (including module methods).
      const methodOwner = [...stack].reverse().find((entry) => entry.kind === "class" || entry.kind === "module");
      const isMethodFinal = methodOwner !== undefined;
      const logical = isMethodFinal ? `${methodOwner.logical}.${name}` : name;
      const endLine = rubyBlockEnd(lines, index);
      const params = defMatch[3] !== undefined ? parseParameters(defMatch[3]) : [];
      const node = makeNode({
        relativePath,
        name: logical,
        logicalName: logical,
        componentType: isMethodFinal ? "method" : "function",
        nodeType: isMethodFinal ? "method" : "function",
        language: "ruby",
        lines,
        startLine: index + 1,
        endLine,
        parameters: params,
        className: isMethodFinal ? methodOwner.logical : null,
        qualifiedName: logical,
        displayName: `${isMethodFinal ? "method" : "function"} ${logical}`,
      });
      nodes.push(node);
      const doc = precedingRubyDoc(lines, index);
      if (doc) { node.docstring = doc; node.has_docstring = true; }
      stack.push({ kind: "def", logical, id: node.id, indent });
      const sourceLines = lines.slice(node.start_line - 1, node.end_line);
      // Strip declaration line prefix from call extraction.
      if (sourceLines.length > 0) {
        const first = sourceLines[0]!;
        const defIdx = first.indexOf("def ");
        const paren = first.indexOf(")", defIdx);
        if (paren >= 0) sourceLines[0] = first.slice(0, paren + 1).replace(/[^\t]/g, " ") + first.slice(paren + 1);
      }
      const callSource = sourceLines.join("\n");
      for (const call of extractCallSites(callSource, node.id, { startLineOffset: node.start_line - 1 })) {
        rawRelationships.push(call);
      }
      void isMethod;
      continue;
    }
  }

  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const nodeByLogical = new Map(nodes.map((node) => [node.name, node]));
  const resolveRuby = (callerId: string, callee: string): { callee: string; isResolved: boolean } => {
    if (RUBY_NOISE.has(callee)) return { callee, isResolved: false };
    // instantiation: `Buffer.new(...)` -> Buffer class
    if (callee.endsWith(".new")) {
      const className = callee.slice(0, -4).split(".").pop()!;
      const target = nodeByLogical.get(className) ?? [...nodesById.values()].find((node) => node.name === className && node.component_type === "class");
      if (target) return { callee: target.id, isResolved: true };
      return { callee: className, isResolved: false };
    }
    // Receiver member calls (`obj.foo`)
    if (callee.includes(".")) {
      const receiver = callee.slice(0, callee.lastIndexOf("."));
      const method = callee.slice(callee.lastIndexOf(".") + 1);
      const caller = nodesById.get(callerId);
      if (caller?.class_name && receiver === caller.class_name) {
        const target = nodeByLogical.get(`${receiver}.${method}`);
        if (target) return { callee: target.id, isResolved: true };
      }
      // `obj.method` where obj is a lowercase variable/local? Do not guess; keep full logical unresolved.
      return { callee: `${receiver}.${method}`, isResolved: false };
    }
    // Bare call: implicit self method in enclosing class
    const caller = nodesById.get(callerId);
    if (caller?.class_name) {
      const sibling = nodeByLogical.get(`${caller.class_name}.${callee}`);
      if (sibling) return { callee: sibling.id, isResolved: true };
    }
    if (caller && !caller.class_name) {
      const top = nodeByLogical.get(callee);
      if (top && top.component_type === "function") return { callee: top.id, isResolved: true };
    }
    return { callee, isResolved: false };
  };
  const relationships: CallRelationship[] = [];
  const noiseMethod = (name: string): boolean => {
    const short = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : name;
    return RUBY_NOISE.has(short) || ["push","pop","each","map","raise","to_s","to_i","puts","print","nil?","empty?"].includes(short);
  };
  for (const raw of rawRelationships) {
    if (noiseMethod(raw.callee)) continue;
    if (raw.is_resolved) { relationships.push(raw); continue; }
    const resolved = resolveRuby(raw.caller, raw.callee);
    if (noiseMethod(resolved.callee)) continue;
    relationships.push({ ...raw, callee: resolved.callee, is_resolved: resolved.isResolved });
  }
  return {
    relative_path: relativePath,
    language: "ruby",
    nodes,
    relationships: dedupeRelationships(relationships),
    imports: parseRubyImports(text),
  };
}

function precedingRubyDoc(lines: readonly string[], lineIndex: number): string {
  const collected: string[] = [];
  let cursor = lineIndex - 1;
  while (cursor >= 0) {
    const trimmed = (lines[cursor] ?? "").trim();
    if (trimmed === "") { if (collected.length === 0) { cursor -= 1; continue; } break; }
    if (!trimmed.startsWith("#")) break;
    collected.unshift(trimmed.replace(/^#\s?/, ""));
    cursor -= 1;
  }
  return collected.join("\n").trim();
}

void splitTopLevel;
