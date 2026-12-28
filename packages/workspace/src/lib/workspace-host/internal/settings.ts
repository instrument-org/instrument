import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import {
  nativeSandboxOff,
  type SandboxOff,
  simulateSandboxOff,
} from "../../native-sandbox";

/** What main asks of the sandbox that holds the agent's programs. */
export const settings = {
  /** Why no system sandbox holds the agent's programs, if none does (`nativeSandboxOff`). */
  sandboxOff: base.handler(({ context: { hasStarted } }) =>
    nativeSandboxOff({ hasStarted }),
  ),
  /** Reports the sandbox as off for a reason, or as it is with none (`simulateSandboxOff`). */
  simulateSandboxOff: base
    .input(type<{ off?: SandboxOff }>())
    .handler(({ input }) => {
      simulateSandboxOff(input.off);
    }),
};
