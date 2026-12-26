import { createLoopbackSignIn } from "@/electron-main/auth/loopback-sign-in";
import { getAuthServerPort } from "@/electron-main/auth/state";
import {
  closeWebsiteWait,
  googleAnswered,
  waitOnGoogle,
} from "@/electron-main/auth/website-wait";
import { getUserDataDir } from "@/electron-main/lib/get-workspace-folder";
import { openExternal } from "@/electron-main/lib/open-external";
import { rememberSignInLink } from "@/electron-main/lib/sign-in-links";
import { setDefaultModel } from "@/electron-main/lib/set-default-model";
import {
  keysDirOf,
  listWorkspaces,
} from "@/electron-main/lib/workspace-management";
import { getResolvedWorkspace } from "@/electron-main/lib/workspace-run";
import { getAnonymousPlatformApiHeaders } from "@/electron-main/platform-api/headers";
import {
  platformApiBaseUrl,
  platformApiOrigin,
} from "@/electron-main/platform-api/base-url";
import { getToken } from "@/electron-main/platform-api/utils";
import {
  forgetSessionToken,
  readBearerTokensIn,
  setSessionToken,
} from "@/electron-main/stores/workspace/session";
import { type ClaimedInvite } from "@/shared/connect-outcome";
import { type SignInOutcome } from "@/shared/sign-in-outcome";
import {
  type SignInPurpose,
  type WebsiteWaitPlace,
} from "@/shared/website-wait";
import { APP_DOMAIN, LEGACY_APP_DOMAIN } from "@instrument-org/shared";
import { type MediaSession } from "@instrument-org/workspace/electron";
import { createAuthClient } from "better-auth/client";
import { app } from "electron";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

import { captureServerException } from "../lib/capture-server-exception";
import { postToHost } from "../lib/workspace-host-client";

/** The auth client of the platform API at `baseUrl`. */
function authClientFor(baseUrl: string) {
  return createAuthClient({ baseURL: `${baseUrl}/auth` });
}

const DesktopSignInSchema = z.object({
  /** An invite the browser held, which the sign-in claimed for the account. */
  invite: z
    .object({
      endsAt: z.number(),
      from: z.string().optional(),
      shownAs: z.object({ months: z.number(), plan: z.string() }).optional(),
    })
    .optional(),
  /** The website page the browser goes on to, when the website takes over. */
  next: z.string().optional(),
  token: z.string().min(1),
  user: z.object({ email: z.string(), name: z.string().nullish() }),
});

/** The invite the last Google sign-in claimed, until setup takes it. */
let claimedInvite: ClaimedInvite | undefined;

/** The invite the last Google sign-in claimed, once: taking it clears it. */
export function takeClaimedInvite() {
  const invite = claimedInvite;
  claimedInvite = undefined;
  return invite;
}

/**
 * Trade the single-use token the API handed the loopback for a session, with
 * the PKCE verifier that proves this app started the sign-in.
 */
async function exchangeDesktopSignIn({
  codeVerifier,
  token,
}: {
  codeVerifier: string;
  token: string;
}) {
  const response = await fetch(
    `${platformApiBaseUrl()}/auth-desktop/exchange`,
    {
      body: JSON.stringify({ token, verifier: codeVerifier }),
      headers: {
        ...getAnonymousPlatformApiHeaders(),
        "content-type": "application/json",
      },
      method: "POST",
    },
  );
  if (!response.ok) {
    throw new Error(`Sign-in exchange failed with ${response.status}`);
  }
  return DesktopSignInSchema.parse(await response.json());
}

/**
 * How a Google sign-in to Instrument ended, and who it signed in when it did.
 * One that went wrong rejects instead, with what went wrong.
 */
type InstrumentSignInResult =
  | {
      email: string;
      /** The website page to send the browser on to, with the port added. */
      next?: string;
      outcome: Extract<SignInOutcome, "signed-in">;
    }
  | {
      outcome: Extract<
        SignInOutcome,
        "canceled" | "declined" | "sign-up-refused"
      >;
    };

/** How long a Google sign-in waits on the browser before it gives up. */
const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;

const signIns = createLoopbackSignIn<InstrumentSignInResult>({
  timedOut: () => new Error("Google sign-in timed out"),
  timeoutMs: SIGN_IN_TIMEOUT_MS,
});

/**
 * Hand the API's redirect to the Google sign-in waiting for it. Resolves once
 * the sign-in has finished; undefined when none is waiting or the redirect
 * carries another `state`. One callback per sign-in started: a second visit
 * finds nothing waiting.
 */
export function receiveInstrumentCallback(
  params: URLSearchParams,
): Promise<InstrumentSignInResult> | undefined {
  return signIns.receive(params);
}

/**
 * Open the API's Google sign-in in the user's browser and wait for it to come
 * back to the loopback server.
 * Starting again while one waits cancels that one, so only the newest tab can
 * land. Resolves "canceled" when the user gives up from the app.
 *
 * The API sends every account with no plan on to the website's plans, which
 * is followed only for `models`, Instrument's own AI: everything else that
 * asks for a sign-in comes with a free account, so it ends on the app's page.
 * The window `windowId` shows the wait at `place`.
 */
export async function signInSocial({
  forImage,
  place,
  purpose,
  windowId,
}: {
  /** The session whose card for an image was pressed, which the sign-in wakes to make it. */
  forImage?: MediaSession;
  place: WebsiteWaitPlace;
  purpose: SignInPurpose;
  windowId: number;
}): Promise<"on-web" | InstrumentSignInResult["outcome"]> {
  const authServerPort = getAuthServerPort();
  if (authServerPort === null) {
    signIns.supersede();
    throw new Error("Auth server port is not set");
  }

  const codeVerifier = randomBytes(32).toString("base64url");
  let wait: number | undefined;
  const signIn = signIns.start(async ({ received, state }) => {
    const url = new URL(`${platformApiBaseUrl()}/auth-desktop/start`);
    url.searchParams.set("callback_version", "2");
    url.searchParams.set("port", String(authServerPort));
    url.searchParams.set("state", state);
    url.searchParams.set(
      "code_challenge",
      createHash("sha256").update(codeVerifier).digest("base64url"),
    );
    rememberSignInLink("instrument", url.toString());
    const openPage = () => openExternal(url.toString());
    wait = waitOnGoogle({ openAgain: openPage, place, purpose, windowId }).id;
    await openPage();

    const params = await received;
    if (!params) {
      return { outcome: "canceled" };
    }
    const ended = params.get("error");
    if (ended === "access_denied") {
      return { outcome: "declined" };
    }
    // Better Auth's code when the account could not be created, which the
    // API answers for an address outside the domains open for sign-up.
    if (ended === "unable_to_create_user") {
      return { outcome: "sign-up-refused" };
    }
    const token = params.get("token");
    let email: string;
    let next: string | undefined;
    try {
      if (token === null) {
        throw new Error(`Sign-in ended with ${ended ?? "no token"}`);
      }
      const signedIn = await exchangeDesktopSignIn({ codeVerifier, token });
      setSessionToken(platformApiOrigin(), signedIn.token);
      const name = signedIn.user.name?.split(" ")[0];
      claimedInvite = signedIn.invite && {
        ...signedIn.invite,
        ...(name && { name }),
      };
      email = signedIn.user.email;
      next =
        purpose === "models"
          ? continueOnWebsite(signedIn.next, authServerPort)
          : undefined;
    } catch (error) {
      throw new Error("Login failed", { cause: error });
    }
    // Instrument's models become the default only when nothing is chosen:
    // someone who came in on a plan or a key keeps the model they picked.
    void setDefaultModel({ replacing: "nothing" });
    // A chat that asked for an image nothing else could make goes on with it.
    postToHost({ forImage, type: "accountSignedIn" });
    return { email, ...(next && { next }), outcome: "signed-in" };
  });
  let isOnWeb = false;
  try {
    const result = await signIn;
    isOnWeb = result.outcome === "signed-in" && result.next !== undefined;
    return isOnWeb ? "on-web" : result.outcome;
  } finally {
    if (wait !== undefined) {
      googleAnswered(wait, { on: isOnWeb });
    }
  }
}

/**
 * `next` with this app's loopback port added, when it is a page on the
 * website this build talks to: the same host family as the platform API
 * (instrument.work or the earlier domain, and their subdomains, or a local
 * API's localhost).
 * Anything else is dropped, so the sign-in ends on the app's own page.
 */
export function continueOnWebsite(next: string | undefined, port: number) {
  if (!next || !URL.canParse(next)) {
    return undefined;
  }
  const url = new URL(next);
  const api = new URL(platformApiBaseUrl()).hostname;
  const isLocal = (host: string) =>
    host === "localhost" || host === "127.0.0.1";
  const allowed = isLocal(api)
    ? isLocal(url.hostname)
    : url.protocol === "https:" &&
      [APP_DOMAIN, LEGACY_APP_DOMAIN].some(
        (domain) =>
          url.hostname === domain || url.hostname.endsWith(`.${domain}`),
      );
  if (!allowed) {
    return undefined;
  }
  url.searchParams.set("port", String(port));
  return url.toString();
}

/**
 * The person gave up, in the window `windowId`, on what it waits on the
 * browser for. A sign-in already made is kept.
 */
export function cancelSignInSocial(windowId: number) {
  if (closeWebsiteWait(windowId) === "google") {
    signIns.supersede();
  }
}

/**
 * End the platform session a bearer token belongs to, on the server at
 * `baseUrl` (the one this process talks to unless named). Reported rather
 * than thrown when the platform refuses, since every caller goes on to drop
 * the token either way.
 */
export async function revokeSession(
  token: string,
  baseUrl = platformApiBaseUrl(),
) {
  const response = await authClientFor(baseUrl).signOut({
    fetchOptions: {
      headers: {
        authorization: `Bearer ${token}`,
      },
      // A server that no longer answers (a typed-in one off the network)
      // must not hold up sign-out or a workspace's deletion.
      signal: AbortSignal.timeout(10_000),
    },
  });
  if (response.error) {
    captureServerException(
      new Error("Logout failed", { cause: response.error }),
      { area: "auth" },
    );
  }
  return response;
}

/**
 * Whether a workspace other than this one holds the same session on this
 * server, as one made with the sign-in copied does: ending it on the server
 * would sign that workspace out too.
 */
async function sessionHeldElsewhere(token: string): Promise<boolean> {
  // `INSTRUMENT_SHARED_SESSION`, read in development builds only: an instance
  // studio-drive started on application data of its own with the
  // developer's sign-in copied in, which no registry here names.
  if (process.env.INSTRUMENT_SHARED_SESSION === "true" && !app.isPackaged) {
    return true;
  }
  const userDataDir = getUserDataDir();
  const origin = platformApiOrigin();
  const held = await Promise.all(
    listWorkspaces({ resolved: getResolvedWorkspace(), userDataDir })
      .filter((listing) => !listing.isResolved)
      .map((listing) => readBearerTokensIn(keysDirOf(userDataDir, listing))),
  );
  return held.some((tokens) => tokens[origin] === token);
}

export async function signOut() {
  const token = getToken();
  // A session another workspace shares stays alive for it; this workspace
  // only forgets it.
  if (token && !(await sessionHeldElsewhere(token))) {
    await revokeSession(token);
  }
  // This server's sign-in alone: another server's is kept for when the app
  // is pointed back at it.
  forgetSessionToken(platformApiOrigin());
  void setDefaultModel({ replacing: "ours" });
}
