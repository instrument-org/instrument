import { type PlanProvider } from "@/client/hooks/use-connected-plans";
import { planOfApp } from "@/client/lib/ai-apps";
import { type RPCOutput } from "@/client/rpc/client";

type App = RPCOutput["apps"]["list"]["apps"][number];
type CatalogEntry = RPCOutput["apps"]["catalogByMeaning"][number];
type Plans = Record<PlanProvider, boolean> | undefined;

/**
 * Whether an AI's page is where a press on it goes: its plan is not
 * connected here, and connecting the plan is what its page offers.
 */
function setsUpPlan(
  app: { service?: string | undefined; slug: string },
  plans: Plans,
) {
  const plan = planOfApp(app);
  return plan !== undefined && plans?.[plan] !== true;
}

/**
 * The website a press on one of the workspace's apps opens: the service's
 * signed-in web app, for an app worked on its site and for a service the
 * directory lists. None for one of the Mac's own apps, a server the
 * directory does not know, or an AI not connected whose plan is not either;
 * a press on one of those opens its page in Instrument.
 */
export function websiteOfApp(
  app: Pick<App, "home" | "service" | "slug" | "status" | "type">,
  plans: Plans,
): string | undefined {
  if (app.type !== "web" && app.service === undefined) {
    return undefined;
  }
  if (app.status !== "connected" && setsUpPlan(app, plans)) {
    return undefined;
  }
  return app.home;
}

/**
 * The website a press on a service of the directory opens, for one not set
 * up here: its web app, or its front page. None for one of the Mac's own
 * apps or an AI whose plan is not connected.
 */
export function websiteOfService(
  entry: Pick<CatalogEntry, "domain" | "home" | "slug"> &
    Partial<Pick<CatalogEntry, "family" | "interfaces">>,
  plans: Plans,
): string | undefined {
  const isMacApp =
    entry.family === "apple" &&
    entry.interfaces?.some((way) => way.format === "mac-app") === true;
  if (isMacApp || setsUpPlan(entry, plans)) {
    return undefined;
  }
  return entry.home ?? `https://${entry.domain}`;
}
