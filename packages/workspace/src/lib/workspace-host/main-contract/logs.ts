import { rowTable } from "./rows";

/** One line the host logged, at its level. */
export interface HostLogLine {
  level: "debug" | "error" | "info" | "warn";
  line: string;
}

/** Main's log, where the host's own lines go (S9-telemetry-logs). */
export interface LogsService {
  /** Writes `lines` to main's log under the host's scope. */
  write(lines: HostLogLine[]): void;
}

/** How each of the logs service's functions crosses (S9-telemetry-logs). */
export const logsRows = rowTable<LogsService>()({ write: "notice" });
