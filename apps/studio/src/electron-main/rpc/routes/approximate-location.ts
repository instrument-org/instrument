import { approximateLocation as lookUp } from "@/electron-main/platform-api/location";
import { base } from "@/electron-main/rpc/base";
import { ApproximateLocationSchema } from "@instrument-org/workspace/electron";

/**
 * The place a location card shows before the person answers it: the same
 * lookup `instrument location` gives the agent once they allow it, kept for
 * an hour. Null when there is none.
 */
const get = base
  .output(ApproximateLocationSchema.nullable())
  .handler(async () => (await lookUp()) ?? null);

export const approximateLocation = { get };
