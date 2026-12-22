import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { hostStart } from "../host-start";

/**
 * Refuses a seam in a host started without the seams (a released build).
 * Where the workspace runs in main's own process there is no host start,
 * and main's own dev-only route is the gate.
 */
function refuseWithoutSeams(seam: string) {
  const start = hostStart();
  if (start && !start.seams) {
    throw new Error(`The host's ${seam} seam is off in this build`);
  }
  return start;
}

/**
 * The development seams main reaches the host through: holding the thread
 * the workspace runs on, and crashing the host process.
 */
export const debug = {
  /**
   * Ends the host process as a crash does (Electron's `process.crash()`), so
   * main sees it gone with reason `crashed`. Refused in main's own process,
   * and in a host started without the seams.
   */
  crash: base.handler(() => {
    if (!refuseWithoutSeams("crash")) {
      throw new Error(
        "The crash seam ends only a host process, and the workspace runs in main's",
      );
    }
    // Electron's process has `crash`; Node's own type leaves it out.
    const crash: unknown = Reflect.get(process, "crash");
    if (typeof crash !== "function") {
      throw new Error("This process has no process.crash()");
    }
    crash.call(process);
  }),
  /**
   * Spins the thread the workspace runs on for `seconds` without yielding, as
   * a loop that never ends would: the host's own thread in a host, main's in
   * main's own process. Answers once the time is up.
   */
  hold: base.input(type<{ seconds: number }>()).handler(({ input }) => {
    refuseWithoutSeams("hold");
    const until = performance.now() + input.seconds * 1_000;
    while (performance.now() < until) {
      // Spin without yielding.
    }
  }),
};
