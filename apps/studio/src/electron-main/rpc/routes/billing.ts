import { startAuthCallbackServer } from "@/electron-main/auth/server";
import { waitOnPlans } from "@/electron-main/auth/website-wait";
import {
  onBillingStatus,
  readBillingStatus,
} from "@/electron-main/lib/billing-status";
import {
  heldBackBillingPageUrl,
  openBillingWebsite,
} from "@/electron-main/lib/billing-website";
import {
  lastPlatformRefusal,
  recordPlatformRefusal,
} from "@/electron-main/lib/platform-refusals";
import {
  endDefaultModelStandIn,
  setDefaultModel,
} from "@/electron-main/lib/set-default-model";
import {
  platformApiBaseUrl,
  platformApiOrigin,
} from "@/electron-main/platform-api/base-url";
import { platformApiRpcClient } from "@/electron-main/platform-api/client";
import { getToken } from "@/electron-main/platform-api/utils";
import { authenticated, base, devOnly } from "@/electron-main/rpc/base";
import { publisher } from "@/electron-main/rpc/publisher";
import { getDefaultModelURI } from "@/electron-main/stores/workspace/preferences";
import { setSessionToken } from "@/electron-main/stores/workspace/session";
import { holdsBackModels } from "@instrument-org/shared";
import { readPlatformRefusal } from "@instrument-org/ai-gateway/electron";
import { app } from "electron";
import { z } from "zod";

const offer = base.handler(() => platformApiRpcClient.billing.offer.call());

const live = {
  /** Each status read, wherever in the app, that found the plan or state changed. */
  statusChanged: base.handler(async function* ({ signal }) {
    yield* publisher.subscribe("billing.status-changed", { signal });
  }),
};

onBillingStatus(({ account }) => {
  void endDefaultModelStandIn(account);
});

const status = authenticated.handler(async () => {
  const read = await readBillingStatus();
  // A plan or trial that landed since the sign-in, which stored no default.
  if (!holdsBackModels(read.account) && getDefaultModelURI() === undefined) {
    void setDefaultModel({ replacing: "nothing" });
  }
  return read;
});

/**
 * Opens a page of the website in the system browser, signed in as this
 * account when there is one: `plans` to choose a plan or start a trial
 * (`plan` leading), `account` to change or resume the plan and reach
 * Stripe's billing portal, or a path of the site the platform named for a
 * next step this build does not know. Each offers a way back through the
 * loopback's `/open`.
 *
 * The asking window then waits on `plans` (`website-wait.ts`), for the trial
 * where `trial` says the person went for one. The other pages have no
 * outcome to wait for.
 */
const openWebsite = base
  .input(
    z.object({
      page: z.union([
        z.enum(["account", "plans"]),
        // A path on the website, never another host's address.
        z.string().regex(/^\/(?!\/)[\w\-/]*$/),
      ]),
      place: z.enum(["dialog", "setup"]).default("dialog"),
      plan: z.string().optional(),
      trial: z.boolean().default(false),
    }),
  )
  .handler(async ({ context, input }) => {
    await startAuthCallbackServer();
    const open = () =>
      openBillingWebsite({ page: input.page, plan: input.plan });
    await open();
    return input.page === "plans" && getToken()
      ? {
          id: waitOnPlans({
            openAgain: open,
            place: input.place,
            wants: input.trial ? "trial" : "plan",
            windowId: context.webContentsId,
          }),
        }
      : null;
  });

const lastRefusal = base.handler(() => lastPlatformRefusal() ?? null);

/**
 * For the dev-only billing tools: an unpackaged build talking to an API on
 * this machine, so neither can reach a deployed platform.
 */
const localDev = devOnly.use(({ errors, next }) => {
  const host = new URL(platformApiBaseUrl()).hostname;
  if (app.isPackaged || (host !== "localhost" && host !== "127.0.0.1")) {
    throw errors.UNAUTHORIZED({
      message: "Only a dev build pointed at a local API",
    });
  }
  return next();
});

/** The billing page an agent-driven instance held back instead of opening. */
const heldBackBillingPage = localDev.handler(() => ({
  url: heldBackBillingPageUrl(),
}));

/** Where this build sends platform requests, for the debug page to show. */
const environment = devOnly.handler(() => ({
  apiBaseUrl: platformApiBaseUrl(),
  isPackaged: app.isPackaged,
}));

/**
 * Signs in with a bearer token minted by `pnpm billing dev-session` against
 * the local API, the way the Google sign-in stores one.
 */
const setDevToken = localDev
  .input(z.object({ token: z.string().min(1) }))
  .handler(async ({ input }) => {
    setSessionToken(platformApiOrigin(), input.token.trim());
    await setDefaultModel({ replacing: "anything" });
  });

/**
 * Spends `usd` in one hosted request answered by the local API's stub
 * upstream (`x-stub-upstream`), which a local API lets a client price. Any
 * refusal is recorded like a chat turn's.
 */
const burn = localDev
  .input(z.object({ usd: z.number().nonnegative() }))
  .handler(async ({ errors, input }) => {
    const token = getToken();
    if (!token) {
      throw errors.UNAUTHORIZED();
    }
    const path = "/v1/chat/completions";
    const response = await fetch(
      `${platformApiBaseUrl()}/gateway/openrouter${path}`,
      {
        body: JSON.stringify({
          messages: [{ content: "burn", role: "user" }],
          model: "instrument/auto",
          stream: true,
        }),
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "x-stub-cost": String(input.usd),
          "x-stub-upstream": "1",
        },
        method: "POST",
      },
    );
    const refusal = response.ok
      ? undefined
      : await readPlatformRefusal(response.clone(), path);
    if (refusal) {
      recordPlatformRefusal(refusal);
    }
    // Read whole so the request settles before the caller reads status, and
    // so the page can say whether a cost field ever reached the client.
    const body = await response.text();
    return {
      bodyHasCost: /"(?:cost|cost_details|is_byok)"\s*:/.test(body),
      refusal: refusal ?? null,
      status: response.status,
    };
  });

export const billing = {
  dev: { burn, environment, heldBackBillingPage, setDevToken },
  lastRefusal,
  live,
  offer,
  openWebsite,
  status,
};
