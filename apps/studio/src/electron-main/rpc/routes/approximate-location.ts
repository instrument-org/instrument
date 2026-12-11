import {
  approximateLocation as lookUp,
  keptApproximateLocation,
} from "@/electron-main/platform-api/location";
import { base } from "@/electron-main/rpc/base";
import { ApproximateLocationSchema } from "@instrument-org/workspace/electron";
import { z } from "zod";

/**
 * The place a location card shows before the person answers it: the same
 * lookup `instrument location` gives the agent once they allow it, kept for
 * an hour. Null when there is none.
 */
const get = base
  .output(ApproximateLocationSchema.nullable())
  .handler(async () => (await lookUp()) ?? null);

/**
 * What the agent would be told now, for Settings, without a lookup: whether
 * one stands, and the place it found (null when it found none).
 */
const kept = base
  .output(
    z.object({
      looked: z.boolean(),
      place: ApproximateLocationSchema.nullable(),
    }),
  )
  .handler(() => {
    const looked = keptApproximateLocation();
    return {
      looked: looked !== undefined,
      place: looked === undefined || looked === "none" ? null : looked,
    };
  });

export const approximateLocation = { get, kept };
