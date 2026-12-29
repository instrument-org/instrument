import { devOnly } from "@/electron-main/rpc/base";
import { markHostSeam } from "@/electron-main/lib/workspace-host";
import { hostSeamsOn } from "@/electron-main/lib/workspace-host-fork";
import { hostClient } from "@/electron-main/lib/workspace-host-client";
import { type SeamEnd } from "@/electron-main/lib/workspace-host-supervisor";
import { LinkClosedError } from "@instrument-org/workspace/workspace-host-link";
import {
  HOST_PING_EVERY_MS,
  HOST_UNANSWERED_PINGS_LIMIT,
} from "@instrument-org/workspace/workspace-host-protocol";
import { ORPCError } from "@orpc/server";
import { z } from "zod";

/**
 * The longest the hold seam holds the host: until the heartbeat kills it
 * as unresponsive, and a ping's time to spare.
 */
const HOLD_SEAM_MOST_SECONDS =
  ((HOST_UNANSWERED_PINGS_LIMIT + 1) * HOST_PING_EVERY_MS) / 1000;

/** Refuses a seam of the host's outside a development run and a preview build (`hostSeamsOn`). */
const hostSeam = devOnly.use(({ next }) => {
  if (!hostSeamsOn()) {
    throw new ORPCError("UNAUTHORIZED", {
      message: "The workspace process's seams are off in this build",
    });
  }
  return next();
});

/**
 * The development seams of the workspace's host (`internal.debug`): holding
 * the host's thread, which the workspace runs on, and crashing the host.
 */
export const host = {
  crash: hostSeam.handler(async () => {
    await withSeamMessage(
      asSeam("crashed-by-seam", () => hostClient().internal.debug.crash()),
    );
  }),
  hold: hostSeam
    .input(
      z.object({ seconds: z.number().positive().max(HOLD_SEAM_MOST_SECONDS) }),
    )
    .handler(async ({ input }) => {
      await withSeamMessage(
        asSeam("held-by-seam", () => hostClient().internal.debug.hold(input)),
      );
    }),
};

/**
 * Makes `call`, having marked the host it ends as ended by the seam
 * (`markHostSeam`), so its end puts nothing in Help and counts toward no
 * restart limit. The mark goes once the call answers or is refused, and
 * stays where the host ended under it, which its end clears.
 */
async function asSeam(reason: SeamEnd, call: () => Promise<void>) {
  const done = markHostSeam(reason);
  try {
    await call();
  } catch (error) {
    if (!(error instanceof LinkClosedError)) {
      done();
    }
    throw error;
  }
  done();
}

/**
 * A seam's refusal or failure with its own words, which a thrown `Error`
 * would lose on its way to the caller: whoever drives a seam reads them.
 */
async function withSeamMessage(call: Promise<void>) {
  try {
    await call;
  } catch (error) {
    throw new ORPCError("BAD_REQUEST", {
      cause: error,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
