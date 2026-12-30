import { type AppListItem as App } from "@instrument-org/workspace/client";
import { withoutWww } from "@instrument-org/shared";
import { planOfApp } from "@/client/lib/ai-apps";
import { type RPCOutput } from "@/client/rpc/client";

/** A service the directory lists, as a window draws it (`apps.live.catalog`). */
export type CatalogEntry =
  RPCOutput["apps"]["live"]["catalog"] extends AsyncIterable<(infer Entry)[]>
    ? Entry
    : never;

/**
 * The website a press on one of the workspace's apps opens: the service's
 * signed-in web app, for an app worked on its site and for a service the
 * directory lists. None for one of the Mac's own apps, a server the
 * directory does not know, an AI whose website is not connected, which a
 * plan connected through its own sign-in leaves signed out, or an app chats
 * can't use here yet (`isUsableApp`), whose page says what it waits for; a
 * press on one of those opens its page in Instrument.
 */
export function websiteOfApp(
  app: Pick<
    App,
    | "connectedHere"
    | "connection"
    | "home"
    | "service"
    | "slug"
    | "status"
    | "type"
  >,
): string | undefined {
  if (app.type !== "web" && app.service === undefined) {
    return undefined;
  }
  if (app.status !== "connected" && planOfApp(app) !== undefined) {
    return undefined;
  }
  if (!isUsableApp(app)) {
    return undefined;
  }
  return app.home;
}

/** Whether chats can use the app here as it stands: one of its connections works, or it is a web app nobody has seen signed out (`isUncheckedWebApp`). */
export function isUsableApp(
  app: Pick<App, "connectedHere" | "connection" | "status" | "type">,
): boolean {
  return app.connectedHere || isUncheckedWebApp(app);
}

/**
 * An app with a sign-in of its own that lapsed while its site was last seen
 * signed in on this computer: chats work on the site until a chat needs what
 * only the sign-in gives, so it shows as usable, with a badge
 * (`SignInBadge`) where a press reaches the sign-in. One another of its
 * connections still reaches needs no badge.
 */
export function isUsableOnSite(
  app: Pick<App, "connectedHere" | "connection" | "status" | "type">,
): boolean {
  return (
    !app.connectedHere &&
    app.type !== "web" &&
    app.status === "needs-sign-in" &&
    app.connection?.connectedAt !== undefined &&
    app.connection.site?.state === "signed-in"
  );
}

/** The host an app's site is on, as a line names it (`slack.com`), or "the website" with none. */
export function siteHostOf(app: Pick<App, "site">): string {
  const site = app.site === undefined ? null : URL.parse(app.site);
  return site === null ? "the website" : withoutWww(site.hostname);
}

/**
 * A web app added and not yet seen signed in or out on this computer: usable
 * as far as anyone knows, since a chat that uses it looks at its site first
 * and asks for a sign-in only if it loads signed out. Its rows and its chip
 * show it as added, not as waiting. `connectedAt` tells a sign-in that lapsed
 * from one never made.
 */
export function isUncheckedWebApp(
  app: Pick<App, "connection" | "status" | "type">,
): boolean {
  return (
    app.type === "web" &&
    (app.status === "untested" ||
      (app.status === "needs-sign-in" &&
        app.connection?.connectedAt === undefined &&
        app.connection?.site === undefined))
  );
}

/**
 * The website a press on a service of the directory opens, for one not set
 * up here: its web app. None for a service the directory names no web app
 * for, one of the Mac's own apps, or an AI, whose website is not connected
 * when it is not set up.
 */
export function websiteOfService(
  entry: Pick<CatalogEntry, "home" | "slug"> &
    Partial<Pick<CatalogEntry, "family" | "interfaces">>,
): string | undefined {
  const isMacApp =
    entry.family === "apple" &&
    entry.interfaces?.some((way) => way.format === "mac-app") === true;
  if (isMacApp || planOfApp(entry) !== undefined) {
    return undefined;
  }
  return entry.home;
}

/** The system whose settings a service changes, for the entry that is the settings of the computer the app is on. */
export function computerSettingsPlatform(
  entry: Partial<Pick<CatalogEntry, "interfaces">>,
): "darwin" | "win32" | undefined {
  return entry.interfaces?.find((way) => way.format === "computer-settings")
    ?.platform;
}
