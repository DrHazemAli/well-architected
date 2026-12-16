#!/usr/bin/env node
import { Application, splitGlobalFlags } from "./composition/Application.js";
import { CompositionRoot } from "./composition/CompositionRoot.js";
import { asCliError } from "@well-architected/core";
import { colorEnabled, Style } from "./commands/style.js";

async function main(): Promise<number> {
  const controller = new AbortController();
  let interrupts = 0;

  const onInterrupt = (): void => {
    interrupts += 1;
    controller.abort();
    if (interrupts > 1) process.exit(130);
  };
  process.on("SIGINT", onInterrupt);
  process.on("SIGTERM", onInterrupt);

  // A closed pipe on stdout (for example `wa ... | head`) is a normal end.
  process.stdout.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EPIPE") process.exit(0);
    throw error;
  });

  try {
    const app = new Application(new CompositionRoot());
    return await app.run({
      argv: process.argv.slice(2),
      signal: controller.signal,
    });
  } catch (error) {
    const failure = asCliError(error);
    const style = new Style(colorEnabled({
      isTTY: Boolean(process.stderr.isTTY),
      env: process.env,
      flag: splitGlobalFlags(process.argv.slice(2)).color,
    }));
    process.stderr.write(`${style.fail("wa:")} ${failure.message}\n`);
    if (failure.hint !== undefined) process.stderr.write(`${style.muted(`Hint: ${failure.hint}`)}\n`);
    return failure.exitCode;
  } finally {
    process.removeListener("SIGINT", onInterrupt);
    process.removeListener("SIGTERM", onInterrupt);
  }
}

const code = await main();
process.exitCode = code;
