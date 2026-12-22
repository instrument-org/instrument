import { formatWithOptions } from "node:util";

import { type MainClient } from "./main-contract";
import { type HostLogLine } from "./main-contract/logs";

/** The console's methods the workspace logs through. */
const METHODS = ["debug", "error", "info", "log", "warn"] as const;

/** The level main's log takes each method's lines at. */
const LEVELS: Record<(typeof METHODS)[number], HostLogLine["level"]> = {
  debug: "debug",
  error: "error",
  info: "info",
  log: "info",
  warn: "warn",
};

/** How a value logged is written out, as main's log file writes one. */
const FORMAT = {
  depth: 5,
  maxArrayLength: 100,
  maxStringLength: 64 * 1024,
} as const;

/**
 * Sends what this process logs through its console to main's log, each
 * line at its level, in place of this process's own stdout and stderr:
 * notices on the link's one lane, so the lines said in one tick go to main
 * together, in order with the host's other notices. Answers the function
 * that puts the console back.
 */
export function forwardHostLogs(main: MainClient): () => void {
  const kept = new Map(METHODS.map((method) => [method, console[method]]));
  for (const method of METHODS) {
    console[method] = (...args: unknown[]) => {
      main.logs.write([
        { level: LEVELS[method], line: formatWithOptions(FORMAT, ...args) },
      ]);
    };
  }
  return () => {
    for (const [method, write] of kept) {
      console[method] = write;
    }
  };
}
