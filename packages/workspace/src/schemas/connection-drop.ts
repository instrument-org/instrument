import { z } from "zod";

/**
 * A stretch this computer had no network connection, as epoch ms; `end` is
 * absent while it lasts.
 */
export const ConnectionDropSchema = z.object({
  end: z.number().optional(),
  start: z.number(),
});

export type ConnectionDrop = z.output<typeof ConnectionDropSchema>;
