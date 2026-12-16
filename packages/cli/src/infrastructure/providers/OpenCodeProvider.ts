import { existsSync } from "node:fs";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CheckFailure, InputError, InterruptedError } from "../../core/errors.js";
import { redactText, truncateBytes } from "../../core/text.js";
import type {
  DelegatedAgentModel,
  DelegatedAgentRequest,
  DelegatedAgentResult,
  ModelProvider,
  ModelRequest,
  ModelResponse,
  ModelUsage,
} from "../../domain/model.js";
import type { ProcessLauncher, ProcessRunner, RunningProcess } from "../../domain/process.js";
import { TOOL_HOST_READY_FILE_ENV } from "../mcp/contracts.js";

export interface OpenCodePermissionRule {
  action: string;
  resource: string;
  effect: "allow" | "deny";
}

export interface OpenCodeConfig {
  mcp: {
    servers: Record<string, {
      type: "local";
      command: string[];
      environment?: Record<string, string>;
      codemode: false;
      protocol: "legacy";
    }>;
  };
  permissions: OpenCodePermissionRule[];
}

function normalizedToolAction(server: string, tool: string): string {
  return `${server}_${tool}`.replace(/[^A-Za-z0-9_-]/g, "_");
}

export function buildOpenCodeConfig(
  host: DelegatedAgentRequest["toolHost"],
  options: { readinessFile?: string } = {},
): OpenCodeConfig {
  const environment: Record<string, string> = { ...(host.command.env ?? {}) };
  if (options.readinessFile !== undefined) {
    environment[TOOL_HOST_READY_FILE_ENV] = options.readinessFile;
  }
  return {
    mcp: {
      servers: {
        [host.name]: {
          type: "local",
          command: [host.command.command, ...host.command.args],
          ...(Object.keys(environment).length === 0 ? {} : { environment }),
          codemode: false,
          protocol: "legacy",
        },
      },
    },
    permissions: [
      { action: "*", resource: "*", effect: "deny" },
      ...host.tools.map((tool) => ({
        action: normalizedToolAction(host.name, tool.name),
        resource: "*",
        effect: "allow" as const,
      })),
    ],
  };
}

export function buildOpenCodeIsolatedEnv(
  isolationRoot: string,
  workingDirectory: string,
  config: OpenCodeConfig | { permissions: OpenCodePermissionRule[] },
): Record<string, string> {
  return {
    PWD: workingDirectory,
    OPENCODE_TEST_HOME: join(isolationRoot, "home"),
    // OpenCode keeps its provider authentication in the user's shared data
    // store, so XDG data/state are intentionally not redirected here. Created
    // sessions are deleted in runOpenCodePrompt's finally block instead.
    OPENCODE_CONFIG_DIR: join(isolationRoot, "config"),
    OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
    OPENCODE_CONFIG_PROJECT_DISABLE: "1",
    OPENCODE_DISABLE_PROJECT_CONFIG: "1",
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_FILEWATCHER_DISABLE: "1",
    OPENCODE_DISABLE_FILEWATCHER: "1",
    OPENCODE_CLIENT: "cli",
    OPENCODE_SESSION_ID: "",
  };
}

interface OpenCodeModelRef {
  providerID: string;
  id: string;
  variant?: string;
}

export function parseOpenCodeModelRef(model: string): OpenCodeModelRef | undefined {
  if (model === "opencode-default") return undefined;
  const hash = model.lastIndexOf("#");
  const base = hash >= 0 ? model.slice(0, hash) : model;
  const variant = hash >= 0 ? model.slice(hash + 1) : undefined;
  const slash = base.indexOf("/");
  if (slash <= 0 || slash === base.length - 1) {
    throw new InputError("model", `OpenCode model must use provider/model format: "${model}"`);
  }
  return {
    providerID: base.slice(0, slash),
    id: base.slice(slash + 1),
    ...(variant === undefined || variant === "" ? {} : { variant }),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAborted(signal?: AbortSignal): boolean {
  return signal?.aborted === true;
}

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (isAborted(signal)) return Promise.reject(new InterruptedError());
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new InterruptedError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function waitForExit(proc: RunningProcess, timeoutMs: number): Promise<boolean> {
  if (proc.exited) return true;
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      off();
      resolve(proc.exited);
    }, timeoutMs);
    const off = proc.onExit(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

async function stopProcess(proc: RunningProcess): Promise<void> {
  if (proc.exited) return;
  proc.terminate("SIGTERM");
  const exited = await waitForExit(proc, 800);
  if (!exited && !proc.exited) {
    proc.terminate("SIGKILL");
    await waitForExit(proc, 500);
  }
}

interface OpenCodeServer {
  url: string;
  password: string;
  stderr(): string;
  stop(): Promise<void>;
}

async function startOpenCodeServer(
  launcher: ProcessLauncher,
  options: { cwd: string; envOverrides: Record<string, string>; signal?: AbortSignal },
): Promise<OpenCodeServer> {
  if (isAborted(options.signal)) throw new InterruptedError();
  const proc = launcher.start({
    command: "opencode",
    args: ["serve", "--hostname", "127.0.0.1", "--port", "0"],
    cwd: options.cwd,
    envOverrides: options.envOverrides,
    isolateProcessGroup: true,
  });
  let stopPromise: Promise<void> | undefined;
  const stop = (): Promise<void> => {
    stopPromise ??= stopProcess(proc);
    return stopPromise;
  };
  let stdout = "";
  let stderr = "";
  let settled = false;
  let readyResolve: ((value: { url: string; password: string }) => void) | undefined;
  let readyReject: ((error: Error) => void) | undefined;
  const ready = new Promise<{ url: string; password: string }>((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  const cleanup: (() => void)[] = [];
  const finish = (error?: Error): void => {
    if (settled) return;
    settled = true;
    if (error === undefined) readyResolve?.({ url, password });
    else readyReject?.(error);
  };
  let url = "";
  let password = "";
  const inspect = (): void => {
    if (settled) return;
    if (url === "") {
      const match = /server listening on (http:\/\/[^\s]+)/.exec(stdout);
      if (match?.[1] !== undefined) url = match[1];
    }
    if (password === "") {
      const match = /server password (\S+)/.exec(stdout);
      if (match?.[1] !== undefined) password = match[1];
    }
    if (url !== "" && password !== "") finish();
  };
  cleanup.push(proc.onStdout((chunk) => {
    stdout += chunk;
    inspect();
  }));
  cleanup.push(proc.onStderr((chunk) => {
    stderr += chunk;
  }));
  cleanup.push(proc.onError((error) => {
    finish(new CheckFailure("agent-startup", `Could not start OpenCode server: ${error.message}`));
  }));
  cleanup.push(proc.onExit((exit) => {
    if (!settled) {
      finish(new CheckFailure(
        "agent-startup",
        `OpenCode server exited before startup completed (${exit.exitCode ?? exit.signal ?? "unknown"}): ${truncateBytes(redactText(stderr.trim()), 500).text}`,
      ));
    }
  }));
  const timeout = setTimeout(() => {
    finish(new CheckFailure("agent-startup", "OpenCode server did not start within the timeout"));
  }, 15_000);
  const onAbort = (): void => {
    finish(new InterruptedError());
    void stop();
  };
  options.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const info = await ready;
    return {
      url: info.url,
      password: info.password,
      stderr: () => stderr,
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", onAbort);
    for (const off of cleanup) off();
  }
}

interface OpenCodeApi {
  server: OpenCodeServer;
  signal?: AbortSignal;
  errorCode: string;
}

async function apiRequest<T>(
  api: OpenCodeApi,
  path: string,
  options: { method?: string; body?: string; timeoutMs?: number } = {},
): Promise<T | undefined> {
  if (isAborted(api.signal)) throw new InterruptedError();
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? 30_000);
  const onAbort = (): void => controller.abort();
  api.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const headers: Record<string, string> = {
      Authorization: `Basic ${Buffer.from(`opencode:${api.server.password}`).toString("base64")}`,
    };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(`${api.server.url}${path}`, {
      method: options.method ?? "GET",
      headers,
      ...(options.body === undefined ? {} : { body: options.body }),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      const detail = truncateBytes(redactText(text), 500).text;
      throw new CheckFailure(api.errorCode, `OpenCode API ${response.status}: ${detail}`);
    }
    if (text.trim() === "") return undefined;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new CheckFailure(api.errorCode, "OpenCode API returned invalid JSON");
    }
  } catch (error) {
    if (isAborted(api.signal) || error instanceof InterruptedError) throw new InterruptedError();
    if (error instanceof CheckFailure) throw error;
    if (timedOut) throw new CheckFailure(api.errorCode, `OpenCode API request timed out: ${path}`);
    const stderr = truncateBytes(redactText(api.server.stderr().trim()), 500).text;
    throw new CheckFailure(
      api.errorCode,
      `OpenCode API request failed: ${error instanceof Error ? error.message : String(error)}${stderr === "" ? "" : `: ${stderr}`}`,
    );
  } finally {
    clearTimeout(timer);
    api.signal?.removeEventListener("abort", onAbort);
  }
}

function permissionsApplied(actual: unknown, expected: readonly OpenCodePermissionRule[]): boolean {
  if (!Array.isArray(actual) || actual.length < expected.length) return false;
  const tail = actual.slice(actual.length - expected.length);
  return JSON.stringify(tail) === JSON.stringify(expected);
}

async function waitForServerReady(
  api: OpenCodeApi,
  expectedPermissions: readonly OpenCodePermissionRule[],
  readinessFile: string | undefined,
): Promise<void> {
  const deadline = Date.now() + 20_000;
  let permissionsReady = false;
  let toolsReady = readinessFile === undefined;
  let lastError: unknown;
  while (Date.now() < deadline) {
    if (isAborted(api.signal)) throw new InterruptedError();
    if (!permissionsReady) {
      try {
        const response = await apiRequest<{ data?: unknown }>(api, "/api/agent", { timeoutMs: 5_000 });
        const agents = isRecord(response) && Array.isArray(response.data) ? response.data : [];
        const build = agents.find((agent): agent is Record<string, unknown> => isRecord(agent) && agent.id === "build");
        if (build !== undefined && permissionsApplied(build.permissions, expectedPermissions)) {
          permissionsReady = true;
        }
      } catch (error) {
        if (isAborted(api.signal) || error instanceof InterruptedError) throw error;
        lastError = error;
      }
    }
    if (!toolsReady && readinessFile !== undefined && existsSync(readinessFile)) toolsReady = true;
    if (permissionsReady && toolsReady) {
      await abortableDelay(200, api.signal);
      return;
    }
    await abortableDelay(100, api.signal);
  }
  const detail = lastError instanceof Error ? `: ${lastError.message}` : "";
  throw new CheckFailure(
    "agent-startup",
    `OpenCode server did not apply isolated configuration and tools within the timeout${detail}`,
  );
}

function extractError(value: Record<string, unknown>): string | undefined {
  const error = value.error;
  if (typeof error === "string" && error.trim() !== "") return error;
  if (isRecord(error)) {
    if (typeof error.message === "string" && error.message.trim() !== "") return error.message;
    if (typeof error.name === "string" && error.name.trim() !== "") return error.name;
  }
  if (value.finish === "error") return "OpenCode assistant turn failed";
  return undefined;
}

function parseAssistantMessages(raw: unknown): { text: string; usage: ModelUsage } {
  if (!Array.isArray(raw)) throw new CheckFailure("agent-response", "OpenCode returned an invalid message list");
  let text = "";
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let hasCache = false;
  let providerCostUsd = 0;
  let hasCost = false;
  let requests = 0;
  let actualModel: string | undefined;
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const error = extractError(item);
    if (error !== undefined) {
      throw new CheckFailure("agent-request", `OpenCode agent failed: ${truncateBytes(redactText(error), 500).text}`);
    }
    if (Array.isArray(item.content)) {
      for (const part of item.content) {
        if (isRecord(part) && part.type === "text" && typeof part.text === "string") text += part.text;
      }
    }
    if (isRecord(item.tokens)) {
      if (typeof item.tokens.input === "number") inputTokens += item.tokens.input;
      if (typeof item.tokens.output === "number") outputTokens += item.tokens.output;
      if (isRecord(item.tokens.cache)) {
        hasCache = true;
        if (typeof item.tokens.cache.read === "number") cacheReadTokens += item.tokens.cache.read;
        if (typeof item.tokens.cache.write === "number") cacheWriteTokens += item.tokens.cache.write;
      }
    }
    if (typeof item.cost === "number") {
      providerCostUsd += item.cost;
      hasCost = true;
    }
    if (isRecord(item.model) && typeof item.model.id === "string") actualModel = item.model.id;
    requests += 1;
  }
  if (requests === 0) throw new CheckFailure("agent-response", "OpenCode returned no assistant message");
  return {
    text,
    usage: {
      inputTokens,
      outputTokens,
      ...(hasCache ? { cacheReadTokens, cacheWriteTokens } : {}),
      requests,
      ...(hasCost ? { providerCostUsd } : {}),
      ...(actualModel === undefined ? {} : { actualModel }),
    },
  };
}

async function runOpenCodePrompt(options: {
  launcher: ProcessLauncher;
  isolationRoot: string;
  workspace: string;
  config: OpenCodeConfig | { permissions: OpenCodePermissionRule[] };
  expectedPermissions: readonly OpenCodePermissionRule[];
  readinessFile?: string;
  model: string;
  prompt: string;
  errorCode: string;
  signal?: AbortSignal;
}): Promise<{ text: string; usage: ModelUsage }> {
  if (isAborted(options.signal)) throw new InterruptedError();
  const server = await startOpenCodeServer(options.launcher, {
    cwd: options.workspace,
    envOverrides: buildOpenCodeIsolatedEnv(options.isolationRoot, options.workspace, options.config),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const onAbort = (): void => { void server.stop(); };
  options.signal?.addEventListener("abort", onAbort, { once: true });
  let sessionID: string | undefined;
  try {
    const api: OpenCodeApi = {
      server,
      errorCode: options.errorCode,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    };
    await waitForServerReady(api, options.expectedPermissions, options.readinessFile);
    const modelRef = parseOpenCodeModelRef(options.model);
    const created = await apiRequest<{ data?: { id?: unknown } }>(api, "/api/session", {
      method: "POST",
      body: JSON.stringify({
        title: "Well Architected delegated run",
        agent: "build",
        ...(modelRef === undefined ? {} : { model: modelRef }),
      }),
    });
    sessionID = isRecord(created) && isRecord(created.data) && typeof created.data.id === "string"
      ? created.data.id
      : undefined;
    if (sessionID === undefined) throw new CheckFailure(options.errorCode, "OpenCode did not return a session id");
    await apiRequest(api, `/api/session/${encodeURIComponent(sessionID)}/prompt`, {
      method: "POST",
      body: JSON.stringify({ text: options.prompt }),
    });
    await apiRequest(api, `/api/experimental/session/${encodeURIComponent(sessionID)}/wait`, {
      method: "POST",
      timeoutMs: 600_000,
    });
    const messages = await apiRequest<{ data?: unknown }>(
      api,
      `/api/session/${encodeURIComponent(sessionID)}/message?type=assistant&order=asc&limit=200`,
      { timeoutMs: 30_000 },
    );
    return parseAssistantMessages(isRecord(messages) ? messages.data : undefined);
  } catch (error) {
    if (isAborted(options.signal) || error instanceof InterruptedError) throw new InterruptedError();
    if (error instanceof CheckFailure) throw error;
    throw new CheckFailure(options.errorCode, `OpenCode failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    if (sessionID !== undefined) {
      const cleanupApi: OpenCodeApi = { server, errorCode: options.errorCode };
      await apiRequest(cleanupApi, `/api/session/${encodeURIComponent(sessionID)}`, { method: "DELETE", timeoutMs: 5_000 }).catch(() => undefined);
    }
    options.signal?.removeEventListener("abort", onAbort);
    await server.stop();
  }
}

export class OpenCodeProvider implements ModelProvider, DelegatedAgentModel {
  readonly id = "opencode";

  constructor(
    private readonly runner: ProcessRunner & Partial<ProcessLauncher>,
    readonly model = "opencode-default",
  ) {}

  private launcherOrThrow(): ProcessLauncher {
    if (typeof this.runner.start === "function") return this.runner as ProcessLauncher;
    throw new InputError("process-launcher", "OpenCode provider requires a process launcher");
  }

  async complete(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse> {
    const prompt = request.system === undefined ? request.prompt : `${request.system}\n\n${request.prompt}`;
    const directory = await mkdtemp(join(tmpdir(), "wa-opencode-"));
    try {
      await mkdir(join(directory, "config", "opencode"), { recursive: true });
      await mkdir(join(directory, "home"), { recursive: true });
      const config = { permissions: [{ action: "*", resource: "*", effect: "deny" as const }] };
      const parsed = await runOpenCodePrompt({
        launcher: this.launcherOrThrow(),
        isolationRoot: directory,
        workspace: directory,
        config,
        expectedPermissions: config.permissions,
        model: this.model,
        prompt,
        errorCode: "model-request",
        ...(signal === undefined ? {} : { signal }),
      });
      if (parsed.text.trim() === "") throw new CheckFailure("model-empty", "opencode returned an empty completion");
      return { text: parsed.text, model: this.model, provider: this.id, usage: parsed.usage };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  async runAgent(request: DelegatedAgentRequest, signal?: AbortSignal): Promise<DelegatedAgentResult> {
    if (request.toolHost === undefined) {
      throw new CheckFailure("capability-unsupported", "OpenCode delegated execution needs a bound tool host");
    }
    const directory = await mkdtemp(join(tmpdir(), "wa-opencode-"));
    try {
      await mkdir(join(directory, "config", "opencode"), { recursive: true });
      await mkdir(join(directory, "home"), { recursive: true });
      const workspace = request.cwd ?? directory;
      const readinessFile = join(directory, "tool-host.ready");
      const config = buildOpenCodeConfig(request.toolHost, { readinessFile });
      const prompt = request.systemPrompt === undefined
        ? request.prompt
        : `${request.systemPrompt}\n\n${request.prompt}`;
      const parsed = await runOpenCodePrompt({
        launcher: this.launcherOrThrow(),
        isolationRoot: directory,
        workspace,
        config,
        expectedPermissions: config.permissions,
        readinessFile,
        model: this.model,
        prompt,
        errorCode: "agent-request",
        ...(signal === undefined ? {} : { signal }),
      });
      return { text: parsed.text, model: this.model, provider: this.id, usage: parsed.usage };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}
