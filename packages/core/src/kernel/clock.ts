export interface Clock {
  now(): Date;
  nowMs(): number;
}

export interface ScheduledTask {
  cancel(): void;
}

export interface Scheduler {
  schedule(delayMs: number, callback: () => void): ScheduledTask;
}
