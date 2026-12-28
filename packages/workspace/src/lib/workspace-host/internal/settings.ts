import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { movePermissionPaths } from "../../permissions/move-permission-paths";
import { type PathMove } from "../../rewrite-stored-paths";
import {
  nativeSandboxOff,
  type SandboxOff,
  simulateSandboxOff,
} from "../../native-sandbox";

/** What main asks of the sandbox that holds the agent's programs, and of the rules it follows. */
export const settings = {
  /** Writes the folder rules and the chats' grants where files and folders main just moved are now (`movePermissionPaths`). */
  movePermissionPaths: base
    .input(type<{ moves: PathMove[] }>())
    .handler(({ input }) => movePermissionPaths(input.moves)),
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
