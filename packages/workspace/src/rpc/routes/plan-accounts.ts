import {
  AIProviderConfigIdSchema,
  GROK_ACCOUNT_PROVIDER_CONFIG,
  PlanSignInOpensInSchema,
} from "@instrument-org/shared";
import { z } from "zod";

import { recordAction } from "../../lib/actions/log";
import { ACCOUNT_NAME_MAX_LENGTH } from "../../lib/apps/account-look";
import { appChanged } from "../../lib/apps/changed";
import { grokPlanSignedInHere } from "../../lib/apps/x-app";
import { waitInChat } from "../../lib/chat/asks";
import { videoProviderConnected } from "../../lib/chat/sign-in-wake";
import {
  cancelChatGPTSignIn,
  type ChatGPTSignInResult,
  chatGPTAccountsStatus,
  setChatGPTAccountName,
  signInWithChatGPT,
  signOutOfChatGPT,
  verifyAccounts,
} from "../../lib/model-access/chatgpt-account";
import {
  cancelGrokSignIn,
  checkGrokSubscriptions,
  type GrokSignInResult,
  grokAccountsStatus,
  setGrokAccountName,
  signInWithGrok,
  signOutOfGrok,
} from "../../lib/model-access/grok-account";
import { forgetMediaModelsOf } from "../../lib/model-access/media-model";
import { setConnectionEnabled } from "../../lib/model-access/provider-connections";
import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { base } from "../base";
import { liveRead } from "../live-read";
import { publisher } from "../publisher";
import { report } from "../../lib/reporter";

/** A sign-in that went wrong, as the window shows it, reported first. */
function failedSignIn(
  what: string,
  error: unknown,
): { error: string; outcome: "failed" } {
  report(new Error(what, { cause: error }), {
    area: "auth",
  });
  return {
    error: error instanceof Error ? error.message : "Sign-in failed",
    outcome: "failed",
  };
}

/** What the action log keeps of a sign-in the person started, by how it ended. */
function recordSignIn(name: string, outcome: string) {
  if (outcome === "signed-in") {
    recordAction({ did: "signed in", kind: "account", name });
  } else if (outcome === "failed") {
    recordAction({ did: "sign-in failed", kind: "account", name });
  }
}

/** An account signed out of or in to is no longer one turned off. */
async function forgetTurnedOff(accountId: string) {
  await setConnectionEnabled(accountId, true).catch(() => {
    // A file that can't be written keeps the stale entry, which names no connection.
  });
}

/** What the person calls an account, empty to take its name away. */
const AccountNameSchema = z.object({
  accountId: z.string(),
  name: z.string().trim().max(ACCOUNT_NAME_MAX_LENGTH),
});

export const chatgptAccount = {
  /** The user gave up on the sign-in waiting in their browser. */
  cancelSignIn: base.handler(() => {
    cancelChatGPTSignIn();
  }),
  live: {
    status: base.handler(async function* ({ signal }) {
      void verifyAccounts();
      yield* liveRead({
        changes: [publisher.subscribe("chatgptAccount.changed", { signal })],
        read: chatGPTAccountsStatus,
      });
    }),
  },
  setName: base
    .input(AccountNameSchema)
    .handler(({ input }) => setChatGPTAccountName(input)),
  /**
   * Signs in to the account `accountId` names, or, without one, to whichever
   * account the browser signs in to, adding it when it is new. `another` adds
   * one, so one signed in already is not it. Answers how it ended, with what
   * went wrong when it failed.
   */
  signIn: base
    .input(
      z.object({
        accountId: z.string().optional(),
        another: z.boolean().optional(),
        opensIn: PlanSignInOpensInSchema,
      }),
    )
    .handler(
      async ({
        context,
        input,
      }): Promise<
        ChatGPTSignInResult | { error: string; outcome: "failed" }
      > => {
        const { models } = context.services;
        try {
          const redirectURI = await models.planSignIns?.chatGPTRedirectURI();
          if (!redirectURI) {
            throw new Error("The sign-in callback server isn't running");
          }
          const result = await signInWithChatGPT({
            accountId: input.accountId,
            another: input.another,
            models,
            opensIn: input.opensIn,
            redirectURI,
          });
          recordSignIn("ChatGPT", result.outcome);
          if (result.outcome === "signed-in" && result.account) {
            await forgetTurnedOff(result.account.id);
          }
          return result;
        } catch (error) {
          recordSignIn("ChatGPT", "failed");
          return failedSignIn("ChatGPT sign-in failed", error);
        }
      },
    ),
  signOut: base
    .input(z.object({ accountId: z.string() }))
    .handler(async ({ input }) => {
      await signOutOfChatGPT(input);
      await forgetTurnedOff(input.accountId);
      recordAction({ did: "signed out", kind: "account", name: "ChatGPT" });
    }),
};

export const grokAccount = {
  cancelSignIn: base.handler(() => {
    cancelGrokSignIn();
  }),
  /** Asks xAI again which subscription the account has. */
  checkSubscription: base
    .input(z.object({ accountId: z.string() }))
    .handler(async ({ input }) => {
      await checkGrokSubscriptions(input);
    }),
  live: {
    status: base.handler(async function* ({ signal }) {
      void checkGrokSubscriptions({ recent: true });
      yield* liveRead({
        changes: [publisher.subscribe("grokAccount.changed", { signal })],
        read: grokAccountsStatus,
      });
    }),
  },
  setName: base
    .input(AccountNameSchema)
    .handler(({ input }) => setGrokAccountName(input)),
  /**
   * Signs in with a Grok account in the browser, through xAI's device code,
   * adding it when it is new; `accountId` and `another` are as ChatGPT's.
   * Answers how it ended, with what went wrong when
   * it failed. A plan signed in is what X's search runs on, so X hears of it
   * (`grokPlanSignedInHere`); one turned down on xAI's page turns down the
   * plan row of the app that asked for it, if one did, and leaves that app's
   * own connection, which is its site's. A chat whose card no longer waits on
   * that row waits on it again, to hear how it went.
   */
  signIn: base
    .input(
      z.object({
        accountId: z.string().optional(),
        another: z.boolean().optional(),
        /** The chat whose card the row is on. */
        chatId: ChatIdSchema.optional(),
        /** The app whose sign-in card row asked for the plan. */
        forApp: z.string().optional(),
        /** The session whose card for a video nothing could make was pressed. */
        forVideo: z
          .object({ chatId: ChatIdSchema, sessionId: StoreId.SessionSchema })
          .optional(),
        opensIn: PlanSignInOpensInSchema,
      }),
    )
    .handler(
      async ({
        context,
        input: { accountId, another, chatId, forApp, forVideo, opensIn },
      }): Promise<GrokSignInResult | { error: string; outcome: "failed" }> => {
        const { apps, models } = context.services;
        try {
          if (forApp !== undefined && chatId !== undefined) {
            await waitInChat(context.services.apps, forApp, chatId, {
              plan: "grok",
            });
          }
          const result = await signInWithGrok({
            accountId,
            another,
            models,
            opensIn,
          });
          if (result.outcome === "signed-in" && result.account) {
            await forgetTurnedOff(result.account.id);
          }
          if (
            result.outcome === "signed-in" &&
            result.account?.state === "signed-in"
          ) {
            if (forVideo) {
              videoProviderConnected(forVideo);
            }
            await grokPlanSignedInHere(apps).catch((error: unknown) => {
              report(
                new Error("Setting up X after a Grok sign-in failed", {
                  cause: error,
                }),
                { area: "auth" },
              );
            });
          }
          if (result.outcome === "declined" && forApp !== undefined) {
            await appChanged(apps, forApp, { event: "declined", plan: "grok" });
          }
          recordSignIn("Grok", result.outcome);
          return result;
        } catch (error) {
          recordSignIn("Grok", "failed");
          return failedSignIn("Grok sign-in failed", error);
        }
      },
    ),
  signOut: base
    .input(z.object({ accountId: z.string() }))
    .handler(async ({ context, input }) => {
      // One whose session ended or plan lapsed is no connection, and is
      // forgotten all the same.
      const { accounts } = grokAccountsStatus();
      const account = accounts.find(({ id }) => id === input.accountId);
      await signOutOfGrok(input);
      await forgetTurnedOff(input.accountId);
      recordAction({ did: "signed out", kind: "account", name: "Grok" });
      if (account) {
        await forgetMediaModelsOf(context.services.models, {
          ...GROK_ACCOUNT_PROVIDER_CONFIG,
          ...(accounts.length > 1 && { displayName: account.label }),
          id: AIProviderConfigIdSchema.parse(account.id),
        });
      }
    }),
};
