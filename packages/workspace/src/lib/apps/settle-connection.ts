import { type WorkspaceAppsConfig } from "../../types";
import { type AppEvent, appChanged } from "./changed";
import { type SignInCookieSite } from "../../schemas/session/message-data-part";
import { type ChatId } from "../../schemas/chat-id";
import { waitInChat } from "../chat/asks";
import { recordConnection, recordSiteSeen } from "./connection";
import { endPendingSignIn } from "./pending-sign-ins";
import { manifestHash } from "./manifest";
import { moveToSite, siteInsteadOfKey } from "./set-up";
import { type AppInfo } from "./store";

/** Where a connection moved, with what the record keeps about the move. */
type ConnectionOutcome =
  /**
   * The user signed in on a web app's own site, on the manifest as it
   * stands, with the other sites the sign-in left cookies on, if any, and
   * whether they did in place of giving a key.
   */
  | {
      insteadOfKey?: true;
      manifestHash: string;
      signInCookieSites?: SignInCookieSite[];
      status: "connected";
    }
  /** "Not now", on the card or the provider's page. */
  | { status: "declined" }
  /** One of the Mac's own apps that macOS kept Instrument out of, which wakes no chat. */
  | { error: string; status: "failed" }
  /**
   * The user allowed a local server to run, pinned to the manifest they saw:
   * about to be tested, or still waiting on the steps that come first.
   */
  | { approvedManifestHash: string; status: "needs-approval" | "needs-steps" };

/**
 * Records where an app's connection moved and says so, as one step: every
 * list of apps reads again, and the chat hears what the user did when it was
 * the user's doing (connected, declined, or a server refused).
 */
export async function settleConnection(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: string,
  outcome: ConnectionOutcome,
): Promise<void> {
  if (outcome.status === "connected") {
    const at = Date.now();
    await recordConnection(apps, slug, {
      // The person may have signed in as someone else this time.
      account: undefined,
      connectedAt: at,
      error: undefined,
      insteadOfKey: outcome.insteadOfKey,
      manifestHash: outcome.manifestHash,
      // The user's own sign-in, which stands in place of one the agent saw.
      seenSignedIn: undefined,
      site: { at, by: "person", state: "signed-in" },
      // Only this sign-in's: sites an earlier one named are cleared.
      signInCookieSites: outcome.signInCookieSites,
      status: "connected",
    });
  } else {
    if (outcome.status === "declined") {
      // Its sign-in would lapse later and ask again over the Not now.
      endPendingSignIn(slug);
    }
    await recordConnection(apps, slug, outcome);
  }
  const happened = eventOf(outcome);
  if (happened) {
    await appChanged(apps, slug, happened);
  }
}

function eventOf(
  outcome: ConnectionOutcome,
): undefined | { detail?: string; event: AppEvent; macosRefused?: true } {
  switch (outcome.status) {
    case "connected":
    case "declined": {
      return { event: outcome.status };
    }
    case "failed": {
      return { detail: outcome.error, event: "failed", macosRefused: true };
    }
    case "needs-approval":
    case "needs-steps": {
      return undefined;
    }
  }
}

/**
 * "Done" on an app's site: the user's word is all there is, since
 * nothing here can see a session in the browser. For a web app it is the
 * whole of the connection, pinned to the manifest as it stands, so a site the
 * agent moves the app to later asks again; the chat is woken the way a
 * finished sign-in wakes it, with the other sites the sign-in left cookies
 * on (`cookieSites`). An app that waited on a key for which its site stands
 * in (`siteInsteadOfKey`) becomes a web app now, so the key could still be
 * given until the person was done. For any other app that connects directly it
 * is only its site, seen signed in by the person on this computer, and its
 * connection stays as it is.
 */
export async function signedInOnSite(
  apps: WorkspaceAppsConfig,
  app: AppInfo,
  {
    chatId,
    cookieSites,
  }: {
    /** The chat whose card this was answered on, which hears the answer. */
    chatId?: ChatId;
    cookieSites: SignInCookieSite[];
  },
): Promise<void> {
  const { manifest, slug } = app;
  const site = await siteInsteadOfKey(apps, app);
  if (manifest.type !== "web" && site === undefined) {
    await recordSiteSeen(apps, slug, {
      by: "person",
      manifest,
      manifestHash: app.manifestHash,
      state: "signed-in",
    });
    return;
  }
  if (chatId !== undefined) {
    await waitInChat(apps, slug, chatId);
  }
  if (site !== undefined) {
    await moveToSite(apps, app, site);
  }
  await settleConnection(apps, slug, {
    ...(site !== undefined && { insteadOfKey: true as const }),
    manifestHash: manifestHash(site ?? manifest),
    ...(cookieSites.length === 0 ? {} : { signInCookieSites: cookieSites }),
    status: "connected",
  });
}
