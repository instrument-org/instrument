import { z } from "zod";

/**
 * What the Finder knows about one entry of a folder beyond what `stat` says.
 * Only an entry with something to say is named at all.
 */
export const FinderEntrySchema = z.object({
  /** A Finder alias, which is a file pointing elsewhere; a symbolic link is not one. */
  alias: z.literal(true).optional(),
  /** Hidden by the system, by a leading dot or by the flag `~/Library` carries. */
  hidden: z.literal(true).optional(),
  /** Whether the Finder leaves the extension off the name it shows. */
  hidesExtension: z.literal(true).optional(),
  /** A package's kind as the Finder writes it: "Application", "Photos Library". */
  kind: z.string().optional(),
  name: z.string(),
  /** A folder the Finder shows and opens as one item: an app, a Photos library. */
  package: z.literal(true).optional(),
});
export type FinderEntry = z.output<typeof FinderEntrySchema>;
