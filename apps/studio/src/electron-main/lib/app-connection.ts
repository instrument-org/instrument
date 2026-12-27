import { type AppConnection } from "@instrument-org/workspace/electron";
import { z } from "zod";

/** Where an app stands, as the Apps screen draws it. */
export const AppStatusSchema = z.enum([
  "connected",
  "declined",
  "failed",
  "needs-approval",
  "needs-key",
  "needs-sign-in",
  "needs-steps",
  // A manifest the agent edited since the connection passed.
  "stale",
  "untested",
]);

type AppStatus = z.output<typeof AppStatusSchema>;

/**
 * Where an app stands, from its connection record and the manifest as it is
 * now: a connection that passed on another manifest is stale.
 */
export function statusOf(
  connection: AppConnection | undefined,
  manifestHash: string,
): AppStatus {
  if (connection === undefined) {
    return "untested";
  }
  if (connection.status !== "connected") {
    return connection.status;
  }
  return connection.manifestHash === manifestHash ? "connected" : "stale";
}
