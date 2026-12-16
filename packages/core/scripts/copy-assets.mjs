#!/usr/bin/env node
import { cp, mkdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(here, "..");
const repoRoot = resolve(packageRoot, "..", "..");
const dist = join(packageRoot, "dist");

function allow(path) {
  const parts = path.split(/[\\/]/);
  return !path.endsWith(".DS_Store")
    && !parts.includes("__pycache__")
    && !path.endsWith(".pyc");
}

async function copy(source, target) {
  if (!source.startsWith(repoRoot)) throw new Error("asset source escaped the repository");
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  await cp(source, target, { recursive: true, filter: allow });
}

const skillsSource = join(repoRoot, "skills");
const templatesSource = join(repoRoot, "templates", "project");
const hooksSource = join(repoRoot, "hooks");

await copy(skillsSource, join(dist, "skills"));
await copy(templatesSource, join(dist, "project"));
await rm(join(dist, "hooks"), { recursive: true, force: true });
await mkdir(join(dist, "hooks", "scripts"), { recursive: true });
for (const file of ["guardrails.json", "internal-leaks.json", "plan-guard.json"]) {
  await cp(join(hooksSource, file), join(dist, "hooks", file), { filter: allow });
}
await cp(join(hooksSource, "scripts"), join(dist, "hooks", "scripts"), { recursive: true, filter: allow });
