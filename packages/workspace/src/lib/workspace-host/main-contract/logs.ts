import { rowTable } from "../crossing";

/** One line the host logged, at its level. */
export interface HostLogLine {
  level: "debug" | "error" | "info" | "warn";
  line: string;
}

/** Main's log, where the host's own lines go. */
export interface LogsService {
  /** Writes `lines` to main's log under the host's scope, each at its level. */
  write(lines: HostLogLine[]): void;
}

/** How each of the logs service's functions crosses. */
export const logsRows = rowTable<LogsService>()({ write: "notice" });
