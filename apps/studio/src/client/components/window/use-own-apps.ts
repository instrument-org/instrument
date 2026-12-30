import { rpcClient } from "@/client/rpc/client";
import { useConnectedPlans } from "@/client/hooks/use-connected-plans";
import { planOfApp } from "@/client/lib/ai-apps";
import { useQuery } from "@tanstack/react-query";

import { byUse } from "@instrument-org/shared/app-order";
import { type AccountFace } from "./account-mark";
import { websiteOfApp, websiteOfService } from "./app-website";
import { useAppsBySlug } from "./apps-by-slug";
import { pickedToSetUp } from "./ready-to-set-up";

/** An app the workspace has, by the sites its pages are on. */
interface SiteApp {
  /** The account's mark, where its icon wears one. */
  face?: AccountFace | undefined;
  icon?: string | undefined;
  name: string;
  site: string | undefined;
  /** The addresses its pages are on: its own site and its signed-in web app. */
  sites: readonly string[];
  slug: string;
}

/**
 * The apps a person set up, as rows and chips name them: what the workspace
 * lists, less what they said no to and what never connected, and an AI whose
 * plan is connected, most used first (`byUse`). One that runs on this
 * computer has no site of its own.
 */
export function useOwnApps() {
  const apps = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const catalog = useQuery(
    rpcClient.apps.live.catalogMarks.experimental_liveOptions(),
  );
  const bySlug = useAppsBySlug();
  const plans = useConnectedPlans();
  const listed = (apps.data?.apps ?? []).filter(
    (app) =>
      (app.connectedHere || app.status !== "declined") &&
      app.neverConnected !== true,
  );
  const plansOnly = (catalog.data ?? []).filter((entry) => {
    const plan = planOfApp(entry);
    return (
      plan !== undefined &&
      plans?.[plan] === true &&
      !listed.some((app) => (app.service ?? app.slug) === entry.slug)
    );
  });
  const own = (slug: string, isLocal: boolean): SiteApp => {
    const drawn = bySlug.get(slug);
    return {
      face: drawn?.face,
      icon: drawn?.icon,
      name: drawn?.title ?? drawn?.name ?? slug,
      site: drawn?.site,
      sites: isLocal
        ? []
        : [drawn?.site, drawn?.home].filter((site) => site !== undefined),
      slug,
    };
  };
  return byUse(apps.data?.use, [
    ...listed.map((app) => ({
      ...own(app.slug, app.type === "mcp-local"),
      /** Where picking it goes when it has a website (`websiteOfApp`); its page in Instrument otherwise. */
      opensAt: websiteOfApp(app),
      /** The app's own record, which its menu checks, names and removes. */
      record: app,
    })),
    ...plansOnly.map((entry) => ({
      ...own(entry.slug, false),
      opensAt: websiteOfService(entry),
      record: undefined,
    })),
  ]);
}

/**
 * The services picked in setup that the workspace has no app for yet
 * (`pickedToSetUp`), named and drawn as the directory has them. The same
 * rule the Apps page's Ready to set up follows, so the two agree.
 */
export function usePickedToSetUp() {
  const apps = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const catalog = useQuery(
    rpcClient.apps.live.catalogMarks.experimental_liveOptions(),
  );
  return pickedToSetUp({
    apps: apps.data?.apps ?? [],
    listed: catalog.data ?? [],
    toSetUp: apps.data?.toSetUp ?? [],
  });
}
