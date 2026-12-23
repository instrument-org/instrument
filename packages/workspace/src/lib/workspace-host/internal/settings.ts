import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";
import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { checkAccountWithRequest } from "../../check-account";
import { whenInboxApplied } from "../crossing";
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
   * key. It starts once the inbox has applied batch `atInboxSeq`, the last
   * main had told when it asked, so it reads the connection main saved
   * just before.
   */
  checkAccount: base
    .input(type<{ atInboxSeq: number; modelURI: AIGatewayModelURI.Type }>())
    .handler(async ({ context, input, signal }) => {
      await whenInboxApplied(input.atInboxSeq);
      return checkAccountWithRequest({
        config: context.workspaceConfig,
        modelURI: input.modelURI,
        signal,
      });
    }),
};
