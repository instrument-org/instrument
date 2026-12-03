import { planOfApp } from "@/client/lib/ai-apps";
import { type RPCOutput } from "@/client/rpc/client";

type App = RPCOutput["apps"]["list"]["apps"][number];
type CatalogEntry = RPCOutput["apps"]["catalogByMeaning"][number];

/**
 * The website a press on one of the workspace's apps opens: the service's
 * signed-in web app, for an app worked on its site and for a service the
 * directory lists. None for one of the Mac's own apps, a server the
 * directory does not know, or an AI whose website is not connected, which a
 * plan connected through its own sign-in leaves signed out; a press on one
 * of those opens its page in Instrument.
 */
export function websiteOfApp(
  app: Pick<App, "home" | "service" | "slug" | "status" | "type">,
): string | undefined {
  if (app.type !== "web" && app.service === undefined) {
    return undefined;
  }
  if (app.status !== "connected" && planOfApp(app) !== undefined) {
    return undefined;
  }
  return app.home;
}

/**
 * The website a press on a service of the directory opens, for one not set
 * up here: its web app, or its front page. None for one of the Mac's own
 * apps or an AI, whose website is not connected when it is not set up.
 */
export function websiteOfService(
  entry: Pick<CatalogEntry, "domain" | "home" | "slug"> &
    Partial<Pick<CatalogEntry, "family" | "interfaces">>,
): string | undefined {
  const isMacApp =
    entry.family === "apple" &&
    entry.interfaces?.some((way) => way.format === "mac-app") === true;
  if (isMacApp || planOfApp(entry) !== undefined) {
    return undefined;
  }
  return entry.home ?? `https://${entry.domain}`;
}
