import { z } from "zod";

/**
 * Where an app stands on this computer. `connected` is the only state a call
 * goes through; the others say what is missing,
 * and the card in the conversation and the Apps screen draw them.
 * `needs-steps` is a command on this computer whose way has steps the
 * person has not finished.
 */
export const AppConnectionStatusSchema = z.enum([
  "connected",
  "declined",
  "failed",
  "needs-approval",
  "needs-key",
  "needs-sign-in",
  "needs-steps",
]);

export type AppConnectionStatus = z.output<typeof AppConnectionStatusSchema>;
