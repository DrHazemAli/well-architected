export interface InputReader {
  readAll(signal?: AbortSignal): Promise<string>;
  readonly isTTY: boolean;
}
