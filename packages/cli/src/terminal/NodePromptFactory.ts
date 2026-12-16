import type { PromptFactory, PromptPort } from "../commands/prompt.js";
import { NodePrompter } from "./NodePrompter.js";

export class NodePromptFactory implements PromptFactory {
  create(signal?: AbortSignal): PromptPort {
    return new NodePrompter(process.stdin, process.stdout, signal);
  }
}
