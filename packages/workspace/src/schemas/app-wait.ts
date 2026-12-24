import { z } from "zod";

/**
 * Calls to one app that waited before they were sent: `paused` while the app
 * refused requests as too many, `in-line` behind the calls already running.
 */
export const AppWaitSchema = z.object({
  app: z.string(),
  calls: z.number(),
  longestMs: z.number(),
  why: z.enum(["in-line", "paused"]),
});

export type AppWait = z.output<typeof AppWaitSchema>;
