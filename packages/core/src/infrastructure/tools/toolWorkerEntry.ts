import { parentPort, workerData } from "node:worker_threads";

interface Work {
  moduleUrl: string;
  exportName: string;
  input: unknown;
}

async function main(): Promise<void> {
  const work = workerData as Work;
  try {
    const module = await import(work.moduleUrl) as Record<string, unknown>;
    const fn = module[work.exportName];
    if (typeof fn !== "function") throw new Error(`Isolated tool export "${work.exportName}" is missing`);
    const value = await (fn as (input: unknown) => unknown)(work.input);
    parentPort?.postMessage({ ok: true, value });
  } catch (error) {
    parentPort?.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) });
  }
}

void main();
