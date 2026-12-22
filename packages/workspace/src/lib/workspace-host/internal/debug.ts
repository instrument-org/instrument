import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { hostStart } from "../host-start";
import { notServedYet } from "../not-served-yet";

/**
 * The development seams main reaches the host through (V1-seams): holding
 * the host's thread, and crashing the host process.
 */
export const debug = {
  /**
   * Ends the host process as a crash does. Refused in main's own process,
   * and in a host started without the seams (a released build).
   */
  crash: base.handler(() => {
    if (!hostStart()?.seams) {
      throw new Error("The host's crash seam is off here");
    }
    notServedYet("debug.crash")();
  }),
  /** Spins the thread the workspace runs on for `seconds`, without yielding. */
  hold: base
    .input(type<{ seconds: number }>())
    .handler(notServedYet("debug.hold")),
};
