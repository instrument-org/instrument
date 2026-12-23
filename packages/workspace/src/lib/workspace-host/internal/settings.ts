import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";
import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { checkAccountWithRequest } from "../../check-account";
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
  /**
   * Whether the plan account `modelURI` runs on can run a turn now
   * (`checkAccountWithRequest`), asked here because the request goes
   * through this process's model gateway, which takes only this process's
   * key.
   */
  checkAccount: base
    .input(type<{ modelURI: AIGatewayModelURI.Type }>())
    .handler(({ context, input, signal }) =>
      checkAccountWithRequest({
        config: context.workspaceConfig,
        modelURI: input.modelURI,
        signal,
      }),
    ),
};
