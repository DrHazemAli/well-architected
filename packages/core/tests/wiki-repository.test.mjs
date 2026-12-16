import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { buildWikiGraph, collectRepository } from "@well-architected/core";
import { NodeFileStore } from "@well-architected/core/node";

const store = new NodeFileStore();
const hasGit = (() => {
  try { execFileSync("git", ["--version"], { stdio: "ignore" }); return true; } catch { return false; }
})();

function tempDir(prefix = "wiki-repo-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function write(root, rel, text) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
  return full;
}

function source(file) {
  write(path.dirname(file), path.basename(file), "def example():\n    return True\n");
}

function git(repo, ...args) {
  execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
}

function commit(repo, message = "fixture") {
  git(repo, "add", ".");
  git(repo, "-c", "user.name=Checkout Test", "-c", "user.email=checkout@example.invalid", "commit", "-qm", message);
}

async function collected(root, options = {}) {
  const result = await collectRepository(store, root, { include: ["*.py"], artifacts_enabled: false, ...options });
  return result.files.map((file) => file.relative_path).sort();
}

test("non-git directory fallback honors nested .gitignore rules and negation", async () => {
  const tmp = tempDir("wiki-fallback-");
  try {
    write(tmp, ".gitignore", "ignored.py\n*.generated.py\n!keep.generated.py\n");
    write(tmp, "nested/.gitignore", "secret.py\n!visible.py\n");
    for (const rel of ["ignored.py", "drop.generated.py", "keep.generated.py", "kept.py", "nested/secret.py", "nested/visible.py"]) {
      write(tmp, rel, "def example():\n    return True\n");
    }
    assert.deepEqual(await collected(tmp), ["keep.generated.py", "kept.py", "nested/visible.py"]);
    assert.ok((await collected(tmp, { use_gitignore: false })).includes("ignored.py"));
    assert.deepEqual(await collected(tmp, { use_gitignore: false, exclude: ["kept.py"] }), [
      "drop.generated.py",
      "ignored.py",
      "keep.generated.py",
      "nested/secret.py",
      "nested/visible.py",
    ]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("git repository default ignore keeps tracked matches, honors subdirectory rules and monorepo parents", { skip: !hasGit }, async () => {
  const tmp = tempDir("wiki-gitignore-");
  try {
    const repo = path.join(tmp, "repo");
    fs.mkdirSync(repo);
    git(repo, "init", "-q");
    write(repo, ".gitignore", "ignored.py\nignored_dir/\n*.generated.py\n!keep.generated.py\ntracked.py\n");
    write(repo, "nested/.gitignore", "secret.py\n!visible.py\n");
    for (const rel of ["ignored.py", "ignored_dir/child.py", "drop.generated.py", "keep.generated.py", "kept.py", "nested/secret.py", "nested/visible.py", "tracked.py"]) {
      write(repo, rel, "def example():\n    return True\n");
    }
    git(repo, "add", "-f", "tracked.py");
    assert.deepEqual(await collected(repo), ["keep.generated.py", "kept.py", "nested/visible.py", "tracked.py"]);
    assert.ok((await collected(repo, { use_gitignore: false })).includes("ignored.py"));

    // Monorepo subdirectory honors parent .gitignore, including whole-directory rules.
    const mono = path.join(tmp, "mono");
    fs.mkdirSync(mono);
    git(mono, "init", "-q");
    write(mono, "packages/app/ignored.py", "def example():\n    return True\n");
    write(mono, "packages/app/kept.py", "def example():\n    return True\n");
    write(mono, ".gitignore", "packages/app/ignored.py\n");
    assert.deepEqual(await collected(path.join(mono, "packages/app")), ["kept.py"]);

    write(mono, ".gitignore", "packages/app/\n");
    assert.deepEqual(await collected(path.join(mono, "packages/app")), []);
    write(mono, "packages/app/tracked.py", "def example():\n    return True\n");
    git(mono, "add", "-f", "packages/app/tracked.py");
    assert.deepEqual(await collected(path.join(mono, "packages/app")), ["tracked.py"]);

    // Ignored and nested checkout sources never reach the dependency graph.
    write(repo, "app.py", "from kept import helper\ndef run():\n    return helper()\n");
    write(repo, "kept.py", "def helper():\n    return 1\n");
    write(repo, "ignored.py", "def hidden():\n    return 1\n");
    const graph = await buildWikiGraph(store, repo, { use_gitignore: true, artifacts_enabled: false, artifact_token_budget: 200000, with_prose: false, artifact_exclude: [] });
    assert.equal(Object.values(graph.components).some((node) => node.relative_path === "ignored.py"), false);
    assert.ok(Object.hasOwn(graph.components, "app.py::run"));
    assert.ok(graph.components["app.py::run"].depends_on.includes("kept.py::helper"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("nested worktree and clone checkouts are pruned, selected roots are analyzable", { skip: !hasGit }, async () => {
  const tmp = tempDir("wiki-nested-");
  try {
    const repo = path.join(tmp, "repo");
    fs.mkdirSync(repo);
    git(repo, "init", "-q");
    write(repo, "helper.py", "def helper():\n    return 1\n");
    write(repo, "app.py", "from helper import helper\ndef run():\n    return helper()\n");
    commit(repo);
    git(repo, "worktree", "add", "-qb", "fixture-worktree", ".claude/worktrees/feature");
    git(repo, "clone", "-q", ".", "copies/other");
    source(path.join(repo, "untracked.py"));
    for (const rel of [".claude/worktrees/feature", "copies/other"]) {
      write(repo, `${rel}/.gitignore`, "secret.py\n");
      write(repo, `${rel}/secret.py`, "def example():\n    return True\n");
    }
    for (const useGitignore of [true, false]) {
      assert.deepEqual(await collected(repo, { use_gitignore: useGitignore }), ["app.py", "helper.py", "untracked.py"]);
    }
    for (const rel of [".claude/worktrees/feature", "copies/other"]) {
      assert.deepEqual(await collected(path.join(repo, rel)), ["app.py", "helper.py"]);
    }
    const plain = path.join(tmp, "plain");
    fs.mkdirSync(plain);
    write(plain, "main.py", "def main():\n    return 0\n");
    git(plain, "clone", "-q", repo, "nested");
    assert.deepEqual(await collected(plain), ["main.py"]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("declared submodules and nested submodules are preserved; malformed/escaping declarations exempt nothing", { skip: !hasGit }, async () => {
  const tmp = tempDir("wiki-submodules-");
  try {
    const repo = path.join(tmp, "repo");
    fs.mkdirSync(repo);
    git(repo, "init", "-q");
    write(repo, "helper.py", "def helper():\n    return 1\n");
    write(repo, "app.py", "from helper import helper\ndef run():\n    return helper()\n");
    commit(repo);
    git(repo, "worktree", "add", "-qb", "fixture-worktree", ".claude/worktrees/feature");
    git(repo, "clone", "-q", ".", "copies/other");
    source(path.join(repo, "untracked.py"));
    for (const rel of [".claude/worktrees/feature", "copies/other"]) {
      write(repo, `${rel}/.gitignore`, "secret.py\n");
      write(repo, `${rel}/secret.py`, "def example():\n    return True\n");
    }
    const leaf = path.join(tmp, "leaf");
    fs.mkdirSync(leaf);
    git(leaf, "init", "-q");
    source(path.join(leaf, "leaf.py"));
    commit(leaf);
    const dependency = path.join(tmp, "dependency");
    fs.mkdirSync(dependency);
    git(dependency, "init", "-q");
    source(path.join(dependency, "dep.py"));
    git(dependency, "-c", "protocol.file.allow=always", "submodule", "add", "-q", leaf, "child");
    commit(dependency);
    git(repo, "-c", "protocol.file.allow=always", "submodule", "add", "-q", dependency, "packages/registered dependency");
    git(repo, "-c", "protocol.file.allow=always", "submodule", "update", "--init", "--recursive");
    git(path.join(repo, "packages/registered dependency"), "clone", "-q", leaf, "accidental");
    write(repo, ".gitmodules", '[submodule "registered"]\n path = "packages/registered dependency" # keep\n');

    assert.deepEqual(await collected(repo), [
      "app.py",
      "helper.py",
      "packages/registered dependency/child/leaf.py",
      "packages/registered dependency/dep.py",
      "untracked.py",
    ]);
    assert.deepEqual(await collected(path.join(repo, "packages")), [
      "registered dependency/child/leaf.py",
      "registered dependency/dep.py",
    ]);
    assert.deepEqual(await collected(path.join(repo, "packages/registered dependency")), [
      "child/leaf.py",
      "dep.py",
    ]);
    assert.deepEqual(await collected(repo, { exclude: ["packages/registered dependency"] }), ["app.py", "helper.py", "untracked.py"]);

    for (const declarations of [
      '[submodule "copy"]\n path = copies/other\n[broken',
      '[submodule "copy"]\n path = "copies/other\n',
      '[submodule "copy"]\n path = "copies/other\\q"\n',
    ]) {
      write(repo, ".gitmodules", declarations);
      assert.deepEqual(await collected(repo), ["app.py", "helper.py", "untracked.py"]);
    }
    write(repo, ".gitmodules", `[submodule "outside"]\n path = ../outside\n[submodule "absolute"]\n path = "${path.join(repo, "copies/other")}"\n`);
    assert.deepEqual(await collected(repo), ["app.py", "helper.py", "untracked.py"]);

    fs.renameSync(path.join(repo, "copies/other"), path.join(repo, " dependency "));
    write(repo, ".gitmodules", '[submodule "copy"]\n path = " dependency " # keep\n');
    assert.deepEqual(await collected(repo), [
      " dependency /app.py",
      " dependency /helper.py",
      " dependency /secret.py",
      "app.py",
      "helper.py",
      "untracked.py",
    ]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
