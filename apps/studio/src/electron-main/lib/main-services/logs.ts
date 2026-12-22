import {
  type LogsService,
  notServedYet,
} from "@instrument-org/workspace/electron";

/** Main's side of main's log, where the host's lines go (S9-telemetry-logs). */
export function logsService(): LogsService {
  return {
    write: notServedYet("logs.write"),
  };
}
