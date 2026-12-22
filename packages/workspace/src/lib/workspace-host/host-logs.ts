import { type MainClient } from "./main-contract";
import { notServedYet } from "./not-served-yet";

/**
 * Sends what the host logs to main's log, batched, at each line's level
 * (S9-telemetry-logs).
 */
export const forwardHostLogs: (main: MainClient) => void =
  notServedYet("hostLogs");
