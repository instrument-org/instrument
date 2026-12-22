import { rowTable } from "../crossing";

/**
 * The agent's shell processes, which main forks and grants the host a port
 * to: only main can fork a utility process, and main ends a run's shells,
 * and the process trees they started, when that run of the host ends.
 */
export interface ShellService {
  /**
   * Answers once the shell `start` answered `pid` for has exited, with its
   * exit code.
   */
  exited(shell: { pid: number }): Promise<{ code: number }>;
  /**
   * Starts a shell process for run `run` of the host and grants that run
   * the other end of its port, as `shell`, before answering with the
   * shell's pid. Fails, granting nothing, where the system refuses to start
   * the process or the run has ended.
   */
  start(shell: { run: number }): Promise<{ pid: number }>;
}

/** How each of the shell service's functions crosses. */
export const shellRows = rowTable<ShellService>()({
  exited: "call",
  start: "call",
});
