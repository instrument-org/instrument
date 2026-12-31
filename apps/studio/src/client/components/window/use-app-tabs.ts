import { type AppPlace } from "@/shared/window/screen-rules";
import { useFilesStartHref } from "@/client/hooks/use-files-start-href";
import { getTabRouter } from "@/client/lib/tab-router-registry";
import { rpcClient } from "@/client/rpc/client";
import { folderHref, walkedToPlace } from "@/shared/computer-href";
import { freshTabId } from "@/shared/tab-actions";
import { asksMoreThan } from "@/shared/tab-identity";
import { type Tab, type TabId, type TabsModel } from "@/shared/tabs";
import { appTabCommand, INBOX_HREF } from "@/shared/window/app-tab-ops";
import { showsSame } from "@/shared/window/window-href";
import { APPS_HREF, BROWSER_HREF } from "@/shared/window/window-tab";
import { getDefaultStore, useAtom, useStore } from "jotai";

import { appTabsAtom, isChatHref, openInNewWindow } from "./app-tabs";
import { openLinkAddress } from "./open-link-address";

/**
 * The tab of a window's strip showing what an address shows (`showsSame`):
 * the one up when it does, else the first.
 */
function stripTabShowing(model: TabsModel, href: string): Tab | undefined {
  const up = model.tabs.find((tab) => tab.id === model.selectedId);
  if (up && showsSame(up.pathname, href)) {
    return up;
  }
  return model.tabs.find((tab) => showsSame(tab.pathname, href));
}

type Store = ReturnType<typeof getDefaultStore>;

/**
 * Walks a tab to an address, a step on in its history, or in place of where
 * it stands with `replace`: by its router, or, for a tab restored and never
 * shown, which has none yet, in what the tab keeps, which its router starts
 * from when it comes up.
 */
function walkTab(
  store: Store,
  tab: Tab,
  href: string,
  { replace = false } = {},
) {
  const router = getTabRouter(tab.id);
  if (router) {
    if (replace) {
      router.history.replace(href);
    } else {
      router.history.push(href);
    }
    return;
  }
  const { entries, index } = tab.history ?? {
    entries: [tab.pathname],
    index: 0,
  };
  const at = replace ? index : index + 1;
  const history = {
    entries: [...entries.slice(0, at), href],
    index: at,
  };
  store.set(
    appTabsAtom,
    appTabCommand("setTabPathname", { history, id: tab.id, pathname: href }),
  );
}

/**
 * Brings up this window's tab already showing what an address shows, and
 * walks it there when the address asks more of it than it shows
 * (`asksMoreThan`: a selection, the notes since a version). False where no
 * tab here shows it. `select: false` leaves the tab found where it is.
 */
function showTabHere(
  href: string,
  {
    select = true,
    store = getDefaultStore(),
  }: { select?: boolean; store?: Store } = {},
): boolean {
  const current = store.get(appTabsAtom);
  const here = stripTabShowing(current, href);
  if (!here) {
    return false;
  }
  if (select && current.selectedId !== here.id) {
    store.set(appTabsAtom, appTabCommand("selectTab", { id: here.id }));
  }
  // A place in a page's file keeps the folder beside it as it was.
  const walked = walkedToPlace(href, here.pathname);
  if (walked !== undefined) {
    walkTab(store, here, walked);
  } else if (asksMoreThan(href, here.pathname)) {
    walkTab(store, here, href);
  }
  return true;
}

/**
 * The window's tabs and what can be done with them. Navigation inside a tab
 * is its router's; everything about the set of tabs (which is up, their
 * order, opening and closing) is the model's.
 */
export function useAppTabs() {
  const store = useStore();
  const [model, setModel] = useAtom(appTabsAtom);
  const filesStart = useFilesStartHref();
  const activeRouter = getTabRouter(model.selectedId);

  /**
   * A tab of its own at an address, up at once unless asked to wait behind.
   * A window's tabs are the person's to keep as many of as they like, so
   * one already showing the same thing is no reason not to open another;
   * `newTab` is what a Cmd-click or Open in New Tab says, and opens the
   * same. A link address opens where it lives instead (`openLinkAddress`).
   */
  const open = (
    href: string,
    {
      behind,
      select = true,
    }: {
      /** Where back goes from the new tab's first address, oldest first. */
      behind?: string[];
      newTab?: boolean;
      select?: boolean;
    } = {},
  ) => {
    const at = openLinkAddress(href);
    if (at === undefined) {
      return;
    }
    setModel(
      appTabCommand("addTab", {
        ...(behind?.length
          ? { history: { entries: [...behind, at], index: behind.length } }
          : {}),
        id: freshTabId(),
        pathname: at,
        select,
      }),
    );
  };
  /**
   * The tab up goes to an address, one step on in its history; a link
   * address opens where it lives instead. A tab group's address takes the
   * place of where the tab stands rather than adding a step: the window's
   * one tab only says which group is up, and back and forward walk that
   * group's tab up, so the window's tab keeps no trail of groups. A tab
   * with no router yet walks in what it keeps (`walkTab`), staying the
   * window's one tab.
   */
  const navigate = (to: string, { replace = false } = {}) => {
    const href = openLinkAddress(to);
    const current = store.get(appTabsAtom);
    const up = current.tabs.find((tab) => tab.id === current.selectedId);
    if (href === undefined || up === undefined) {
      return;
    }
    if ((getTabRouter(up.id)?.history.location.href ?? up.pathname) === href) {
      return;
    }
    walkTab(store, up, href, { replace: replace || isChatHref(href) });
  };
  /** Goes to an address in the tab up, or in a tab of its own when asked, which waits behind when asked to. */
  const goHere = (href: string, { behind = false, newTab = false } = {}) => {
    if (newTab) {
      open(href, { newTab: true, select: !behind });
    } else {
      navigate(href);
    }
  };
  const closeInModel = (id: TabId) => {
    setModel(
      appTabCommand("closeTab", {
        closedAt: Date.now(),
        id,
        newTab: { id: freshTabId(), pathname: INBOX_HREF },
      }),
    );
  };
  const close = (id: TabId) => {
    if (model.tabs.length !== 1 || model.tabs[0]?.id !== id) {
      closeInModel(id);
      return;
    }
    // The last tab closing closes the window, which quits the app outside
    // macOS once the person has said yes about running work. Only then does
    // the tab go, leaving the inbox for the next window; a canceled quit
    // leaves the window as it was.
    void rpcClient.utils.approveWindowClose.call().then(({ approved }) => {
      if (approved) {
        closeInModel(id);
        void rpcClient.utils.closeWindow.call();
      }
    });
  };
  return {
    activeRouter,
    close,
    closeOthers: (id: TabId) => {
      setModel(appTabCommand("closeOtherTabs", { closedAt: Date.now(), id }));
    },
    /** The tab up to a place, Files at its first pinned folder unless asked for the place's root. */
    goToPlace: (
      place: AppPlace,
      { behind = false, newTab = false, newWindow = false, root = false } = {},
    ) => {
      const href = placeHrefOf(place, {
        filesStart: root ? folderHref("~") : filesStart,
      });
      if (newWindow) {
        void openInNewWindow(href);
        return;
      }
      // A place is where the tab up goes, whatever another tab shows there.
      goHere(href, {
        behind,
        newTab,
      });
    },
    model,
    navigate,
    open,
    /** This window's tab already showing what an address shows, up and walked there (`showTabHere`); false where none does. */
    selectShowing: (href: string): boolean => showTabHere(href, { store }),
  };
}

/**
 * Where the rail takes a tab for a place: the inbox, Files at `filesStart`,
 * the browser's start, and the apps.
 */
function placeHrefOf(
  place: AppPlace,
  { filesStart }: { filesStart: string },
): string {
  switch (place) {
    case "apps": {
      return APPS_HREF;
    }
    case "browser": {
      return BROWSER_HREF;
    }
    case "chat": {
      return INBOX_HREF;
    }
    case "files": {
      return filesStart;
    }
  }
}
