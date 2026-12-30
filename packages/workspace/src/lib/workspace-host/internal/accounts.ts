import { type } from "@orpc/server";
import { type CheckedProvider } from "@instrument-org/shared";

import { base } from "../../../rpc/base";
import { checkAccount, connectAccount } from "../../model-access/account-check";
import {
  chatGPTSignInOpensIn,
  receiveChatGPTCallback,
  refreshAfterWake,
} from "../../model-access/chatgpt-account";
import { refreshGrokAfterWake } from "../../model-access/grok-account";

/** What main's sign-in callback server, power events and setup ask of the ChatGPT and Grok accounts. */
export const accounts = {
  /**
   * Whether the account signed in to `provider` can run a turn now, without
   * changing anything (`checkAccount`). Takes seconds, since it spends one
   * short request on the plan; ended with the call's signal.
   */
  check: base
    .input(type<{ accountId?: string; provider: CheckedProvider }>())
    .handler(({ context, input, signal }) =>
      checkAccount(context.services.models, { ...input, signal }),
    ),
  /**
   * Hands ChatGPT's redirect to the sign-in waiting for it, answering how
   * it ended once it has, and where its page opened. Undefined when no
   * sign-in is waiting or the redirect carries another `state`.
   */
  chatGPTCallback: base
    .input(type<{ query: string }>())
    .handler(async ({ input }) => {
      const finished = receiveChatGPTCallback(new URLSearchParams(input.query));
      if (!finished) {
        return undefined;
      }
      const inApp = chatGPTSignInOpensIn() === "app";
      return finished.then(
        (result) => ({ inApp, result }),
        (error: unknown) => ({
          error: error instanceof Error ? error.message : String(error),
          inApp,
        }),
      );
    }),
  /**
   * The check a sign-in ends on: the answer, and the default model it chose
   * when the account is worth running on (`connectAccount`).
   */
  connect: base
    .input(type<{ accountId?: string; provider: CheckedProvider }>())
    .handler(({ context, input, signal }) =>
      connectAccount(context.services.models, { ...input, signal }),
    ),
  /** The computer woke, so tokens whose timers slept are caught up. */
  woke: base.handler(() => {
    refreshAfterWake();
    refreshGrokAfterWake();
  }),
};
