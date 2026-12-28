import {
  isSignInStep,
  recencyOf,
} from "@/electron-main/browser-view/history-start-pages";
import { getHistoryStore } from "@/electron-main/browser-view/history-store";
import { logger } from "@/electron-main/lib/electron-logger";
import { publisher } from "@/electron-main/rpc/publisher";
import { keepAppUse, readAppUse } from "@/electron-main/stores/workspace/state";
import { appsOfPage } from "@/shared/app-visits";
import {
  appHomeFor,
  appSiteFor,
  appUseInChats,
  type ChatAppUse,
  getAppCatalog,
  type listApps,
} from "@instrument-org/workspace/electron";

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 30;
/** The days an app has to be used on to be placed by use. */
const LEAST_DAYS = 2;
/** What a day counts for when only chats used the app, beside a day the person opened it. */
const CHAT_DAY = 0.5;

/** The directory's AIs, which a person has by a plan alone (`useOwnApps`). */
const PLAN_SERVICES = new Set(["chatgpt", "claude", "grok"]);

type ReadApps = typeof listApps;

type UsedApp = { name: string; sites: readonly string[]; slug: string };

/**
 * How much each app was used, by slug: the days of the last thirty it was
 * used on, recent ones weighing more, as Frequently visited ranks a site
 * (`recencyOf`). A day the person opened a page on its site counts in full,
 * and one only a chat used it on (a call that went through, or its browser
 * on the site) counts half. Today is left out, so the order holds all day.
 * An app used on fewer than two days has no score.
 */
export function scoreAppUse({
  apps,
  chats,
  now,
  visits,
}: {
  apps: readonly UsedApp[];
  chats: readonly ChatAppUse[];
  now: number;
  /** The person's own pages. */
  visits: readonly { at: number; url: string }[];
}): Record<string, number> {
  const today = dayOf(now);
  const days = new Map<string, Map<string, number>>();
  const count = (slug: string, at: number, weight: number) => {
    const day = dayOf(at);
    if (day >= today) {
      return;
    }
    const used = days.get(slug) ?? new Map<string, number>();
    used.set(day, Math.max(used.get(day) ?? 0, weight));
    days.set(slug, used);
  };
  for (const { at, url } of visits) {
    const address = URL.parse(url);
    if (address && !isSignInStep(address)) {
      for (const { slug } of appsOfPage(url, apps)) {
        count(slug, at, 1);
      }
    }
  }
  for (const use of chats) {
    const slugs =
      "app" in use
        ? [use.app]
        : appsOfPage(`https://${use.host}/`, apps).map(({ slug }) => slug);
    for (const slug of slugs) {
      count(slug, use.at, CHAT_DAY);
    }
  }
  return Object.fromEntries(
    apps.flatMap(({ slug }) => {
      const used = days.get(slug);
      return used === undefined || used.size < LEAST_DAYS
        ? []
        : [
            [
              slug,
              [...used].reduce(
                (sum, [day, weight]) => sum + weight * recencyOf(day, now),
                0,
              ),
            ],
          ];
    }),
  );
}

/**
 * How much each app is used (`scoreAppUse`), worked out once a day in the
 * background and kept across launches, so an app's place in a list holds
 * through the day. The last answer stands until the day's is in. `readApps`
 * reads the workspace's apps.
 */
export function appUse(readApps: ReadApps): Record<string, number> {
  const kept = readAppUse();
  if (kept?.day !== dayOf(Date.now())) {
    void workOutAppUse(readApps);
  }
  return kept?.scores ?? {};
}

let underWay: Promise<void> | undefined;
let tomorrow: ReturnType<typeof setTimeout> | undefined;
let followsRemovals = false;

/** Works out the day's use again, one time at once. */
function workOutAppUse(readApps: ReadApps): Promise<void> {
  followRemovals(readApps);
  underWay ??= (async () => {
    try {
      const now = Date.now();
      const since = now - WINDOW_DAYS * DAY_MS;
      const chats = await appUseInChats(since);
      const scores = scoreAppUse({
        apps: await usedApps(readApps),
        chats,
        now,
        visits: getHistoryStore().personVisitDays(since, {
          countsAppHome: true,
        }),
      });
      keepAppUse({ day: dayOf(now), scores });
      publisher.publish("apps.use-updated", null);
    } catch (error) {
      logger.error("Couldn't work out how much each app is used", error);
    } finally {
      underWay = undefined;
      againTomorrow(readApps);
    }
  })();
  return underWay;
}

/** Works it out again when the person takes pages off their history, so what they cleared stops counting. */
function followRemovals(readApps: ReadApps): void {
  if (followsRemovals) {
    return;
  }
  followsRemovals = true;
  getHistoryStore().changes.subscribe("removed", () => {
    // One under way may have read the pages before they went.
    void (underWay ?? Promise.resolve()).then(() => workOutAppUse(readApps));
  });
}

/** Works it out again as the next day begins, for an app left running. */
function againTomorrow(readApps: ReadApps): void {
  clearTimeout(tomorrow);
  const next = new Date();
  next.setHours(24, 0, 5, 0);
  tomorrow = setTimeout(() => {
    void workOutAppUse(readApps);
  }, next.getTime() - Date.now());
  tomorrow.unref();
}

/** The workspace's apps and the AIs a plan stands for, by the sites their pages are on; one that runs on this computer has none. */
async function usedApps(readApps: ReadApps): Promise<UsedApp[]> {
  const { apps } = await readApps();
  const own = apps.map(({ manifest, name, slug }) => ({
    name,
    sites:
      manifest.type === "mcp-local"
        ? []
        : [appSiteFor(slug, manifest), appHomeFor(slug, manifest)].filter(
            (site) => site !== undefined,
          ),
    slug,
  }));
  const plans = getAppCatalog().flatMap(({ domain, home, name, slug }) =>
    PLAN_SERVICES.has(slug) && !own.some((app) => app.slug === slug)
      ? [
          {
            name,
            sites: [`https://${domain}`, ...(home === undefined ? [] : [home])],
            slug,
          },
        ]
      : [],
  );
  return [...own, ...plans];
}

/** The local calendar day of a time, which sorts as text: `2026-12-26`. */
function dayOf(at: number): string {
  const date = new Date(at);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}
