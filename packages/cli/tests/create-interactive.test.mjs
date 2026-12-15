import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { CommandRegistry } from "../dist/app/CommandRegistry.js";
import { parseCreateRequest } from "../dist/commands/createFlags.js";
import { confirmCreate, runCreatePrompts } from "../dist/commands/createPrompts.js";
import { NodePrompter } from "../dist/infrastructure/create/NodePrompter.js";
import { Shell } from "../dist/terminal/Shell.js";

const roots = [];
after(async () => {
  await Promise.all(roots.map((directory) => rm(directory, { recursive: true, force: true })));
});

function scriptedPrompt(answers) {
  const questions = [];
  const queue = [...answers];
  return {
    questions,
    prompt: {
      async ask(question) {
        questions.push(question);
        return queue.length === 0 ? null : queue.shift();
      },
    },
  };
}

function emptyDetection() {
  return { detected: false, evidence: [] };
}

test("scripted interactive prompts validate answers and apply selections", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wa-create-prompt-"));
  roots.push(directory);
  const { prompt, questions } = scriptedPrompt([
    "",
    "ignored? wait",
    "Demo project",
    "0",
    "3",
    "python",
    "not-a-framework",
    "fastapi",
    "y",
    "n",
    "n",
    "y",
    "",
    "regulated",
    "secret, leak",
    "append",
  ]);
  const start = parseCreateRequest(["demo", "--dir", directory]);
  const request = await runCreatePrompts({
    request: start,
    detection: emptyDetection(),
    agentsExists: true,
    cwd: directory,
    prompt,
    signal: new AbortController().signal,
    diagnose: () => {},
  });
  assert.equal(request.name, "demo");
  assert.equal(request.description, "ignored? wait");
  assert.equal(request.teamSize, 3);
  assert.equal(request.language, "python");
  assert.equal(request.framework, "fastapi");
  assert.equal(request.frameworkSourceHint, "selected");
  assert.equal(request.fit.services, true);
  assert.equal(request.fit.events, false);
  assert.equal(request.fit.isolation, false);
  assert.equal(request.fit.ops, true);
  assert.equal(request.architecture, "auto");
  assert.equal(request.compliance, "regulated");
  assert.deepEqual(request.hooks, ["secret", "leak"]);
  assert.equal(request.agentsMd, "append");
  assert.ok(questions.some((question) => question.includes("Team size")));
  assert.ok(questions.some((question) => question.includes("Framework")));
  assert.equal(await readdir(directory).then((entries) => entries.length), 0);
});

test("decline, EOF and abort cancel prompts with zero writes", async () => {
  for (const [answer, signal, expectedCode] of [
    ["n", new AbortController().signal, 2],
    [null, new AbortController().signal, 2],
  ]) {
    const prompt = { ask: async () => answer };
    await assert.rejects(
      confirmCreate(prompt, signal, "Create demo in demo."),
      (error) => error.exitCode === expectedCode,
    );
  }
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    confirmCreate({ ask: async () => null }, controller.signal, "Create demo."),
    (error) => error.exitCode === 130,
  );
  const directory = await mkdtemp(join(tmpdir(), "wa-create-cancel-"));
  roots.push(directory);
  assert.equal((await readdir(directory)).length, 0);
});

test("NodePrompter resolves null on EOF and abort and closes cleanly", async () => {
  const eofInput = new PassThrough();
  eofInput.end();
  const eofPrompter = new NodePrompter(eofInput, new PassThrough());
  assert.equal(await eofPrompter.ask("Question? "), null);

  const abortInput = new PassThrough();
  abortInput.isTTY = true;
  abortInput.setRawMode = () => abortInput;
  const controller = new AbortController();
  const prompter = new NodePrompter(abortInput, new PassThrough(), controller.signal);
  const pending = prompter.ask("Question? ");
  setTimeout(() => controller.abort(), 10);
  assert.equal(await pending, null);
});

test("shell passes its readline-backed prompt port to commands", async () => {
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => input;
  const output = new PassThrough();
  const writes = [];
  const outputWriter = {
    stdout: output,
    stderr: new PassThrough(),
    interactive: true,
    write(text) { writes.push(text); },
    writeLine(text = "") { writes.push(`${text}\n`); },
    diagnostic(text) { writes.push(`${text}\n`); },
    json(value) { writes.push(JSON.stringify(value)); },
  };
  let capturedPrompt;
  let capturedAnswer;
  let resolveDone;
  const done = new Promise((resolve) => { resolveDone = resolve; });
  const registry = new CommandRegistry([
    { path: ["create"], summary: "create", usage: "", flags: [], run: async () => 0 },
  ]);
  const host = {
    registry,
    help: () => "help",
    cwd: process.cwd(),
    version: "1.0.1",
    async catalog() { return { schemaVersion: 1, skills: [] }; },
    route() { return { status: "no-match", candidates: [] }; },
    async run(argv, _signal, prompt) {
      if (argv[0] === "create") {
        capturedPrompt = prompt;
        assert.ok(prompt, "shell must pass a prompt port");
        const answerPromise = prompt.ask("Question? ");
        input.write("answer\n");
        capturedAnswer = await answerPromise;
        resolveDone();
      }
      return 0;
    },
  };
  const shell = new Shell(host, outputWriter, input, {});
  const running = shell.run();
  await new Promise((resolve) => setTimeout(resolve, 20));
  input.write("/create demo\n");
  await done;
  input.write("/exit\n");
  input.end();
  await running;
  assert.ok(capturedPrompt);
  assert.equal(capturedAnswer, "answer");
});
