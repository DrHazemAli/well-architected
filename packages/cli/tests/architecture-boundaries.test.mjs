import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";
import ts from "typescript";

const SRC = resolve(import.meta.dirname, "..", "src");

const LAYER_ALLOW = {
  core: new Set(["core"]),
  domain: new Set(["core", "domain"]),
  infrastructure: new Set(["core", "domain", "infrastructure"]),
  commands: new Set(["core", "domain", "commands"]),
  terminal: new Set(["core", "domain", "commands", "terminal"]),
  mcp: new Set(["core", "domain", "infrastructure", "mcp"]),
  app: new Set(["core", "domain", "infrastructure", "commands", "terminal", "mcp", "app", "runtime", "version"]),
  cli: new Set(["app", "core", "cli"]),
};

function layerOf(path) {
  return path.includes("/") ? path.split("/")[0] : path.replace(/\.ts$/, "");
}

function normalizedTarget(fromPath, specifier) {
  if (!specifier.startsWith(".")) return null;
  const base = resolve("/virtual", fromPath, "..", specifier);
  const rel = relative("/virtual", base).replaceAll("\\", "/");
  if (rel.endsWith(".js")) return rel.slice(0, -3) + ".ts";
  if (rel.endsWith(".ts")) return rel;
  return rel + ".ts";
}

export function analyzeProject(files) {
  const graph = new Map();
  const violations = [];
  const imports = new Map();
  for (const [path, text] of files) {
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const deps = new Set();
    const importedFrom = new Map();
    const visit = (node) => {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const spec = node.moduleSpecifier;
        if (spec && ts.isStringLiteral(spec)) {
          const target = normalizedTarget(path, spec.text);
          if (target) {
            deps.add(target);
            if (ts.isImportDeclaration(node) && node.importClause) {
              const bindings = [];
              if (node.importClause.name) bindings.push(node.importClause.name.text);
              const named = node.importClause.namedBindings;
              if (named && ts.isNamespaceImport(named)) bindings.push(named.name.text);
              if (named && ts.isNamedImports(named)) {
                for (const element of named.elements) bindings.push(element.name.text);
              }
              for (const name of bindings) importedFrom.set(name, target);
            }
          }
        }
      }
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) {
        const target = normalizedTarget(path, node.arguments[0].text);
        if (target) deps.add(target);
      }
      if (ts.isPropertyAccessExpression(node) && node.expression.getText(source) === "process" && node.name.text === "env") {
        if (path.startsWith("domain/") || path.startsWith("commands/") || (path.startsWith("infrastructure/providers/") && !path.endsWith("AgentProviders.ts"))) {
          violations.push(`${path}: direct process.env access`);
        }
      }
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
        const target = importedFrom.get(node.expression.text);
        if (target && path !== "app/CompositionRoot.ts" && (path.startsWith("domain/") || path.startsWith("commands/") || path === "app/Application.ts")) {
          const targetLayer = layerOf(target);
          if (["infrastructure", "mcp", "runtime", "terminal"].includes(targetLayer)) {
            violations.push(`${path}: unauthorized adapter construction of ${node.expression.text}`);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    graph.set(path, deps);
    imports.set(path, importedFrom);
    for (const target of deps) {
      if (!files.has(target)) continue;
      const fromLayer = layerOf(path);
      const toLayer = layerOf(target);
      const allowed = LAYER_ALLOW[fromLayer];
      if (allowed && !allowed.has(toLayer)) {
        violations.push(`${path}: forbidden ${fromLayer} -> ${toLayer} import ${target}`);
      }
    }
    if ((path.startsWith("domain/config/") || path === "domain/modelConfig.ts" || path.startsWith("domain/tools/") || path.startsWith("domain/wiki/")) && /from\s+["']yaml["']/.test(text)) {
      violations.push(`${path}: domain config code must not parse YAML`);
    }
  }
  const index = new Map();
  let next = 0;
  const stack = [];
  const onStack = new Set();
  const low = new Map();
  const ids = new Map();
  const cyclic = [];
  const strong = (node) => {
    ids.set(node, next); low.set(node, next); next += 1;
    stack.push(node); onStack.add(node);
    for (const dep of graph.get(node) ?? []) {
      if (!graph.has(dep)) continue;
      if (!ids.has(dep)) { strong(dep); low.set(node, Math.min(low.get(node), low.get(dep))); }
      else if (onStack.has(dep)) low.set(node, Math.min(low.get(node), ids.get(dep)));
    }
    if (low.get(node) === ids.get(node)) {
      const component = [];
      while (true) {
        const item = stack.pop();
        onStack.delete(item);
        component.push(item);
        if (item === node) break;
      }
      if (component.length > 1) cyclic.push(component);
    }
  };
  for (const node of graph.keys()) if (!ids.has(node)) strong(node);
  for (const component of cyclic) violations.push(`circular dependency: ${component.join(" -> ")}`);
  return violations;
}

async function readSourceTree(root) {
  const files = new Map();
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && entry.name.endsWith(".ts")) {
        const rel = relative(root, full).replaceAll("\\", "/");
        files.set(rel, await readFile(full, "utf8"));
      }
    }
  };
  await walk(root);
  return files;
}

function cleanFixture() {
  return new Map([
    ["core/errors.ts", "export class ErrorX extends Error {}"],
    ["domain/x.ts", "import { ErrorX } from '../core/errors.js'; export class X extends ErrorX {}"],
    ["infrastructure/x.ts", "import { X } from '../domain/x.js'; export class Adapter { run() { return new X(); } }"],
    ["commands/x.ts", "import type { X } from '../domain/x.js'; export const use = (x: X) => x;"],
    ["terminal/Progress.ts", "export class Progress {}"],
    ["runtime/assets.ts", "export class AssetLocator {}"],
    ["app/CompositionRoot.ts", "import { Adapter } from '../infrastructure/x.js'; export class Root { adapter = new Adapter(); }"],
  ]);
}

test("architecture boundaries pass across the full CLI source tree", async () => {
  const files = await readSourceTree(SRC);
  assert.deepEqual(analyzeProject(files), []);
});

test("architecture boundary checker detects controlled violations", () => {
  const base = cleanFixture();
  assert.deepEqual(analyzeProject(base), []);

  const add = (path, text) => new Map([...base, [path, text]]);
  assert.match(analyzeProject(add("domain/bad.ts", "import { Adapter } from '../infrastructure/x.js'; void Adapter;"))[0], /forbidden domain -> infrastructure/);
  assert.match(analyzeProject(add("commands/bad.ts", "import { Adapter } from '../infrastructure/x.js'; void Adapter;"))[0], /forbidden commands -> infrastructure/);
  assert.match(analyzeProject(add("commands/bad.ts", "import { Progress } from '../terminal/Progress.js'; void Progress;"))[0], /forbidden commands -> terminal/);
  assert.match(analyzeProject(add("domain/bad.ts", "import { AssetLocator } from '../runtime/assets.js'; void AssetLocator;"))[0], /forbidden domain -> runtime/);
  assert.match(analyzeProject(add("domain/bad.ts", "import { X } from '../infrastructure/x.js'; export const x = new X();"))[0], /unauthorized adapter construction/);
  assert.match(analyzeProject(add("commands/bad.ts", "export const x = process.env.HOME;"))[0], /direct process.env/);
  assert.match(analyzeProject(add("domain/config/bad.ts", "import { parse } from 'yaml'; export const x = parse;"))[0], /must not parse YAML/);
  const cycle = new Map([...base, ["domain/a.ts", "import './b.js';"], ["domain/b.ts", "import './a.js';"]]);
  assert.match(analyzeProject(cycle).join("\n"), /circular dependency/);
  const dynamic = add("domain/bad.ts", "export const x = import('../infrastructure/x.js');");
  assert.match(analyzeProject(dynamic).join("\n"), /forbidden domain -> infrastructure/);
});
