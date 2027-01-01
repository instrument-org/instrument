import { type AppListItem as App } from "@instrument-org/workspace/client";
import { openEditAccount } from "@/client/atoms/edit-account-modal";
import { Button } from "@/client/components/ui/button";
import { InstrumentGlyph } from "@/client/components/wordmark";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import {
  type ChatId,
  onSameSite,
  SITE_SIGN_IN_WORDS,
} from "@instrument-org/workspace/client";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { BAR_MOTION } from "@/client/lib/motion";
import { usePageHeldThroughFold } from "@/client/lib/page-height-hold";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { isChatTab } from "@/shared/window/tab-model";
import { type WindowTab } from "@/shared/window/window-tab";
import { useContext, useEffect, useEffectEvent } from "react";

import { accountOffer, useAppsBySlug } from "./apps-by-slug";
import { isKeyed } from "./app-connection-words";
import { WindowContext } from "./context";
import { PageStrip } from "./page-strip";
import { useWindowTabs } from "./window-tabs";

/** How long the bar over a sign-in page says the app connected before it goes. */
const CONNECTED_FOR_MS = 4000;
/** As long where the bar has a button to reach for, as a toast with one stays. */
const CONNECTED_WITH_ACTION_MS = 8000;

type SiteSignIn = NonNullable<WindowTab["signIn"]> & { tab: string };

/**
 * The sign-ins on an app's own site still waited on, by slug: the tab the
 * sign-in is in (`WindowTab.signIn`), the chat that asked, and when the
 * app's connection record was last written as the site opened. Read from
 * the tabs, which are kept across launches, so a card or a page that redraws
 * still knows its site is open, a tab that comes back has its bar, and only
 * that tab draws it.
 */
export function useSiteSignIns(): ReadonlyMap<string, SiteSignIn> {
  return new Map(
    useWindowTabs().allTabs.flatMap((tab) =>
      tab.kind === "page" && tab.signIn !== undefined
        ? [[tab.signIn.slug, { ...tab.signIn, tab: tab.id }] as const]
        : [],
    ),
  );
}

function useApp(slug: string | undefined) {
  const apps = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  return slug === undefined
    ? undefined
    : apps.data?.apps.find((app) => app.slug === slug);
}

/**
 * Whether the app is a new account of a service another account is already
 * here for. A tab on the site is likely signed in as that one, so the new
 * one signs in on its own sign-in page, never in such a tab.
 */
function useAddsAccount(app: App | undefined): boolean {
  const apps = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  return (
    app?.service !== undefined &&
    app.neverConnected === true &&
    (apps.data?.apps.some(
      (each) =>
        each.slug !== app.slug &&
        each.service === app.service &&
        each.neverConnected !== true,
    ) ??
      false)
  );
}

/**
 * Whether a sign-in on an app's site, opened when its connection record was
 * written at `from`, has ended signed in: a web app connected, or any other
 * app's site seen signed in since, whatever its direct connection.
 */
function signedInOnSite(app: App, from: number | undefined): boolean {
  if (app.type === "web") {
    return app.status === "connected";
  }
  const site = app.connection?.site;
  return site?.state === "signed-in" && site.at > (from ?? 0);
}

/** Says an app's sign-in on its site is done, on behalf of the chat that asked. */
function useMarkSignedIn(name: string) {
  return useMutation(
    rpcClient.apps.markWebSignedIn.mutationOptions({
      onError: (error) => {
        toast.error(`Couldn’t connect ${name}`, { cause: error });
      },
    }),
  );
}

/**
 * An app's sign-in on its own site, for whatever offers it: the card in a
 * chat, the app's page, and the bar over the site. A web app signs in on its
 * sign-in page, an app that connects directly on its home, and one signed in
 * to in place of giving its key on `page`. One page per app:
 * opening it again shows the tab it is in, or opens it anew once that tab is
 * closed.
 * A tab of the group on screen already on the site, such as one the agent
 * opened to look, is where it opens first, unless it opens `beside` a tab or
 * signs in to another account of a service already here (`addsAccount`).
 */
export function useSiteSignIn({
  askedIn,
  beside,
  name,
  page,
  slug,
}: {
  askedIn: ChatId | undefined;
  /**
   * A group's tab the sign-in page opens beside, on the other side of its
   * group unless a chat is up there, and never in a tab already on the site: one signed in as another
   * account of the service is no place to add one.
   */
  beside?: string | undefined;
  name: string;
  /** Where to sign in to an app whose site stands in for its key, which Done connects it on. */
  page?: string | undefined;
  slug: string;
}) {
  const appWindow = useContext(WindowContext);
  const windowTabs = useWindowTabs();
  const app = useApp(slug);
  const addsAccount = useAddsAccount(app);
  const mark = useMarkSignedIn(name);
  const start = useMutation(rpcClient.apps.startWebSignIn.mutationOptions());
  const started = useSiteSignIns().get(slug);
  const signInPage = app?.type === "web" ? app.signIn : (page ?? app?.home);
  const readsCookies = app?.type === "web" || page !== undefined;
  const startedTab = windowTabs.allTabs.find(({ id }) => id === started?.tab);
  const onSite =
    signInPage === undefined || addsAccount
      ? undefined
      : tabOnSite(windowTabs, [
          signInPage,
          ...(app?.endpoint ? [app.endpoint] : []),
        ]);

  /**
   * Notes the tab the app's site opened in, from which the bar and the
   * row's Done follow, and for a web app has main read the browser's
   * cookies as the sign-in starts. `loadsSignIn` when the tab is loading the
   * sign-in page; `adopted` for a tab already on the site that no press
   * opened, which gets the bar but leaves the row as it was.
   */
  const opened = (
    tab: string | undefined,
    { adopted = false, loadsSignIn = false } = {},
  ) => {
    if (tab === undefined) {
      return;
    }
    const from = app?.connection?.updatedAt;
    windowTabs.markSignIn(tab, {
      ...(adopted && { adopted }),
      ...(askedIn === undefined ? {} : { chatId: askedIn }),
      ...(from === undefined ? {} : { from }),
      slug,
    });
    if (readsCookies) {
      start.mutate({ loadsSignIn, slug, tab });
    }
  };
  return {
    /** Stops waiting on the sign-in, leaving the page it is in open. */
    cancel: () => {
      if (started !== undefined) {
        windowTabs.markSignIn(started.tab, undefined);
      }
    },
    canOpen: Boolean(appWindow?.browser) && signInPage !== undefined,
    done: () => {
      mark.mutate({
        ...(askedIn === undefined ? {} : { chatId: askedIn }),
        slug,
      });
    },
    isDonePending: mark.isPending,
    /** Whether a tab is marked as the site's sign-in page, opened from here or adopted. */
    hasPage: started !== undefined,
    /** Whether the site was opened from here and the app has not connected since. */
    isWaiting: started !== undefined && started.adopted !== true,
    /** Whether the tab the site's sign-in is in is on screen: its group is, and its side has it up. */
    isOnScreen:
      startedTab?.group !== undefined &&
      startedTab.group === windowTabs.groupOnScreen &&
      windowTabs
        .layoutOf(startedTab.group)
        .sides.some((side) => side.up === startedTab.id),
    open: () => {
      if (started !== undefined && appWindow?.showTab?.(started.tab)) {
        if (started.adopted === true) {
          // Pressed now, so the row waits on it from here on.
          opened(started.tab);
          return;
        }
        // The tab's mark outlives a relaunch and main's cookies read as the
        // sign-in started do not: main reads them now if it has none.
        if (readsCookies) {
          start.mutate({ loadsSignIn: false, slug, tab: started.tab });
        }
        return;
      }
      if (signInPage === undefined) {
        return;
      }
      if (beside !== undefined) {
        // Across from the page, unless a chat is up there: then right after
        // the page, so the chat stays in view.
        const across = windowTabs.besideOf(beside);
        opened(
          appWindow?.openPage(
            signInPage,
            across !== undefined && isChatTab(across)
              ? { from: { kind: "tab", tab: beside }, gesture: "newTab" }
              : { from: { kind: "besideTab", tab: beside } },
          ),
          { loadsSignIn: true },
        );
        return;
      }
      if (onSite !== undefined && appWindow?.showTab?.(onSite.id)) {
        opened(onSite.id);
        return;
      }
      opened(appWindow?.openPage(signInPage), { loadsSignIn: true });
    },
    opened,
    /**
     * The tab a row may take unpressed: the group on screen's newest already
     * on the site (`tabOnSite`), unless another app's sign-in is in it, as
     * where two rows of a card are on one site.
     */
    tabToAdopt: onSite?.signIn === undefined ? onSite?.id : undefined,
  };
}

/**
 * The agent opens the site before it asks, so the sign-in goes in that tab
 * rather than a second one beside it. Only a tab of the group on screen: one
 * in another group would take the window to that group.
 */
function tabOnSite(
  windowTabs: ReturnType<typeof useWindowTabs>,
  site: string[],
): WindowTab | undefined {
  return windowTabs.allTabs
    .filter(
      (tab) =>
        tab.kind === "page" &&
        tab.group === windowTabs.groupOnScreen &&
        site.some((url) =>
          // On the local network each port is a service of its own.
          URL.parse(url)?.protocol === "http:"
            ? URL.parse(tab.url ?? "")?.origin === URL.parse(url)?.origin
            : onSameSite(hostOf(tab.url), url),
        ),
    )
    .toSorted((a, b) => openedAtOf(b) - openedAtOf(a))[0];
}

function hostOf(url: string | undefined): string {
  if (url === undefined) {
    return "";
  }
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function openedAtOf(tab: WindowTab): number {
  return tab.kind === "page" ? tab.openedAt : 0;
}

/**
 * Lets go of each site sign-in as it ends: a moment after it ends signed in
 * (`signedInOnSite`), so the bar over the site can say so, and at once when
 * its app is skipped, removed, or connected with the key its site stood in
 * for. The site's tab is an ordinary tab from then on.
 */
export function useSiteSignInsEnd() {
  const signIns = useSiteSignIns();
  const windowTabs = useWindowTabs();
  const appsBySlug = useAppsBySlug();
  const apps = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const drop = useEffectEvent((slugs: string[]) => {
    for (const slug of slugs) {
      const tab = signIns.get(slug)?.tab;
      if (tab !== undefined) {
        windowTabs.markSignIn(tab, undefined);
      }
    }
  });
  const appOf = (slug: string) =>
    apps.data?.apps.find((app) => app.slug === slug);
  // Named by their slugs, so each effect runs as its list changes and not
  // as the map is rebuilt.
  const over = apps.data
    ? [...signIns]
        .filter(([slug, { from }]) => {
          const app = appOf(slug);
          return (
            app === undefined ||
            (app.status === "declined" && app.connection?.updatedAt !== from) ||
            (isKeyed(app) &&
              app.status === "connected" &&
              (app.connection?.connectedAt ?? 0) > (from ?? 0))
          );
        })
        .map(([slug]) => slug)
        .join("\n")
    : "";
  const connected = [...signIns]
    .filter(([slug, { from }]) => {
      const app = appOf(slug);
      return app !== undefined && signedInOnSite(app, from);
    })
    .map(([slug]) => slug)
    .join("\n");
  useEffect(() => {
    if (over !== "") {
      drop(over.split("\n"));
    }
  }, [over]);
  const connectedForMs = [...signIns].some(
    ([slug, { chatId }]) =>
      chatId === undefined && accountOffer(appsBySlug.get(slug)) !== undefined,
  )
    ? CONNECTED_WITH_ACTION_MS
    : CONNECTED_FOR_MS;
  useEffect(() => {
    if (connected === "") {
      return;
    }
    const timeout = window.setTimeout(() => {
      drop(connected.split("\n"));
    }, connectedForMs);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [connected, connectedForMs]);
}

/**
 * The bar over a site the window opened for a sign-in: what to do there and
 * Done, then a word that it is signed in. Only over the tab the sign-in
 * is in, and only while it waits, so the same site in any other tab, or
 * after the sign-in was skipped, has none. Done answers here and opens
 * nothing. It grows in and folds away with the bookmarks bar's motion
 * (`BAR_MOTION`), the page under it moving with it.
 */
export function SiteSignInBar({ tabId }: { tabId: string }) {
  const [slug, started] =
    [...useSiteSignIns()].find(([, entry]) => entry.tab === tabId) ?? [];
  const app = useApp(slug);
  const drawn = useAppsBySlug().get(slug ?? "");
  const name = app?.name ?? "";
  const mark = useMarkSignedIn(name);
  const { mutate: start } = useMutation(
    rpcClient.apps.startWebSignIn.mutationOptions(),
  );
  const isSignedIn = app !== undefined && signedInOnSite(app, started?.from);
  const readsCookies = app?.type === "web" && !isSignedIn;
  const isReduced = useReducedMotion() === true;
  // The tab's mark outlives a relaunch and main's cookies read as the
  // sign-in started do not, so a web app's sign-in shown here has main read
  // them now if it has none, and Done finds the cookies set from then on.
  useEffect(() => {
    if (slug !== undefined && readsCookies) {
      start({ loadsSignIn: false, slug, tab: tabId });
    }
  }, [readsCookies, slug, start, tabId]);
  // One a chat asked for is the agent's to name and give a picture.
  const offer = started?.chatId === undefined ? accountOffer(drawn) : undefined;
  const bar =
    slug === undefined || app === undefined ? null : isSignedIn ? (
      <PageStrip
        actions={
          offer === undefined ? undefined : (
            <Button
              onClick={() => {
                openEditAccount(slug);
              }}
              size="xs"
              variant="outline"
            >
              {offer}
            </Button>
          )
        }
        icon={
          <CheckIcon
            className="size-4 shrink-0 text-brand-600 dark:text-brand-400"
            weight="bold"
          />
        }
        role="status"
      >
        {app.type === "web" ? `${name} is connected.` : `Signed in to ${name}.`}
      </PageStrip>
    ) : (
      <PageStrip
        actions={
          <Button
            className="min-w-14"
            disabled={mark.isPending}
            onClick={() => {
              mark.mutate({
                ...(started?.chatId === undefined
                  ? {}
                  : { chatId: started.chatId }),
                slug,
              });
            }}
            size="xs"
            variant="brand"
          >
            {SITE_SIGN_IN_WORDS.done}
          </Button>
        }
        icon={
          <InstrumentGlyph
            className="shrink-0 text-brand-600 dark:text-brand-400"
            size={16}
          />
        }
      >
        When you’re signed in to {name}, press {SITE_SIGN_IN_WORDS.done}.
      </PageStrip>
    );
  const { barRef, onFoldLanded } = usePageHeldThroughFold(bar !== null);
  // The bar as last drawn stays through the fold, since the sign-in has
  // already let go of the tab by the time it goes.
  return (
    <AnimatePresence initial={false} onExitComplete={onFoldLanded}>
      {bar !== null && (
        <motion.div
          animate={{ height: "auto", opacity: 1 }}
          className="shrink-0 overflow-hidden"
          exit={{ height: 0, opacity: 0 }}
          initial={{ height: 0, opacity: 0 }}
          onAnimationComplete={onFoldLanded}
          ref={barRef}
          transition={isReduced ? { duration: 0 } : BAR_MOTION}
        >
          {bar}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
