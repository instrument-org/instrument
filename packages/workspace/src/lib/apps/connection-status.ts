import { z } from "zod";

/**
 * Where an app stands on this computer. `connected` is the only state a call
 * goes through; the others say what is missing,
 * and the card in the conversation and the Apps screen draw them.
 */
export const AppConnectionStatusSchema = z.enum([
  "connected",
  "declined",
  "failed",
  "needs-approval",
  "needs-key",
  "needs-sign-in",
]);

export type AppConnectionStatus = z.output<typeof AppConnectionStatusSchema>;
