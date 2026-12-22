import { type } from "@orpc/server";

import { getWorkspaceServerURL } from "../../../logic/server/url";
import { base } from "../../../rpc/base";
import {
  allowProgramsWithoutSandbox,
  nativeSandboxOff,
  type SandboxOff,
  simulateSandboxOff,
} from "../../native-sandbox";

/** The settings main changes that rewrite the running workspace's config. */
export const settings = {
  /** Lets the agent's programs run with no sandbox where none holds them (`allowProgramsWithoutSandbox`). */
  allowProgramsWithoutSandbox: base
    .input(type<{ allowed: boolean }>())
    .handler(({ input }) => {
      allowProgramsWithoutSandbox(input.allowed);
    }),
  /** Why no system sandbox holds the agent's programs, if none does (`nativeSandboxOff`). */
  sandboxOff: base.handler(() => nativeSandboxOff()),
  /** Reports the sandbox as off for a reason, or as it is with none (`simulateSandboxOff`). */
  simulateSandboxOff: base
    .input(type<{ off?: SandboxOff }>())
    .handler(({ input }) => {
      simulateSandboxOff(input.off);
    }),
  /** Where the workspace server listens, which a model request made outside the workspace goes through (`checkAccountWithRequest`). */
  workspaceServerURL: base.handler(() => getWorkspaceServerURL()),
};
