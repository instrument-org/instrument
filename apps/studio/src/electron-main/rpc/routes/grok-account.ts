import {
  ChatIdSchema,
  liveRead,
  StoreId,
} from "@instrument-org/workspace/electron";
import { captureServerException } from "@/electron-main/lib/capture-server-exception";
import { getAllAIProviderConfigs } from "@/electron-main/lib/get-ai-provider-configs";
import { forgetImageModelOf } from "@/electron-main/lib/image-model";
import { forgetVideoModelOf } from "@/electron-main/lib/video-model";
import {
  cancelGrokSignIn,
  checkGrokSubscriptions,
  type GrokSignInResult,
  grokAccountsStatus,
  signInWithGrok,
  signOutOfGrok,
} from "@/electron-main/lib/grok-account";
import { PlanSignInOpensInSchema } from "@/electron-main/lib/plan-sign-in-page";
import {
  hostClient,
  postToHost,
} from "@/electron-main/lib/workspace-host-client";
import { base } from "@/electron-main/rpc/base";
import { setProviderConfigEnabled } from "@/electron-main/stores/workspace/provider-configs";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import { z } from "zod";

import { publisher } from "../publisher";

const live = {
  status: base.handler(async function* ({ signal }) {
    const changes = publisher.subscribe("grok-account.updated", { signal });
    // A subscription can lapse or start while the app runs, and xAI says so
    // only when asked, so the card asks when it opens.
    void checkGrokSubscriptions({ recent: true });
    yield* liveRead({ changes: [changes], read: grokAccountsStatus });
  }),
};

/**
 * Signs in with a Grok account in the browser, through xAI's device code,
 * adding it when it is new. Answers how it ended, with what went wrong when
 * it failed. A plan signed in is what X's search runs on, so X hears of it
 * (`grokPlanSignedInHere`); one turned down on xAI's page turns down the
 * plan row of the app that asked for it, if one did, and leaves that app's
 * own connection, which is its site's. A chat whose card no longer waits on
 * that row waits on it again, to hear how it went.
 */
const signIn = base
  .input(
    z.object({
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
      input: { chatId, forApp, forVideo, opensIn },
    }): Promise<GrokSignInResult | { error: string; outcome: "failed" }> => {
      try {
        if (forApp !== undefined && chatId !== undefined) {
          await hostClient().internal.chatInfo.waitInChat({
            chatId,
            plan: "grok",
            slug: forApp,
          });
        }
        const result = await signInWithGrok({ opensIn });
        if (
          result.outcome === "signed-in" &&
          result.account?.state === "signed-in"
        ) {
          if (forVideo) {
            postToHost({
              forSession: forVideo,
              type: "videoProviderConnected",
            });
          }
          // In the chain, so a workspace not started yet is caught below as
          // X's setup failing.
          await Promise.resolve()
            .then(() =>
              hostClient().internal.appConnections.grokPlanSignedInHere(),
            )
            .catch((error: unknown) => {
              captureServerException(
                new Error("Setting up X after a Grok sign-in failed", {
                  cause: error,
                }),
                { area: "auth" },
              );
            });
        }
        if (result.outcome === "declined" && forApp !== undefined) {
          await hostClient().internal.appStore.appChanged({
            happened: { event: "declined", plan: "grok" },
            slug: forApp,
          });
        }
        return result;
      } catch (error) {
        captureServerException(
          new Error("Grok sign-in failed", { cause: error }),
          { area: "auth" },
        );
        return {
          error: error instanceof Error ? error.message : "Sign-in failed",
          outcome: "failed",
        };
      }
    },
  );

const signOut = base
  .input(z.object({ accountId: z.string() }))
  .handler(async ({ input }) => {
    const account = getAllAIProviderConfigs().find(
      (config) => config.id === input.accountId,
    );
    await signOutOfGrok(input);
    setProviderConfigEnabled(
      AIProviderConfigIdSchema.parse(input.accountId),
      true,
    );
    // Signing out forgets the account, and a sign-in again is a new one.
    if (account) {
      forgetImageModelOf(account);
      forgetVideoModelOf(account);
    }
  });

const cancelSignIn = base.handler(() => {
  cancelGrokSignIn();
});

/** Asks xAI again which subscription the account has. */
const checkSubscription = base
  .input(z.object({ accountId: z.string() }))
  .handler(async ({ input }) => {
    await checkGrokSubscriptions(input);
  });

export const grokAccount = {
  cancelSignIn,
  checkSubscription,
  live,
  signIn,
  signOut,
};
