import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { TOOL_HOST_READY_FILE_ENV } from "../infrastructure/mcp/contracts.js";
import { StdioMcpServer } from "../infrastructure/mcp/StdioMcpServer.js";
import type { BoundedToolHost } from "../infrastructure/mcp/BoundedMcpToolset.js";
import { FoundationRoot } from "./FoundationRoot.js";

export async function runToolHost(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const [moduleSpec, exportName = "createToolHost", ...extraArgs] = argv;
  if (moduleSpec === undefined) {
    throw new Error("Tool host requires a module path or file URL");
  }
  const moduleUrl = moduleSpec.startsWith("file:")
    ? moduleSpec
    : pathToFileURL(moduleSpec).href;
  const module = await import(moduleUrl) as Record<string, unknown>;
  const factory = module[exportName];
  if (typeof factory !== "function") {
    throw new Error(`Tool host export "${exportName}" is missing`);
  }
  const host = await (factory as (args: string[]) => BoundedToolHost | Promise<BoundedToolHost>)(extraArgs);
  if (host === null || typeof host !== "object" || !("tools" in host) || !("authorizer" in host)) {
    throw new Error("Tool host factory must return a bounded tool host configuration");
  }
  const parentPid = process.ppid;
  const watchdog = setInterval(() => {
    let parentAlive = true;
    if (process.ppid !== parentPid) parentAlive = false;
    else {
      try { process.kill(parentPid, 0); } catch { parentAlive = false; }
    }
    if (!parentAlive) process.exit(1);
  }, 200);
  watchdog.unref();
  const readyFile = process.env[TOOL_HOST_READY_FILE_ENV];
  let readyWritten = false;
  const root = new FoundationRoot();
  const server = new StdioMcpServer({
    descriptor: {
      name: process.env.WA_TOOL_HOST_NAME ?? host.name,
      version: process.env.WA_TOOL_HOST_VERSION ?? host.version ?? "1.0.0",
      instructions: process.env.WA_TOOL_HOST_INSTRUCTIONS ?? host.instructions ?? "Bounded host tools.",
    },
    tools: root.createBoundedMcpToolset(host),
    onToolsListed: () => {
      if (readyWritten || readyFile === undefined || readyFile === "") return;
      readyWritten = true;
      try { writeFileSync(readyFile, "ready\n"); } catch { /* readiness marker must not break tool host */ }
    },
  });
  await server.run();
}

runToolHost().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
