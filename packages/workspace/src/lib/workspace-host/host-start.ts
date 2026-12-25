import { type HostStart } from "./protocol";

let start: HostStart | undefined;

/** Keeps what this host process was started with (`host-main.ts`). */
export function setHostStart(next: HostStart): void {
  start = next;
}

/**
 * What this host process was started with, or undefined where no host
 * process runs the workspace, as in the package's tests and evals.
 */
export function hostStart(): HostStart | undefined {
  return start;
}
