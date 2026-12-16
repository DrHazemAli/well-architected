import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join, posix, relative, resolve } from "node:path";
import { test } from "node:test";
import ts from "typescript";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const CORE_SRC = resolve(ROOT, "packages/core/src");
const CLI_SRC = resolve(ROOT, "packages/cli/src");
const CORE_PACKAGE = resolve(ROOT, "packages/core/package.json");
const CLI_PACKAGE = resolve(ROOT, "packages/cli/package.json");

const RUNTIME_NODE_IO = new Set([
  "node:fs", "node:fs/promises", "node:child_process", "node:os", "node:worker_threads",
  "node:readline", "node:readline/promises", "node:stream", "node:http", "node:https",
  "node:net", "node:tls", "node:dgram", "node:process",
]);

function normalizeTarget(fromPath, specifier) {
  if (!specifier.startsWith(".")) return null;
  const base = resolve("/virtual", fromPath, "..", specifier);
  const rel = relative("/virtual", base).replaceAll("\\", "/");
  if (rel.endsWith(".js")) return rel.slice(0, -3) + ".ts";
  if (rel.endsWith(".ts")) return rel;
  return rel + ".ts";
}

function classify(path) {
  if (path.startsWith("packages/core/src/")) {
    const rel = path.slice("packages/core/src/".length);
    if (rel === "index.ts") return { package: "core", kind: "core-entry-index" };
    if (rel === "node.ts") return { package: "core", kind: "core-entry-node" };
    if (rel.startsWith("kernel/")) return { package: "core", kind: "kernel" };
    if (rel.startsWith("platform/")) return { package: "core", kind: "platform" };
    if (rel.startsWith("infrastructure/")) return { package: "core", kind: "infrastructure" };
    if (rel.startsWith("composition/")) return { package: "core", kind: "composition" };
    const match = /^modules\/([^/]+)\/([^/]+)(?:\/|$)/.exec(rel);
    if (match) {
      const [, module, area] = match;
      const surface = area === "api" ? "api"
        : area === "domain" ? "domain"
        : area === "application" ? "application"
        : area === "infrastructure" || area === "interface" ? "adapter"
        : "unknown";
      return { package: "core", kind: `module-${surface}`, module };
    }
    return { package: "core", kind: "unknown-core" };
  }
  if (path.startsWith("packages/cli/src/")) {
    const rel = path.slice("packages/cli/src/".length);
    if (rel === "cli.ts") return { package: "cli", kind: "cli-entry" };
    if (rel.startsWith("commands/")) return { package: "cli", kind: "cli-commands" };
    if (rel.startsWith("terminal/")) return { package: "cli", kind: "cli-terminal" };
    if (rel.startsWith("composition/")) return { package: "cli", kind: "cli-composition" };
    return { package: "cli", kind: "unknown-cli" };
  }
  return { package: "other", kind: "other" };
}

function isLogic(info) {
  return info.kind === "kernel"
    || info.kind === "platform"
    || info.kind === "module-domain"
    || info.kind === "module-application";
}

const CORE_LOGIC_KINDS = new Set([
  "kernel", "platform", "module-domain", "module-application", "module-api",
]);

function isModuleSurface(info, surface) {
  return info.kind === `module-${surface}`;
}

export function analyzeArchitecture(files, manifests = {}) {
  const violations = [];
  const graph = new Map();
  const importsByFile = new Map();

  const corePkg = manifests.core;
  const cliPkg = manifests.cli;
  if (corePkg) {
    const exports = corePkg.exports ?? {};
    const keys = Object.keys(exports).sort();
    if (JSON.stringify(keys) !== JSON.stringify([".", "./node"])) {
      violations.push(`packages/core/package.json: exports must expose exactly "." and "./node" (got ${keys.join(", ")})`);
    }
    for (const key of [".", "./node"]) {
      const entry = exports[key];
      if (entry === null || typeof entry !== "object" || typeof entry.import !== "string" || typeof entry.types !== "string") {
        violations.push(`packages/core/package.json: export ${key} must declare types and import`);
      }
    }
  }
  if (cliPkg) {
    const deps = cliPkg.dependencies ?? {};
    if (!Object.hasOwn(deps, "@well-architected/core")) {
      violations.push("packages/cli/package.json: CLI must depend on @well-architected/core");
    }
    const runtimeDeps = Object.keys(deps).sort();
    if (JSON.stringify(runtimeDeps) !== JSON.stringify(["@well-architected/core"])) {
      violations.push(`packages/cli/package.json: CLI runtime dependencies must be exactly @well-architected/core (got ${runtimeDeps.join(", ") || "none"})`);
    }
  }
  if (corePkg) {
    const all = { ...(corePkg.dependencies ?? {}), ...(corePkg.devDependencies ?? {}), ...(corePkg.optionalDependencies ?? {}) };
    for (const forbidden of ["well-architected-cli", "@well-architected/cli", "@well-architected/studio"]) {
      if (Object.hasOwn(all, forbidden)) {
        violations.push(`packages/core/package.json: Core must not depend on ${forbidden}`);
      }
    }
  }

  for (const [path, text] of files) {
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const deps = new Set();
    const importedBindings = new Map();
    const info = classify(path);
    if (info.kind.startsWith("unknown")) violations.push(`${path}: source file is not assigned to an architecture layer`);
    const record = (specifier, kind) => {
      const fromSpecifier = (targetPath) => {
        const fromInfo = classify(path);
        const targetInfo = classify(targetPath);
        deps.add(targetPath);
        if (targetPath === path) return;
        if (fromInfo.package === "core" && targetInfo.package !== "core") {
          violations.push(`${path}: core must never depend on ${targetInfo.package} (${targetPath})`);
        }
        if (fromInfo.package === "cli" && targetInfo.package === "core" && !specifier.startsWith("@well-architected/core")) {
          violations.push(`${path}: CLI must import Core through @well-architected/core, not relative path ${specifier}`);
        }
        if (fromInfo.package === "core" && fromInfo.module && targetInfo.module && fromInfo.module !== targetInfo.module) {
          if (!targetPath.startsWith(`packages/core/src/modules/${targetInfo.module}/api/`)) {
            violations.push(`${path}: cross-module import must use ${targetInfo.module}/api (${targetPath})`);
          }
        }
        const allowed = layeredEdge(fromInfo, targetInfo, path, targetPath);
        if (allowed !== true) violations.push(`${path}: ${allowed} (${targetPath})`);
        if (kind === "type" || kind === "reexport" || kind === "dynamic") {
          // Still participates in graph, cycles and layer checks; recorded explicitly for auditability.
        }
      };

      if (specifier === "@well-architected/core" || specifier === "@well-architected/core/node") {
        if (info.package !== "cli") {
          violations.push(`${path}: only CLI hosts may import the Core package (${specifier})`);
          return;
        }
        if (info.kind === "cli-commands" || info.kind === "cli-terminal" || info.kind === "cli-entry") {
          if (specifier === "@well-architected/core/node") {
            violations.push(`${path}: only the host composition root may import @well-architected/core/node`);
          }
        }
        const pkg = manifests.core;
        const exported = pkg?.exports?.[specifier === "@well-architected/core" ? "." : "./node"];
        if (!exported) violations.push(`${path}: package import ${specifier} is not an authorized Core export`);
        return;
      }
      if (specifier.startsWith("@well-architected/core/")) {
        violations.push(`${path}: deep package import ${specifier} is forbidden by Core package exports`);
        return;
      }
      if (specifier === "@well-architected/cli" || specifier.startsWith("@well-architected/cli/")
        || specifier === "well-architected-cli" || specifier.startsWith("well-architected-cli/")) {
        if (info.package === "core") violations.push(`${path}: Core must never depend on CLI`);
        return;
      }
      const target = normalizeTarget(path, specifier);
      if (target) {
        if (!files.has(target)) {
          violations.push(`${path}: import resolves outside the workspace source tree (${specifier})`);
          return;
        }
        fromSpecifier(target);
        return;
      }
      if (specifier.startsWith("node:")) {
        if (CORE_LOGIC_KINDS.has(info.kind)) {
          violations.push(`${path}: ${info.kind} must not depend on Node runtime module ${specifier}`);
        }
      }
      if (specifier === "yaml" && (info.kind === "kernel" || info.kind === "platform")) {
        violations.push(`${path}: configuration parsing must stay in infrastructure adapters`);
      }
      if (info.package === "cli" && !specifier.startsWith(".") && !specifier.startsWith("node:")
        && specifier !== "@well-architected/core" && specifier !== "@well-architected/core/node") {
        violations.push(`${path}: CLI must not import external package ${specifier}; keep shared behavior in Core`);
      }
    };

    const visit = (node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const spec = node.moduleSpecifier.text;
        const clause = node.importClause;
        record(spec, clause?.isTypeOnly ? "type" : "import");
        if (clause) {
          const target = normalizeTarget(path, spec);
          const bindings = [];
          if (clause.name) bindings.push(clause.name.text);
          const named = clause.namedBindings;
          if (named && ts.isNamespaceImport(named)) bindings.push(named.name.text);
          if (named && ts.isNamedImports(named)) {
            for (const el of named.elements) bindings.push(el.name.text);
          }
          for (const name of bindings) importedBindings.set(name, target ?? spec);
        }
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        record(node.moduleSpecifier.text, "reexport");
      } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) {
        record(node.arguments[0].text, "dynamic");
      } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require" && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) {
        record(node.arguments[0].text, "require");
      }
      if (ts.isIdentifier(node)) {
        const isPropertyName = (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
          || (ts.isPropertyAssignment(node.parent) && node.parent.name === node);
        if (!isPropertyName) {
          if (node.text === "process" && (CORE_LOGIC_KINDS.has(info.kind) || info.kind === "cli-commands")) {
            violations.push(`${path}: direct process access is forbidden in ${info.kind}`);
          }
          if (node.text === "Buffer" && CORE_LOGIC_KINDS.has(info.kind)) {
            violations.push(`${path}: Node Buffer is forbidden in ${info.kind}`);
          }
          if (["setTimeout", "setInterval", "clearTimeout", "clearInterval", "fetch"].includes(node.text) && CORE_LOGIC_KINDS.has(info.kind)) {
            violations.push(`${path}: host global ${node.text} is forbidden in ${info.kind}; use an injected port`);
          }
        }
      }
      if (ts.isTypeReferenceNode(node) || ts.isTypeQueryNode(node)) {
        const typeText = node.typeName?.getText(source) ?? "";
        if (typeText === "NodeJS" || typeText.startsWith("NodeJS.")) {
          if (CORE_LOGIC_KINDS.has(info.kind) || info.kind === "core-entry-index") {
            violations.push(`${path}: NodeJS type ${typeText} leaks into ${info.kind}`);
          }
        }
      }
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
        const name = node.expression.text;
        const target = importedBindings.get(name);
        if (target && target.startsWith("packages/")) {
          const targetInfo = classify(target);
          const constructsInfrastructure = targetInfo.kind === "infrastructure"
            || targetInfo.kind === "composition"
            || (targetInfo.module && (targetInfo.kind === "module-adapter"));
          if (constructsInfrastructure && !["cli-composition", "composition", "infrastructure", "core-entry-node", "module-adapter"].includes(info.kind)) {
            violations.push(`${path}: unauthorized infrastructure construction of ${name}`);
          }
          if (targetInfo.kind === "infrastructure" && info.kind === "module-logic") {
            violations.push(`${path}: module logic constructs infrastructure ${name}`);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    graph.set(path, deps);
    importsByFile.set(path, importedBindings);
  }

  // No cycles in the complete static import/re-export/dynamic graph.
  const ids = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  let nextId = 0;
  const cycles = [];
  const strong = (node) => {
    ids.set(node, nextId); low.set(node, nextId); nextId += 1;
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
      if (component.length > 1) cycles.push(component);
    }
  };
  for (const node of graph.keys()) if (!ids.has(node)) strong(node);
  for (const component of cycles) violations.push(`circular dependency: ${component.sort().join(" -> ")}`);
  return violations;
}

function layeredEdge(from, to, fromPath, targetPath) {
  const k = from.kind;
  const t = to.kind;
  if (k === "kernel") return t === "kernel" ? true : "kernel may depend only on kernel";
  if (k === "platform") return t === "kernel" || t === "platform" ? true : "platform may depend only on kernel/platform";
  if (k === "infrastructure") {
    return ["kernel", "platform", "infrastructure"].includes(t)
      ? true : "shared infrastructure may depend only on kernel/platform/infrastructure";
  }
  if (k === "module-api") {
    if (t === "kernel" || t === "platform" || t === "module-api") return true;
    if (t === "module-domain" || t === "module-application") {
      return to.module === from.module
        ? true : "module api may re-export only its own module implementation";
    }
    return "module api must not depend on infrastructure or composition";
  }
  if (k === "module-domain") {
    if (t === "kernel" || t === "platform") return true;
    if (t === "module-domain") {
      return to.module === from.module
        ? true : "module domain may not import another module's internals";
    }
    if (t === "module-api") {
      return to.module === from.module
        ? "module domain must not depend on its own api"
        : true;
    }
    return "module domain may depend only on kernel/platform, its domain, and other module APIs";
  }
  if (k === "module-application") {
    if (t === "kernel" || t === "platform") return true;
    if (t === "module-domain" || t === "module-application") {
      return to.module === from.module
        ? true : "module application may not import another module's internals";
    }
    if (t === "module-api") {
      return to.module === from.module
        ? "module application must not depend on its own api"
        : true;
    }
    return "module application may depend only on kernel/platform, its module layers, and other module APIs";
  }
  if (k === "module-adapter") {
    if (t === "kernel" || t === "platform" || t === "infrastructure" || t === "module-api") return true;
    if (t === "module-domain" || t === "module-application" || t === "module-adapter") {
      return to.module === from.module
        ? true : "module adapter may not import another module's internals";
    }
    return "module adapter may not depend on composition";
  }
  if (k === "composition") {
    return to.package === "core" && !t.startsWith("core-entry") ? true : "core composition may depend only on core modules/infrastructure";
  }
  if (k === "core-entry-index") {
    return ["kernel", "platform", "module-api"].includes(t)
      ? true : "core index must expose only kernel/platform/module API contracts";
  }
  if (k === "core-entry-node") {
    return to.package === "core" ? true : "core node entry must not depend on CLI";
  }
  if (k === "cli-commands") {
    if (t === "cli-commands") return true;
    return "commands may depend only on CLI commands and @well-architected/core contracts";
  }
  if (k === "cli-terminal") {
    if (t === "cli-terminal" || t === "cli-commands") return true;
    return "terminal may depend only on CLI terminal/commands and @well-architected/core contracts";
  }
  if (k === "cli-composition") {
    return ["cli-composition", "cli-commands", "cli-terminal"].includes(t)
      ? true : "CLI composition may depend only on CLI host layers and published Core exports";
  }
  if (k === "cli-entry") {
    return ["cli-entry", "cli-composition", "cli-commands"].includes(t)
      ? true : "CLI entry may depend only on CLI composition/commands and Core contracts";
  }
  if (to.package === "cli" && from.package === "core") return "Core must never depend on CLI";
  return true;
}

async function readSourceTree(root) {
  const files = new Map();
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && entry.name.endsWith(".ts")) {
        const rel = relative(ROOT, full).replaceAll("\\", "/");
        files.set(rel, await readFile(full, "utf8"));
      }
    }
  };
  await walk(root);
  return files;
}

async function sourceFiles() {
  const files = new Map();
  for (const [path, text] of await readSourceTree(CORE_SRC)) files.set(path, text);
  for (const [path, text] of await readSourceTree(CLI_SRC)) files.set(path, text);
  return files;
}

function forbiddenRootSymbols(files) {
  const found = [];
  const stack = ["packages/core/src/index.ts"];
  const seen = new Set();
  const forbiddenGlobals = new Set([
    "process", "Buffer", "setTimeout", "setInterval", "clearTimeout", "clearInterval", "fetch",
  ]);
  while (stack.length > 0) {
    const path = stack.pop();
    if (seen.has(path)) continue;
    seen.add(path);
    const text = files.get(path);
    if (text === undefined) continue;
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const visit = (node) => {
      let specifier;
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) specifier = node.moduleSpecifier.text;
      } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) {
        specifier = node.arguments[0].text;
      } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require" && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) {
        specifier = node.arguments[0].text;
      }
      if (specifier !== undefined) {
        if (specifier.startsWith("node:")) found.push(`${path}: Node runtime module ${specifier}`);
        const target = normalizeTarget(path, specifier);
        if (target && files.has(target)) stack.push(target);
      }
      if (ts.isIdentifier(node)) {
        const isPropertyName = (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
          || (ts.isPropertyAssignment(node.parent) && node.parent.name === node);
        if (!isPropertyName && forbiddenGlobals.has(node.text)) {
          found.push(`${path}: host global ${node.text} in Core root graph`);
        }
      }
      if (ts.isTypeReferenceNode(node) || ts.isTypeQueryNode(node)) {
        const typeText = node.typeName?.getText(source) ?? "";
        if (typeText === "NodeJS" || typeText.startsWith("NodeJS.")) {
          found.push(`${path}: NodeJS type ${typeText} in Core root graph`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

test("architecture boundaries pass across Core and CLI source trees", async () => {
  const files = await sourceFiles();
  const manifests = {
    core: JSON.parse(await readFile(CORE_PACKAGE, "utf8")),
    cli: JSON.parse(await readFile(CLI_PACKAGE, "utf8")),
  };
  assert.deepEqual(analyzeArchitecture(files, manifests), []);
  assert.deepEqual(forbiddenRootSymbols(files), []);
});

test("Core package exports reject deep imports", async () => {
  await assert.rejects(
    () => import("@well-architected/core/dist/kernel/errors.js"),
    (error) => error?.code === "ERR_PACKAGE_PATH_NOT_EXPORTED",
  );
  const core = await import("@well-architected/core");
  assert.equal(core.NodeFileStore, undefined);
  assert.equal(core.ProcessEnvironment, undefined);
  assert.equal(core.YamlConfigRepository, undefined);
});

test("architecture analyzer rejects controlled violations at every boundary", () => {
  const manifests = {
    core: { exports: { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" }, "./node": { types: "./dist/node.d.ts", import: "./dist/node.js" } } },
    cli: { dependencies: { "@well-architected/core": "1.0.2" } },
  };
  const base = new Map([
    ["packages/core/src/kernel/errors.ts", "export class ErrorX extends Error {}"],
    ["packages/core/src/platform/model.ts", "export interface ModelX { id: string }"],
    ["packages/core/src/infrastructure/files/NodeFileStore.ts", "export class NodeFileStore {}"],
    ["packages/core/src/modules/gate/domain/index.ts", "export function gateRule() { return true; }"],
    ["packages/core/src/modules/gate/api/index.ts", "export * from '../domain/index.js';"],
    ["packages/core/src/modules/plan/domain/index.ts", "import { gateRule } from '../../gate/api/index.js'; export function planRule() { return gateRule(); }"],
    ["packages/core/src/modules/plan/application/files.ts", "export function changedPlanFiles() { return []; }"],
    ["packages/core/src/modules/plan/api/index.ts", "export * from '../domain/index.js';"],
    ["packages/core/src/index.ts", "export * from './modules/plan/api/index.js';"],
    ["packages/core/src/node.ts", "export * from './infrastructure/files/NodeFileStore.js';"],
    ["packages/cli/src/commands/run.ts", "import type { ModelX } from '@well-architected/core'; export const run = (_x: ModelX) => 1;"],
    ["packages/cli/src/composition/CompositionRoot.ts", "import { NodeFileStore } from '@well-architected/core/node'; export class Root { files = new NodeFileStore(); }"],
  ]);
  const clean = analyzeArchitecture(base, manifests);
  assert.deepEqual(clean, []);
  const rootNodeImport = new Map([
    ...base,
    ["packages/core/src/platform/env.ts", "import { join } from 'node:path'; export const p = join('a', 'b');"],
    ["packages/core/src/index.ts", "export * from './modules/plan/api/index.js';\nexport * from './platform/env.js';"],
  ]);
  assert.ok(forbiddenRootSymbols(rootNodeImport).some((message) => /Node runtime module/.test(message)));
  const rootNodeType = new Map([
    ...base,
    ["packages/core/src/platform/env.ts", "export interface Env { env: NodeJS.ProcessEnv }"],
    ["packages/core/src/index.ts", "export * from './modules/plan/api/index.js';\nexport * from './platform/env.js';"],
  ]);
  assert.ok(forbiddenRootSymbols(rootNodeType).some((message) => /NodeJS type/.test(message)));
  const rootHostGlobal = new Map([
    ...base,
    ["packages/core/src/platform/env.ts", "export const p = process.env.HOME ?? setInterval(() => {}, 1);"],
    ["packages/core/src/index.ts", "export * from './modules/plan/api/index.js';\nexport * from './platform/env.js';"],
  ]);
  const rootViolations = forbiddenRootSymbols(rootHostGlobal);
  assert.ok(rootViolations.some((message) => /host global process/.test(message)));
  assert.ok(rootViolations.some((message) => /host global setInterval/.test(message)));

  const add = (path, text) => new Map([...base, [path, text]]);
  const expectMatch = (files, pattern) => {
    const violations = analyzeArchitecture(files, manifests);
    assert.ok(violations.some((v) => pattern.test(v)), `expected ${pattern}, got ${JSON.stringify(violations)}`);
  };

  expectMatch(add("packages/core/src/platform/bad.ts", "import '@well-architected/cli';"), /Core must never depend|outside/);
  expectMatch(add("packages/core/src/platform/bad.ts", "import 'well-architected-cli';"), /Core must never depend|outside/);
  expectMatch(add("packages/core/src/platform/bad.ts", "import { Foo } from '../../../cli/src/commands/run.js';"), /outside|must never depend/);
  expectMatch(add("packages/cli/src/commands/bad.ts", "import { x } from '@well-architected/core/dist/kernel/errors.js';"), /deep package import/);
  expectMatch(add("packages/cli/src/commands/bad.ts", "import { NodeFileStore } from '@well-architected/core/node';"), /only the host composition root/);
  expectMatch(add("packages/cli/src/commands/bad.ts", "import { x } from '../../../core/src/index.js';"), /must import Core through/);
  expectMatch(add("packages/core/src/kernel/bad.ts", "import { ModelX } from '../platform/model.js';"), /kernel may depend only/);
  expectMatch(add("packages/core/src/platform/bad.ts", "import { gateRule } from '../modules/gate/domain/index.js';"), /platform may depend only/);
  expectMatch(add("packages/core/src/modules/plan/domain/bad.ts", "import { gateRule } from '../../gate/domain/index.js';"), /cross-module import/);
  expectMatch(add("packages/core/src/modules/plan/domain/bad.ts", "import { NodeFileStore } from '../../../infrastructure/files/NodeFileStore.js';"), /must not depend on infrastructure|module domain may/);
  expectMatch(add("packages/core/src/modules/plan/domain/bad.ts", "import { readFile } from 'node:fs/promises'; void readFile;"), /must not depend on Node runtime module/);
  expectMatch(add("packages/core/src/modules/plan/domain/bad.ts", "import { join } from 'node:path'; void join;"), /must not depend on Node runtime module/);
  expectMatch(add("packages/core/src/modules/plan/domain/bad.ts", "import { changedPlanFiles } from '../application/files.js'; void changedPlanFiles;"), /module domain may depend only/);
  expectMatch(add("packages/core/src/modules/plan/domain/bad.ts", "export const x = setTimeout(() => {}, 1);"), /host global setTimeout/);
  expectMatch(add("packages/core/src/modules/plan/domain/bad.ts", "export const x = Buffer.from('a');"), /Node Buffer/);
  expectMatch(add("packages/core/src/modules/plan/domain/bad.ts", "export const x = process.cwd();"), /direct process access/);
  expectMatch(add("packages/core/src/modules/plan/domain/bad.ts", "export interface X { env: NodeJS.ProcessEnv }"), /NodeJS type/);
  expectMatch(add("packages/core/src/platform/bad.ts", "import { randomUUID } from 'node:crypto'; void randomUUID;"), /must not depend on Node runtime module/);
  expectMatch(add("packages/core/src/kernel/bad.ts", "import { format } from 'node:util'; void format;"), /must not depend on Node runtime module/);
  expectMatch(add("packages/core/src/modules/gate/api/bad.ts", "import { join } from 'node:path'; void join;"), /must not depend on Node runtime module/);
  expectMatch(add("packages/core/src/modules/plan/domain/bad.ts", "export const x = process.env.HOME;"), /direct process access/);
  expectMatch(add("packages/core/src/modules/plan/domain/bad.ts", "import { NodeFileStore } from '../../../infrastructure/files/NodeFileStore.js'; export const x = new NodeFileStore();"), /unauthorized infrastructure construction|must not depend/);
  expectMatch(add("packages/core/src/modules/plan/domain/bad.ts", "export const x = import('../../../infrastructure/files/NodeFileStore.js');"), /must not depend on infrastructure|module domain may/);
  expectMatch(add("packages/core/src/modules/plan/domain/bad.ts", "export type { NodeFileStore } from '../../../infrastructure/files/NodeFileStore.js';"), /must not depend on infrastructure|module domain may/);
  expectMatch(add("packages/core/src/modules/plan/domain/bad.ts", "export { NodeFileStore } from '../../../infrastructure/files/NodeFileStore.js';"), /must not depend on infrastructure|module domain may/);
  expectMatch(new Map([...base, ["packages/core/src/kernel/a.ts", "import './b.js';"], ["packages/core/src/kernel/b.ts", "import './a.js';"]]), /circular dependency/);
  expectMatch(add("packages/core/src/modules/plan/domain/bad.ts", "import '../../gate/domain/index.js';"), /cross-module import/);
  expectMatch(add("packages/core/src/platform/bad.ts", "import { parse } from 'yaml'; void parse;"), /configuration parsing must stay/);
  expectMatch(add("packages/cli/src/commands/bad.ts", "import { parse } from 'yaml'; void parse;"), /CLI must not import external package yaml/);
  expectMatch(new Map([...base, ["packages/core/src/index.ts", "export * from './infrastructure/files/NodeFileStore.js';"]]), /core index must expose only/);
  expectMatch(add("packages/cli/src/commands/bad.ts", "export const x = process.env.HOME;"), /direct process access/);
  const badManifest = { ...manifests, core: { ...manifests.core, exports: { ...manifests.core.exports, "./internal": { import: "./dist/internal.js", types: "./dist/internal.d.ts" } } } };
  assert.ok(analyzeArchitecture(base, badManifest).some((v) => /exports must expose exactly/.test(v)));
  const missingDependency = { ...manifests, cli: { dependencies: {} } };
  assert.ok(analyzeArchitecture(base, missingDependency).some((v) => /CLI must depend on @well-architected\/core/.test(v)));
  const extraCliDependency = { ...manifests, cli: { dependencies: { "@well-architected/core": "1.0.2", yaml: "2.9.1" } } };
  assert.ok(analyzeArchitecture(base, extraCliDependency).some((v) => /runtime dependencies must be exactly/.test(v)));
});
