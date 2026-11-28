import { z } from "zod";

/**
 * Free and total space on one disk, named by a folder of the chat's on it,
 * spelled the way the shell spells it. Bytes, as `statfs` gives them: on
 * macOS the free space excludes what the system would purge on demand.
 */
export const DiskSpaceSchema = z.object({
  folder: z.string(),
  free: z.number(),
  total: z.number(),
});

export type DiskSpace = z.output<typeof DiskSpaceSchema>;
