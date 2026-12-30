import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { setDefaultModel } from "../../model-access/default-model";
import { hostStart } from "../host-start";

/** Refuses a seam in a host started without the seams (a released build). */
function refuseWithoutSeams(seam: string): void {
  const start = hostStart();
  if (start && !start.seams) {
    throw new Error(`The host's ${seam} seam is off in this build`);
  }
}

/**
 * The development seams main reaches the host through: holding the host's
 * thread, which the workspace runs on, crashing the host process, and
 * replacing the default model.
 */
export const debug = {
  /**
   * Ends the host process as a crash does (Electron's `process.crash()`), so
   * main sees it gone with reason `crashed`. Refused in a host started
   * without the seams.
   */
  crash: base.handler(() => {
    refuseWithoutSeams("crash");
    // Electron's process has `crash`; Node's own type leaves it out.
    const crash: unknown = Reflect.get(process, "crash");
    if (typeof crash !== "function") {
      throw new Error("This process has no process.crash()");
    }
    crash.call(process);
  }),
  /**
   * Spins the host's thread, which the workspace runs on, for `seconds`
   * without yielding, as a loop that never ends would. Answers once the time
   * is up.
   */
  hold: base.input(type<{ seconds: number }>()).handler(({ input }) => {
    refuseWithoutSeams("hold");
    const until = performance.now() + input.seconds * 1_000;
    while (performance.now() < until) {
      // Spin without yielding.
    }
  }),
  /** Picks a default model from what the connections list, whoever chose the one there is, as the developer page's sign-in does. */
  replaceDefaultModel: base.handler(async ({ context }) => {
    refuseWithoutSeams("default model");
    await setDefaultModel(context.services.models, { replacing: "anything" });
  }),
};
