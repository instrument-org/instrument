import { rowTable } from "./rows";

/**
 * The agent's shell processes, which main forks and grants the host a port
 * to (K2-shell).
 */
export interface ShellService {
  /** Starts a shell process, whose port main grants the host as `shell`. */
  start(): Promise<void>;
}

/** How each of the shell service's functions crosses (K2-shell). */
export const shellRows = rowTable<ShellService>()({ start: "call" });
