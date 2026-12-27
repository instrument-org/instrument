import { distinct, liveRead } from "@instrument-org/workspace/rpc";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/schemas";
import {
  cancelSignInSocial,
  signInSocial as signInSocialFn,
  signOut as signOutFn,
  takeClaimedInvite,
} from "@/electron-main/auth/client";
import { startAuthCallbackServer } from "@/electron-main/auth/server";
import {
  openWebsiteAgain as openWebsiteAgainFn,
  takeLatePlan as takeLatePlanFn,
  websiteWaitEnded,
  websiteWaitIn,
} from "@/electron-main/auth/website-wait";
import { hasToken as hasTokenUtil } from "@/electron-main/platform-api/utils";
import { base } from "@/electron-main/rpc/base";
import { SIGN_IN_PURPOSES } from "@/shared/website-wait";
import { z } from "zod";

import { publisher } from "../publisher";

const signOut = base.handler(async () => {
  await signOutFn();
});

const hasToken = base.handler(() => {
  return hasTokenUtil();
});

const live = {
  hasToken: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [
        publisher.subscribe("session.apiBearerToken.updated", { signal }),
      ],
      read: hasTokenUtil,
    });
  }),
  /** What the asking window waits on the browser for, and what landed late. */
  websiteWait: base.handler(async function* ({ context, signal }) {
    yield* distinct(
      liveRead({
        changes: [
          publisher.subscribe("website-wait.changed", { signal }),
          // Which window says a late plan follows the windows open.
          publisher.subscribe("windows.changed", { signal }),
          publisher.subscribe("window.focus-changed", { signal }),
        ],
        read: () => websiteWaitIn(context.webContentsId),
      }),
    );
  }),
};

const signInSocial = base
  .input(
    z.object({
      forImage: z
        .object({ chatId: ChatIdSchema, sessionId: StoreId.SessionSchema })
        .optional(),
      place: z.enum(["dialog", "setup"]),
      purpose: z.enum(SIGN_IN_PURPOSES),
    }),
  )
  .handler(async ({ context, errors, input }) => {
    try {
      // A sign-in pressed as the app starts can come before the callback
      // server has bound its port.
      await startAuthCallbackServer();
      return await signInSocialFn({
        ...input,
        windowId: context.webContentsId,
      });
    } catch (error) {
      throw errors.API_ERROR({
        cause: error,
        message: error instanceof Error ? error.message : "Login failed",
      });
    }
  });

/**
 * After a sign-in answered "on-web", or the website's plans were opened:
 * waits while the website has the account, and says how it came back.
 */
const finishOnWeb = base.handler(({ context }) =>
  websiteWaitEnded(context.webContentsId),
);

/** Opens the browser page the asking window waits on once more. */
const openWebsiteAgain = base.handler(({ context }) =>
  openWebsiteAgainFn(context.webContentsId),
);

/** Whether the caller is to say the late plan or trial `id`, true once. */
const takeLatePlan = base
  .input(z.object({ id: z.number() }))
  .handler(({ input }) => takeLatePlanFn(input.id));

/** The invite the last Google sign-in claimed, once. */
const takeInvite = base.handler(() => takeClaimedInvite() ?? null);

/** The user gave up on what this window waits on their browser for. */
const cancelSignIn = base.handler(({ context }) => {
  cancelSignInSocial(context.webContentsId);
});

export const auth = {
  cancelSignIn,
  finishOnWeb,
  hasToken,
  live,
  openWebsiteAgain,
  signInSocial,
  signOut,
  takeInvite,
  takeLatePlan,
};
