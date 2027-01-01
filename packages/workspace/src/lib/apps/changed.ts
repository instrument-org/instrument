import { type WorkspaceAppsConfig } from "../../types";
import { publisher } from "../../rpc/publisher";
import { recordAction } from "../actions/log";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { accountHere, accountLabel } from "./account";
import { type SignInEnd } from "./connection";
import { serviceNamesAccount } from "./manifest";
import { catalogEntryForApp } from "./catalog";
import { otherAppsOfService, unnamedToAsk } from "./service-siblings";
import { loadApp } from "./store";
import { signsInDirectly, webInsteadUrl } from "./site";

type AppEventPayload = Omit<
  SessionMessageDataPart.AppEventDataPart["events"][number],
  "event"
> & { event: AppEvent; macosRefused?: true };

/** What the user did to an app outside the conversation, which the chat is told. */
export type AppEvent =
  | "connected"
  | "declined"
  | "disconnected"
  | "failed"
  | "removed";

/**
 * Says an app changed: its setup, its connection, its key. Every list of
 * apps reads again (`app.updated`). For what the user did, `appChanged`
 * says this and tells the chat.
 */
export function appListChanged(): void {
  publisher.publish("app.updated", null);
}

/**
 * Says what the user did to an app: every list of apps reads again
 * (`appListChanged`), and the chat hears it under the app's own name
 * (`app.event`), so the two can never be published apart. The name is read
 * before anything is said, so call this before an app's folder goes to the
 * trash.
 */
export async function appChanged(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: string,
  happened: Happened,
): Promise<void> {
  appListChanged();
  const event = await appEventOf(apps, slug, happened);
  publisher.publish("app.event", event);
  // The person signed in to a plan, or let a key go further, and not to the app.
  const did =
    happened.plan === undefined && happened.hosts === undefined
      ? PERSON_DID[happened.event]
      : undefined;
  if (did) {
    recordAction({ did, kind: "app", name: event.name, slug: event.slug });
  }
}

/**
 * What the action log says the person did, for the events that are a
 * sign-in of theirs going through or failing. A disconnect is recorded
 * where the person asks for one, since the agent can disconnect an app too.
 */
const PERSON_DID: Partial<Record<AppEvent, "sign-in failed" | "signed in">> = {
  connected: "signed in",
  failed: "sign-in failed",
};

type Happened = {
  detail?: string;
  /** For a failed sign-in, how it ended, when that was more than an error. */
  ended?: SignInEnd;
  event: AppEvent;
  /** That what was allowed or turned down is the app's saved key going to these further addresses, not the app. */
  hosts?: string[];
  /** For a failure, that macOS refused it, which only the person can change. */
  macosRefused?: true;
  /** For an X app, that what connected or was turned down is the Grok plan its search runs on, not its site. */
  plan?: "grok";
};

/** What the chat is told of something the user did to an app, in the app's own name and account. */
export async function appEventOf(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: string,
  happened: Happened,
): Promise<AppEventPayload> {
  const loaded = await loadApp(slug);
  const app = loaded.isOk() ? loaded.value : undefined;
  if (happened.hosts !== undefined) {
    return {
      event: happened.event,
      hosts: happened.hosts,
      name: app?.name ?? slug,
      slug,
    };
  }
  const manifest = app?.manifest;
  const recorded =
    manifest === undefined ? undefined : await apps.connections.get(slug);
  const connection = happened.event === "connected" ? recorded : undefined;
  // A connected app is told as whom it is signed in, any other by the name
  // it goes by.
  const account =
    app === undefined
      ? undefined
      : happened.event === "connected"
        ? accountHere(app, connection)
        : accountLabel(app, recorded);
  const signedInFrom =
    manifest !== undefined && signsInDirectly(manifest)
      ? connection?.signedInFrom
      : undefined;
  const cookieSites = connection?.signInCookieSites ?? [];
  const service =
    happened.event === "connected" && manifest !== undefined
      ? catalogEntryForApp(slug, manifest)?.slug
      : undefined;
  const unnamedSiblings =
    service === undefined
      ? []
      : await unnamedToAsk(apps, await otherAppsOfService(slug, service));
  return {
    ...(account === undefined ? {} : { account }),
    ...(manifest?.type === "api" ? { api: true as const } : {}),
    ...(happened.detail === undefined ? {} : { detail: happened.detail }),
    event: happened.event,
    ...(connection?.insteadOfKey && { insteadOfKey: true as const }),
    ...(happened.macosRefused && { macosRefused: true as const }),
    name: app?.name ?? slug,
    ...(happened.event === "connected" &&
    manifest !== undefined &&
    manifest.type !== "web" &&
    !serviceNamesAccount(manifest)
      ? { noAccount: true as const }
      : {}),
    ...(happened.plan === undefined ? {} : { plan: happened.plan }),
    ...(signedInFrom === undefined ? {} : { signedInFrom }),
    ...(cookieSites.length === 0 ? {} : { signInCookieSites: cookieSites }),
    slug,
    ...(unnamedSiblings.length === 0 ? {} : { unnamedSiblings }),
    // A web app is worked on its own site, which the chat is told.
    ...(manifest?.type === "web" ? { web: manifest.url } : {}),
    // A sign-in of the app's own that did not connect leaves the service's
    // site, where the chat is told to go next.
    ...(happened.event === "failed" &&
    manifest !== undefined &&
    signsInDirectly(manifest)
      ? {
          signIn: {
            ended: happened.ended ?? "failed",
            ...withWeb(webInsteadUrl(slug, manifest)),
          },
        }
      : {}),
  };
}

function withWeb(web: string | undefined): { web?: string } {
  return web === undefined ? {} : { web };
}
