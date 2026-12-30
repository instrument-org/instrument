import { type WorkspaceAppsConfig } from "../../types";
import { type AppEvent, appChanged } from "./changed";
import { type SignInCookieSite } from "../../schemas/session/message-data-part";
import { type ChatId } from "../../schemas/chat-id";
import { waitInChat } from "../chat/asks";
import { recordConnection, recordSiteSeen } from "./connection";
import { type AppInfo } from "./store";

/** Where a connection moved, with what the record keeps about the move. */
type ConnectionOutcome =
  /**
   * The user signed in on a web app's own site, on the manifest as it
   * stands, with the other sites the sign-in left cookies on, if any.
   * `looksSignedIn` when the site's page showed it and nobody said so.
   */
  | {
      looksSignedIn?: true;
      manifestHash: string;
      signInCookieSites?: SignInCookieSite[];
      status: "connected";
    }
  /** "Not now", on the card or the provider's page. */
  | { status: "declined" }
  /** A server that could not be allowed to run. */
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
      looksSignedIn: outcome.looksSignedIn,
      manifestHash: outcome.manifestHash,
      // The user's own sign-in, which stands in place of one the agent saw.
      seenSignedIn: undefined,
      site: {
        at,
        by: outcome.looksSignedIn ? "chat" : "person",
        state: "signed-in",
      },
      // Only this sign-in's: sites an earlier one named are cleared.
      signInCookieSites: outcome.signInCookieSites,
      status: "connected",
    });
  } else {
    await recordConnection(apps, slug, outcome);
  }
  const happened = eventOf(outcome);
  if (happened) {
    await appChanged(apps, slug, happened);
  }
}

function eventOf(
  outcome: ConnectionOutcome,
): undefined | { detail?: string; event: AppEvent } {
  switch (outcome.status) {
    case "connected":
    case "declined": {
      return { event: outcome.status };
    }
    case "failed": {
      return { detail: outcome.error, event: "failed" };
    }
    case "needs-approval":
    case "needs-steps": {
      return undefined;
    }
  }
}

/**
 * "Done signing in" on an app's site, on the user's word, or for a web app a
 * chat's card asks for, on how its page looks (`looksSignedIn`): nothing here
 * can see a session in the browser. For a web app it is the whole of the
 * connection, pinned to the manifest as it stands, so a site the
 * agent moves the app to later asks again; the chat is woken the way a
 * finished sign-in wakes it, with the other sites the sign-in left cookies
 * on (`cookieSites`). For an app that connects directly it is only its site,
 * seen signed in by the person on this computer, and its connection stays as
 * it is.
 */
export async function signedInOnSite(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  { manifest, manifestHash, slug }: AppInfo,
  {
    chatId,
    cookieSites,
    looksSignedIn,
  }: {
    /** The chat whose card this was answered on, which hears the answer. */
    chatId?: ChatId;
    cookieSites: SignInCookieSite[];
    /** Set when the site's page showed the sign-in and nobody said so. */
    looksSignedIn?: true;
  },
): Promise<void> {
  if (manifest.type !== "web") {
    await recordSiteSeen(apps, slug, {
      by: "person",
      manifest,
      manifestHash,
      state: "signed-in",
    });
    return;
  }
  if (chatId !== undefined) {
    await waitInChat(apps, slug, chatId);
  }
  await settleConnection(apps, slug, {
    ...(looksSignedIn && { looksSignedIn }),
    manifestHash,
    ...(cookieSites.length === 0 ? {} : { signInCookieSites: cookieSites }),
    status: "connected",
  });
}
