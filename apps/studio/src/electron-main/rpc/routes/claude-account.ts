import { ACCOUNT_NAME_MAX_LENGTH } from "@instrument-org/workspace/apps";
import { liveRead } from "@instrument-org/workspace/rpc";
import {
  cancelClaudeSignIn,
  claudeAccountStatus,
  claudeAccountStatusKnown,
  firstClaudeAccount,
  setClaudeAccountName,
  signInToClaude,
  signOutOfClaude,
  submitClaudeSignInCode,
  refreshClaudeAccountStatus,
} from "@/electron-main/lib/claude-account";
import { PlanSignInOpensInSchema } from "@instrument-org/shared";
import { base } from "@/electron-main/rpc/base";
import { forgetTurnedOff } from "@/electron-main/lib/turned-off-connections";
import ms from "ms";
import { sleep } from "radashi";
import { z } from "zod";

import { publisher } from "../publisher";

/**
 * The longest a window waits for Claude Code's first answer since the launch,
 * as long as setup does (`SETTLE_DEADLINE_MS`). One that fails settles by
 * itself; one still running past this leaves the window with no account
 * listed, and its answer reaches the window when it comes.
 */
const FIRST_READ_WAIT_MS = ms("3 seconds");

const live = {
  status: base.handler(async function* ({ signal }) {
    const changes = publisher.subscribe("claude-account.updated", { signal });
    void refreshClaudeAccountStatus({ force: true });
    const known = Promise.race([
      claudeAccountStatusKnown(),
      sleep(FIRST_READ_WAIT_MS),
    ]);
    yield* liveRead({
      changes: [changes],
      read: async () => {
        await known;
        return claudeAccountStatus();
      },
    });
  }),
};

/** Sets what the person calls an account, empty to take its name away. */
const setName = base
  .input(
    z.object({
      accountId: z.string(),
      name: z.string().trim().max(ACCOUNT_NAME_MAX_LENGTH),
    }),
  )
  .handler(({ input }) => {
    setClaudeAccountName(input.accountId, input.name);
  });

/**
 * Signs in to Claude: installs our copy of Claude Code when it is not in yet,
 * opens Anthropic's sign-in page in the browser, and answers once the sign-in
 * ends, with the account read back. `accountId` signs in to that account
 * again and `another` adds one; with neither, an account signed in already
 * answers at once. Connecting the account (the check and the default model)
 * is `accountCheck.connect`.
 */
const signIn = base
  .input(
    z.object({
      accountId: z.string().optional(),
      another: z.boolean().optional(),
      opensIn: PlanSignInOpensInSchema,
    }),
  )
  .handler(async ({ input }) => {
    const signedIn = await signInToClaude(input);
    if (signedIn.account?.kind === "signed-in") {
      await forgetTurnedOff(signedIn.account.id);
    }
    return signedIn;
  });

/**
 * Passes the waiting sign-in the code Anthropic's page showed on another
 * device, for when the browser could not get back on its own.
 */
const submitSignInCode = base
  .input(z.object({ code: z.string().min(1) }))
  .handler(({ input }) => submitClaudeSignInCode(input.code));

/** Gives up on a sign-in still waiting on the browser. */
const cancelSignIn = base.handler(() => {
  cancelClaudeSignIn();
});

/**
 * Signs Instrument's copy of Claude Code out of a Claude account and forgets
 * it: `accountId`, or the first signed in when it names none.
 */
const signOut = base
  .input(z.object({ accountId: z.string().optional() }))
  .handler(async ({ input }) => {
    const id = input.accountId ?? firstClaudeAccount()?.id;
    if (id === undefined) {
      return claudeAccountStatus();
    }
    const status = await signOutOfClaude(id);
    await forgetTurnedOff(id);
    return status;
  });

export const claudeAccount = {
  cancelSignIn,
  live,
  setName,
  signIn,
  signOut,
  submitSignInCode,
};
