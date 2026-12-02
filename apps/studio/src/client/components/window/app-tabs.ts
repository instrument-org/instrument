import { type AppPlace, APPS_HREF, BROWSER_HREF } from "@/client/atoms/window";
import { useFilesStartHref } from "@/client/hooks/use-files-start-href";
import {
  askTabs,
  keptAtom,
  nextTabAskId,
  onTabsAnswered,
} from "@/client/lib/kept-state";
import { freshTabId } from "@/client/lib/tab-actions";
import { getTabRouter } from "@/client/lib/tab-router-registry";
import { APP_TABS_KEY } from "@/shared/kept-state";
import { asksMoreThan } from "@/shared/tab-identity";
import { type Tab, type TabsModel } from "@/shared/tabs";
import { rpcClient } from "@/client/rpc/client";
import { folderHref, walkedToPlace } from "@/shared/computer-href";
import { type TabId } from "@/shared/tabs";
import { atom, getDefaultStore, useAtom, useStore } from "jotai";
import { isEqual } from "radashi";

import {
  type AppTabCommand,
  appTabCommand,
  applyAppTabCommand,
  freshAppTabs,
  INBOX_HREF,
  keptTabsOf,
} from "./app-tab-ops";
import { openLinkAddress } from "./open-link-address";
import { matchScreen, showsSame } from "./window-href";

/** Addresses in a window of their own beside this one, each a tab, the first up. */
export function openInNewWindow(...hrefs: string[]): Promise<boolean> {
  return rpcClient.window.openNew.call({
    tabs: hrefs.map((pathname) => ({ id: freshTabId(), pathname })),
  });
}

/**
 * The window's tabs as main last told them (`APP_TABS_KEY`), opening on one
 * tab at the inbox where none are kept, as main seeds a window that has
 * none. Never written here: main is the one writer.
 */
const keptAppTabsAtom = keptAtom<TabsModel>(
  "window",
  APP_TABS_KEY,
  freshAppTabs(freshTabId()),
  keptTabsOf,
);

/** A change this window asked of its own tabs that main has not answered yet. */
interface AskedAppTabs {
  command: AppTabCommand;
  id: string;
}

/**
 * The changes this window asked of its own tabs that main has not answered
 * yet, oldest first, each shown at once over what main last told it and let
 * go as its answer comes, as `window-tabs.ts` does for the tab groups.
 */
const askedAppTabsAtom = atom<readonly AskedAppTabs[]>([]);
askedAppTabsAtom.onMount = (set) =>
  onTabsAnswered((id) => {
    set((asked) =>
      asked.some((each) => each.id === id)
        ? asked.filter((each) => each.id !== id)
        : asked,
    );
  });

/** The tabs this window last showed, which the next ones share what is the same with. */
let lastShown: TabsModel | undefined;

/** `now`, made of `was`'s own objects wherever the two say the same: main's word arrives as fresh copies. */
function sharingWith(was: TabsModel, now: TabsModel): TabsModel {
  if (isEqual(was, now)) {
    return was;
  }
  const before = new Map(was.tabs.map((tab) => [tab.id, tab]));
  const tabs = now.tabs.map((tab) => {
    const same = before.get(tab.id);
    return same !== undefined && isEqual(same, tab) ? same : tab;
  });
  return {
    ...now,
    recentlyClosed: isEqual(was.recentlyClosed, now.recentlyClosed)
      ? was.recentlyClosed
      : now.recentlyClosed,
    tabs:
      tabs.length === was.tabs.length &&
      tabs.every((tab, at) => tab === was.tabs[at])
        ? was.tabs
        : tabs,
  };
}

/**
 * The window's tabs, across its bar: each one a chat, a folder or file, the
 * apps or an app, kept across launches with each tab's own history, and the
 * window's closed list. A change is asked of main by name
 * (`appTabCommand`), shown here at once, and kept as main makes it.
 */
export const appTabsAtom = atom(
  (get) => {
    const now = get(askedAppTabsAtom).reduce(
      (model, ask) => applyAppTabCommand(model, ask.command),
      get(keptAppTabsAtom),
    );
    lastShown = lastShown === undefined ? now : sharingWith(lastShown, now);
    return lastShown;
  },
  (get, set, command: AppTabCommand) => {
    const current = get(appTabsAtom);
    const next = applyAppTabCommand(current, command);
    if (next === current) {
      return;
    }
    const asked = { command, id: nextTabAskId() };
    if (
      askTabs({
        appTabs: true,
        command: { args: [command.arg], op: command.op },
        id: asked.id,
      })
    ) {
      set(askedAppTabsAtom, (all) => [...all, asked]);
    } else {
      // With no one to ask, as in a test, the window keeps them itself.
      set(keptAppTabsAtom, next);
    }
  },
);

/** The window's tabs set whole, as a test starts from them: nothing a window does, which asks main one named change at a time. */
export const seedAppTabsAtom = atom(
  null,
  (get, set, seed: TabsModel | ((current: TabsModel) => TabsModel)) => {
    set(
      keptAppTabsAtom,
      typeof seed === "function" ? seed(get(keptAppTabsAtom)) : seed,
    );
  },
);

/**
 * The tab group an app tab's address stands on: the group it names, and
 * none for everything else. A chat's or a draft's address names no group: it asks
 * for the group with that chat or draft in it (`useTabGroupUpkeep`).
 */
export function groupOfHref(href: string): string | undefined {
  const screen = matchScreen(href);
  switch (screen.kind) {
    case "group": {
      return screen.group;
    }
    default: {
      return undefined;
    }
  }
}

/** Whether an address is the chat: the inbox alone, or beside a chat. */
function isChatHref(href: string): boolean {
  switch (matchScreen(href).kind) {
    case "chat":
    case "chatLink":
    case "chatOfSession":
    case "group":
    case "inbox": {
      return true;
    }
    default: {
      return false;
    }
  }
}

/** The place of the rail an address is in, for lighting it; none for a screen outside them. */
export function placeOfHref(href: string): AppPlace | undefined {
  if (isChatHref(href)) {
    return "chat";
  }
  switch (matchScreen(href).kind) {
    case "computer": {
      return "files";
    }
    case "browser": {
      return "browser";
    }
    case "app":
    case "apps": {
      return "apps";
    }
    default: {
      return undefined;
    }
  }
}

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
 * Walks a tab to an address, a step on in its history: by its router, or,
 * for a tab restored and never shown, which has none yet, in what the tab
 * keeps, which its router starts from when it comes up.
 */
function walkTab(store: Store, tab: Tab, href: string) {
  const router = getTabRouter(tab.id);
  if (router) {
    router.history.push(href);
    return;
  }
  const { entries, index } = tab.history ?? {
    entries: [tab.pathname],
    index: 0,
  };
  const history = {
    entries: [...entries.slice(0, index + 1), href],
    index: index + 1,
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
   * group's tab up, so the window's tab keeps no trail of groups.
   */
  const navigate = (to: string, { replace = false } = {}) => {
    const href = openLinkAddress(to);
    if (href === undefined) {
      return;
    }
    if (!activeRouter) {
      open(href, { newTab: true });
      return;
    }
    if (activeRouter.history.location.href === href) {
      return;
    }
    if (replace || isChatHref(href)) {
      activeRouter.history.replace(href);
    } else {
      activeRouter.history.push(href);
    }
  };
  /** Goes to an address in the tab up, or in a tab of its own when asked, which waits behind when asked to. */
  const goHere = (href: string, { behind = false, newTab = false } = {}) => {
    if (newTab) {
      open(href, { newTab: true, select: !behind });
    } else {
      navigate(href);
    }
  };
  /** The tab up to an address, or a tab of its own when asked, as `goHere`. */
  const go = goHere;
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
    closeToRight: (id: TabId) => {
      setModel(appTabCommand("closeTabsToRight", { closedAt: Date.now(), id }));
    },
    /** A copy of the tab beside it, up; at `pathname` for a copy that needs a place of its own. */
    duplicate: (id: TabId, pathname?: string) => {
      setModel(
        appTabCommand("duplicateTab", {
          id,
          newId: freshTabId(),
          ...(pathname === undefined ? {} : { pathname }),
        }),
      );
    },
    go,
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
    // Whichever closed last, this window's tab or a whole window, the way a
    // browser's one chord brings back either.
    reopen: () => {
      const tab = model.recentlyClosed[0];
      void rpcClient.window.reopenClosed
        .call(tab && { after: tab.closedAt ?? 0 })
        .catch(() => false)
        .then((windowCameBack) => {
          if (tab && !windowCameBack) {
            setModel(
              appTabCommand("reopenClosed", {
                entry: tab.id,
                id: freshTabId(),
              }),
            );
          }
        });
    },
    /** This window's tab already showing what an address shows, up and walked there (`showTabHere`); false where none does. */
    selectShowing: (href: string): boolean => showTabHere(href, { store }),
    reorder: (ids: TabId[]) => {
      setModel(appTabCommand("reorderTabs", { ids }));
    },
    select: (id: TabId) => {
      setModel(appTabCommand("selectTab", { id }));
    },
    /** A tab by its place in the strip, counted from one; nine is the last. */
    selectIndex: (index: number) => {
      setModel(appTabCommand("selectByPlace", { place: index }));
    },
    selectRelative: (delta: -1 | 1) => {
      setModel(appTabCommand("selectAdjacent", { delta }));
    },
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
