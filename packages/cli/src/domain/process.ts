export interface ProcessRequest {
  command: string;
  args: readonly string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  envOverrides?: Readonly<Record<string, string>>;
  input?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  isolateProcessGroup?: boolean;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
}

export interface ProcessResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface ProcessRunner {
  run(request: ProcessRequest): Promise<ProcessResult>;
}

export interface ProcessExit {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
}

export interface RunningProcess {
  readonly pid: number | undefined;
  readonly exited: boolean;
  onStdout(listener: (chunk: string) => void): () => void;
  onStderr(listener: (chunk: string) => void): () => void;
  onExit(listener: (exit: ProcessExit) => void): () => void;
  onError(listener: (error: Error) => void): () => void;
  terminate(signal?: NodeJS.Signals): void;
}

export interface ProcessLauncher {
  start(request: ProcessRequest): RunningProcess;
}
