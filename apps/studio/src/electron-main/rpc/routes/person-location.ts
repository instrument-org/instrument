import {
  askMacForLocation,
  personLocation as lookUp,
  keptPersonLocation,
} from "@/electron-main/platform-api/location";
import { base } from "@/electron-main/rpc/base";
import { PersonLocationSchema } from "@instrument-org/workspace/schemas";
import { z } from "zod";

/**
 * The place a location card shows before the person answers it: the same
 * lookup `instrument location` gives the agent once they allow it, kept for
 * an hour. Null when there is none.
 */
const get = base
  .output(PersonLocationSchema.nullable())
  .handler(async () => (await lookUp()) ?? null);

/**
 * What the agent would be told now, for Settings, without a lookup: whether
 * one stands, and the place it found (null when it found none).
 */
const kept = base
  .output(
    z.object({
      looked: z.boolean(),
      place: PersonLocationSchema.nullable(),
    }),
  )
  .handler(() => {
    const looked = keptPersonLocation();
    return {
      looked: looked !== undefined,
      place: looked === undefined || looked === "none" ? null : looked,
    };
  });

/** The person agreed to share their exact location: has macOS ask them for it, where it has not, and answers once they have. */
const askSystem = base.handler(() => askMacForLocation());

export const personLocation = { askSystem, get, kept };
