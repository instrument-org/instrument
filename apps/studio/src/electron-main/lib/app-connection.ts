import {
  type AppConnection,
  type AppEvent,
  type SignInCookieSite,
  type SignInEnd,
} from "@instrument-org/workspace/electron";
import { dropSignInCookies } from "@/electron-main/browser-view/sign-in-cookies";
import { hostClient } from "@/electron-main/lib/workspace-host-client";
import { z } from "zod";

/** Where an app stands, as the Apps screen draws it. */
export const AppStatusSchema = z.enum([
  "connected",
  "declined",
  "failed",
  "needs-approval",
  "needs-key",
  "needs-sign-in",
  "needs-steps",
  // A manifest the agent edited since the connection passed.
  "stale",
  "untested",
]);

type AppStatus = z.output<typeof AppStatusSchema>;

/**
 * Where an app stands, from its connection record and the manifest as it is
 * now: a connection that passed on another manifest is stale.
 */
export function statusOf(
  connection: AppConnection | undefined,
  manifestHash: string,
): AppStatus {
  if (connection === undefined) {
    return "untested";
  }
  if (connection.status !== "connected") {
    return connection.status;
  }
  return connection.manifestHash === manifestHash ? "connected" : "stale";
}

/** Where a connection moved, with what the record keeps about the move. */
export type ConnectionOutcome =
  /**
   * The user signed in on a web app's own site, on the manifest as it
   * stands, with the other sites the sign-in left cookies on, if any.
   */
  | {
      manifestHash: string;
      signInCookieSites?: SignInCookieSite[];
      status: "connected";
    }
  /** "Not now", on the card or the provider's page. */
  | { status: "declined" }
  /** A sign-in that could not start or finish, and how it ended when that was more than an error. */
  | { ended?: SignInEnd; error: string; status: "failed" }
  /**
   * The user allowed a local server to run, pinned to the manifest they saw:
   * about to be tested, or still waiting on the steps that come first.
   */
  | { approvedManifestHash: string; status: "needs-approval" | "needs-steps" }
  /**
   * The server refused the key or sign-in the app holds, the key is gone, or
   * the user stopped a sign-in, which has no error to keep.
   */
  | { error?: string; status: "needs-key" | "needs-sign-in" };

/**
 * Record where an app's connection moved and say so, as one step: every list
 * of apps reads again, and the chat hears what the user did when it was the
 * user's doing (connected, declined, or a sign-in that failed). A key or
 * sign-in the server refused is no news to the chat until someone writes.
 */
export async function settleConnection(
  slug: string,
  outcome: ConnectionOutcome,
): Promise<void> {
  switch (outcome.status) {
    case "connected": {
      await hostClient().internal.appConnections.recordConnection({
        patch: {
          // The person may have signed in as someone else this time.
          account: undefined,
          connectedAt: Date.now(),
          error: undefined,
          manifestHash: outcome.manifestHash,
          // The user's own sign-in, which stands in place of one the agent saw.
          seenSignedIn: undefined,
          site: { at: Date.now(), by: "person", state: "signed-in" },
          // Only this sign-in's: sites an earlier one named are cleared.
          signInCookieSites: outcome.signInCookieSites,
          status: "connected",
        },
        slug,
      });
      break;
    }
    case "declined": {
      dropSignInCookies(slug);
      await hostClient().internal.appConnections.recordConnection({
        patch: { status: "declined" },
        slug,
      });
      break;
    }
    default: {
      dropSignInCookies(slug);
      await hostClient().internal.appConnections.recordConnection({
        patch: outcome,
        slug,
      });
    }
  }
  const happened = eventOf(outcome);
  if (happened) {
    await hostClient().internal.appStore.appChanged({ happened, slug });
  }
}

function eventOf(
  outcome: ConnectionOutcome,
): undefined | { detail?: string; ended?: SignInEnd; event: AppEvent } {
  switch (outcome.status) {
    case "connected":
    case "declined": {
      return { event: outcome.status };
    }
    case "failed": {
      return {
        detail: outcome.error,
        ...(outcome.ended === undefined ? {} : { ended: outcome.ended }),
        event: "failed",
      };
    }
    case "needs-approval":
    case "needs-key":
    case "needs-sign-in":
    case "needs-steps": {
      return undefined;
    }
  }
}
