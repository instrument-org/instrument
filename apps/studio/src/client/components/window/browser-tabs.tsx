import { rowWidthAtom } from "@/client/atoms/window";
import {
  type BrowserTab,
  originOf,
  type WindowTab,
} from "@/shared/window/window-tab";
import { UpdatedNote, useUpdatedNote } from "@/client/components/updated-note";
import { PageFavicon } from "@/client/components/favicon";
import { BrowserPanel } from "@/client/components/window/browser-panel";
import { ActiveTabProvider } from "@/client/hooks/use-active-tab";
import {
  useBrowserTargets,
  useGuestShown,
} from "@/client/hooks/use-browser-targets";
import {
  getGuest,
  type GuestHandle,
  hasGuestTraversal,
  setPagePanes,
  settlePress,
  takeGuestTraversal,
  takeSpareId,
} from "@/client/lib/browser-pool";
import { askAgainForPageIcon, siteIconChanged } from "@/client/lib/favicon-url";
import { flushFileWrites } from "@/client/lib/file-flush";
import { fileUrlOf, hostPathOfFileUrl } from "@/shared/file-url";
import { getFileType } from "@/shared/get-file-type";
import { rpcClient } from "@/client/rpc/client";
import { fileHref } from "@/shared/computer-href";
import { type DrawnIn, drawnPageMember } from "@/shared/kept-state";
import { hasTextDirective } from "@/shared/text-fragment";
import { AGENT_PAGE_LAYOUT_WIDTH } from "@instrument-org/shared";
import {
  type BrowserTargetId,
  BrowserTargetIdSchema,
  type ChatId,
  browserTargetOf,
  StoreId,
  type VisitId,
} from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { noop } from "radashi";
import { useAtomValue, useStore } from "jotai";
import {
  memo,
  type ReactNode,
  type Ref,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { safe } from "@orpc/client";
import { z } from "zod";

import { AskTray } from "./ask-tray";
import { ForgetTypedAnswers } from "./typed-answers";
import { WindowContext } from "./context";
import { askedFromTab } from "./open-ask";
import { type BesideAsk, isShownByAgent } from "@/shared/window/beside-chat";
import { pageHostsAtom, type PageHost } from "./page-hosts";
import { pagePlacementAtom } from "./page-placement";
import {
  pageComingBack,
  pageFileOfTab,
  undrawnHostedStep,
} from "./hosted-page";
import { sameAddress } from "./tab-address";
import {
  firstVisitOf,
  newVisitId,
  visitIdOf,
  visitInTab,
} from "@/shared/window/tab-history";
import { type Opening } from "@/shared/window/tab-openers";
import {
  blankUpIn,
  type PageTab,
  type Placing,
  titleAtNavigation,
  sideOf,
} from "@/shared/window/tab-model";
import {
  newScreenId,
  type TabsOpen,
  useWindowTabs,
  useWindowTabsChange,
  useWindowTabsOpen,
  windowTabsAtom,
} from "./window-tabs";

/** Where a page opened behind goes: a group, right after `after` on its side, under `id` when given, marked as the page of the chat whose agent opened it. */
interface BehindPlace {
  after?: string;
  /** Why it opens, for what the person opened. */
  from?: Opening;
  group: string;
  /** The person opened it, so it may play sound once they look at it. */
  isPersons?: boolean;
  id?: StoreId.Tab;
  /** The guest is already at the address, so nothing loads again. */
  isLoaded?: boolean;
  openedBy?: ChatId;
}

/** A page opened beside a chat's tab (`openBesideChat`). */
type BesidePage = Omit<BesideAsk, "previous"> & {
  /** The page's own id, for a page an agent made with no tab. */
  id?: StoreId.Tab;
  /** The guest is already at the address, so nothing loads again. */
  isLoaded?: boolean;
  /** The chat whose agent opened it, whose last page it goes right after. */
  openedBy?: ChatId;
};

export interface BrowserTabsHandle {
  /** Sends the guest on screen to an address, in the tab it is in. */
  navigate: (url: string) => void;
  /**
   * Sends a page tab's guest to an address, whether or not the tab is up,
   * keeping the tab and its history. A tab whose guest has not come back
   * since a launch is opened there.
   */
  navigateTab: (tabId: string, url: string) => void;
  /**
   * Opens a new page tab, at an address when given, and shows it. Given a
   * tab to replace, the page takes that tab's place in the strip: a new tab
   * becoming the page that was typed into it. Given a group, the page lands
   * in that group, behind whatever is up when the group is not the one on
   * screen.
   */
  open: (url?: string, options?: PageTabPlace) => string;
  /**
   * Opens a page tab in a group without showing it: the tab joins the
   * group's list and nothing on screen changes, the pane included. What an
   * agent's own work opens, which the user finds in the list when they want
   * to watch. Opens it under `id` when given. Returns the tab.
   */
  openBehind: (url: string | undefined, place: BehindPlace) => StoreId.Tab;
  /**
   * Opens a page from a chat's tab (`openBesideChat`). Answers the tab that
   * shows it, and whether it is up on its side; nothing for a chat's tab no
   * group has.
   */
  openBeside: (
    url: string | undefined,
    page: BesidePage,
  ) => undefined | { front: boolean; id: StoreId.Tab };
  /**
   * Adds a page tab to a group with no guest: the window that shows the
   * group opens the page there, at its address. For a page opened into
   * another window, whose guest made here would hold it here. Returns the tab.
   */
  openForAnotherWindow: (url: string, group: string) => StoreId.Tab;
  /**
   * Opens a page in the group on screen or the group given, or shows the tab
   * already on it when the address is a file's. Given a tab to replace, a
   * page opened takes that tab's place in the strip rather than arriving
   * beside it. Returns the tab the page is in.
   */
  openOrFocus: (url: string, options?: PageTabPlace) => string;
  /**
   * Puts a page in a tab's place, whatever the tab showed, keeping where it
   * sits in the strip, whether it was up and its id. Returns the page's
   * own id, its guest's.
   */
  pageInPlaceOf: (tab: WindowTab, url: string) => VisitId;
  /**
   * Reads the page on screen as it is at that moment, or the page in the tab
   * named, for a host drawing a tab of its own; undefined while there is
   * none.
   */
  readPage: (tabId?: string) => Promise<PageContext | undefined>;
  /**
   * Makes a page's guest again, by its id, at the page its tab last showed,
   * without showing the tab: after a launch a guest comes back only when its
   * tab is shown, and a task working in the tab needs it before then.
   */
  restore: (targetId: string) => boolean;
}

/** Where a page's reload and its controls go in an address row drawn over it. */
export interface PageChromeSlots {
  /** Inside the address field, at its end: the page's zoom while it is not 100%. */
  fieldInto: HTMLElement | null;
  into: HTMLElement | null;
  reloadInto: HTMLElement | null;
}

/** What the page had on it that the words in a message can refer to. */
interface PageContext {
  /** The text field the user's cursor is in, described: "the editor, after 'Prototype'". */
  focus?: string;
  selection?: string;
  /** The tab on screen, by the id a task can be handed. */
  tab?: string;
  tabs?: { id: string; title: string; url: string }[];
  title: string;
  url: string;
}

/** Where a page opens: in a tab's place, in a named group, or beside the tab up. */
interface PageTabPlace {
  /** The tab it opens right after, on that tab's side: a link opened from it in a new tab. */
  after?: string;
  /** With `newTab`, the page waits behind the tab up. */
  behind?: boolean;
  /** Where a page drawn inside a surface is drawn, in place of a group (`useHostedPage`). */
  drawnIn?: DrawnIn;
  /** Why it opens, for what the person opened; one asked for with `newTab` is linked to the tab up where none is named. */
  from?: Opening;
  /** The group the page belongs to; the group on screen when left out. */
  group?: string;
  /** The id it opens under, for a page that already has one: a popup. */
  id?: StoreId.Tab;
  /** The guest is already at the address, so nothing loads again. */
  isLoaded?: boolean;
  /** The person opened it, so it may play sound even where the window has not the keyboard, as when they clicked in a page. */
  isPersons?: boolean;
  /** A tab of its own right after the one its group has up, as a link opened in a new tab lands. */
  newTab?: boolean;
  replacing?: WindowTab;
  /** The id it comes back under, where its history may have been kept (`pageComingBack`). */
  returnAs?: StoreId.Tab;
  /** Brings the group on screen at the page, rather than leaving it behind: for what the user asked for by name. */
  show?: boolean;
  /** The side of the group it opens on (`Placing`). */
  side?: Placing["side"];
}

/**
 * Opens a page tab, and main its guest, returning the tab's id: in a tab's
 * place, that tab's, which goes on showing the page.
 */
function openTab(
  open: TabsOpen,
  url?: string,
  {
    after,
    behind = false,
    drawnIn,
    from,
    group: into,
    id: given,
    isLoaded = false,
    isPersons = false,
    newTab = false,
    replacing,
    returnAs,
    show = false,
    side,
  }: PageTabPlace = {},
) {
  const id =
    returnAs ??
    given ??
    (isLoaded ? undefined : takeSpareId({ loads: !!url })) ??
    StoreId.newTabId();
  const page = {
    id,
    openedAt: Date.now(),
    ...(url ? { openedUrl: url, url } : {}),
  };
  // In the group on screen, or the group asked for: a page opened while a
  // chat is up is the chat's, and one a chat asked for while another was
  // up is still that chat's, waiting behind. In a tab's place, the page is
  // what that tab's group has up. Asked for in a new tab, it lands right
  // after the tab up, and waits behind it when asked to.
  // Read now: by the time the guest is up, the window may have lost focus
  // to whatever the page opened.
  const guest = {
    ...(isPersons || (url !== undefined && document.hasFocus())
      ? { allowSound: true }
      : {}),
    id: firstVisitOf(id),
    ...(isLoaded ? { isLoaded: true } : {}),
    ...(url && !isLoaded ? (returnAs ? { restoreUrl: url } : { url }) : {}),
  };
  open(guest, "openPageTab", {
    ...(after === undefined ? {} : { after }),
    behind,
    ...(drawnIn === undefined ? {} : { drawnIn }),
    ...(from === undefined ? {} : { from }),
    ...(into === undefined ? {} : { into }),
    newTab,
    page,
    ...(replacing ? { replacing } : {}),
    show,
    ...(side === undefined ? {} : { side }),
  });
  return replacing?.id ?? id;
}

/**
 * The window's pages: each page tab is a browser guest of the window's own,
 * like a task's browser and driven by the same machinery, so a task can be
 * handed one by id and drive it in the user's sight. The tabs themselves are
 * the window's, drawn by the window's strip; this holds their guests, keeps
 * each tab's title, address and icon as its page announces them, and shows
 * the guest of the tab on screen when that tab is a page. The page on screen
 * is the one the chat's own commands drive, and it rides along with
 * every message.
 */
export function BrowserTabs({
  chromeInto,
  fieldInto,
  ref,
  reloadInto,
}: {
  /** The element in the row above that the page's own bar is drawn into. */
  chromeInto: HTMLElement | null;
  /** The element inside the row's address field that the page's state is drawn into. */
  fieldInto: HTMLElement | null;
  ref: Ref<BrowserTabsHandle>;
  /** The element beside the row's arrows that the page's reload is drawn into. */
  reloadInto: HTMLElement | null;
}) {
  const windowTabs = useWindowTabs();
  // Every other place a page is drawn: a file's viewer and Quick Look by
  // their member (`drawnPageMember`), and each side without the keyboard in
  // an element of its own (`page-placement.ts`).
  const hosts = useAtomValue(pageHostsAtom);
  const placement = useAtomValue(pagePlacementAtom);
  const { ownPages } = useSyncExternalStore(
    placement.subscribe,
    placement.view,
  );
  const { activeByGroup, allTabs, groupOnScreen, navigateScreen } = windowTabs;
  const change = useWindowTabsChange();
  const openWithGuest = useWindowTabsOpen();
  const tabs = allTabs.filter((tab): tab is PageTab => tab.kind === "page");
  const attached = useBrowserTargets();
  // Each page stands in its group's side, two of which show pages side by
  // side at widths of their own, so a page behind is laid out at its side's.
  const panes = tabs
    .map(
      (tab) =>
        `${visitIdOf(tab)} ${tab.drawnIn === undefined ? (tab.group ?? "") : drawnPageMember(tab.drawnIn)}:${sideOf(tab)}`,
    )
    .join("\n");
  useEffect(() => {
    setPagePanes(
      new Map(
        panes
          .split("\n")
          .filter((line) => line !== "")
          .map((line) => {
            const [id = "", pane = ""] = line.split(" ");
            return [BrowserTargetIdSchema.parse(id), pane];
          }),
      ),
    );
  }, [panes]);

  const targetOf = (tab: PageTab): BrowserTargetId =>
    browserTargetOf(visitIdOf(tab));
  // The page the group on screen has up, when what it has up is a page.
  const up = windowTabs.active;
  const active = up?.kind === "page" ? up : undefined;
  // A page a tab's press put up ahead of this render is settled by the
  // render that shows what the tabs say, after the panel's slot has said
  // where its page goes (`settlePress`).
  const shownTarget = active && targetOf(active);
  useLayoutEffect(() => {
    settlePress(shownTarget);
  });

  // The strip as it is at any moment, for the handle below and the listeners,
  // both of which are made once and read it when called.
  const latest = useRef({
    active,
    activeByGroup,
    allTabs,
    group: groupOnScreen,
    tabs,
  });
  useEffect(() => {
    latest.current = {
      active,
      activeByGroup,
      allTabs,
      group: groupOnScreen,
      tabs,
    };
  });

  // Titles, addresses and icons come off the guests as the pages announce
  // them: the pages navigate by the user's hand and by an agent's, so the
  // strip is told rather than polled. Listeners are put on each guest once it
  // has attached, and again for a tab that arrives later.
  // Each page tab by its id and its guest's.
  const tabIds = tabs.map((tab) => `${tab.id} ${visitIdOf(tab)}`).join(",");
  useEffect(() => {
    const patch = (
      id: string,
      changes: Partial<Pick<BrowserTab, "favicon" | "title" | "url">>,
    ) => {
      change("patchPage", id, changes);
    };
    const cleanups = tabIds.split(",").map((pair) => {
      const [id = "", visit = ""] = pair.split(" ");
      if (!id) {
        return;
      }
      const target = BrowserTargetIdSchema.parse(visit);
      if (!attached.has(target)) {
        return;
      }
      const guest = getGuest(target);
      if (!guest) {
        return;
      }
      const onNavigate = ({
        hasLanded = true,
        isNewDocument,
      }: {
        hasLanded?: boolean;
        isNewDocument: boolean;
      }) => {
        const url = guest.url();
        // A guest gone since it was read has no page to report.
        if (url === "") {
          return;
        }
        // Listening again reads where the page is, and a step still on its
        // way is for the navigation it makes to take.
        const isHistoryStep = hasLanded
          ? takeGuestTraversal(target)
          : hasGuestTraversal(target);
        // A guest read at about:blank as it is listened to has not loaded
        // its page yet, as one made for a tab brought back at launch: no
        // navigation has happened.
        const isUnloaded = !hasLanded && url === "about:blank";
        if (
          !isHistoryStep &&
          !isUnloaded &&
          url !== latest.current.tabs.find((tab) => tab.id === id)?.url
        ) {
          change("pageNavigated", id);
        }
        if (url && url !== "about:blank") {
          const was = latest.current.tabs.find((tab) => tab.id === id)?.url;
          patch(id, {
            title: titleAtNavigation({
              guestTitle: guest.title(),
              isNewDocument,
              url,
              was,
            }),
            url,
            // A page on another site lets go of the last one's icon at
            // once, so the tab wears the new site's straight away (from
            // the site-icon cache) rather than the old page's until the
            // new one announces its own.
            ...(originOf(was) === originOf(url) && was?.startsWith("http")
              ? {}
              : { favicon: undefined }),
          });
        }
        // A page tab that lands on a page's file becomes the file's tab, the
        // one kind of tab a file on the computer has, whoever sent it there:
        // the agent, a link, a bookmark. The tab keeps its id, and the guest
        // goes on as the page it draws, a record of its own; what it showed
        // before is a step back in the tab's own history, as the file is
        // behind a page that left it, so the guest's own history goes.
        const filePath = hostPathOfFileUrl(url);
        const before = latest.current.tabs.find((tab) => tab.id === id);
        const group = before?.group;
        if (
          filePath !== undefined &&
          group !== undefined &&
          getFileType({ filename: filePath }) === "html"
        ) {
          const leftUrl = before?.url;
          const left =
            leftUrl && leftUrl !== "about:blank" && leftUrl !== url
              ? {
                  id: StoreId.newTabId(),
                  ...(before.title ? { title: before.title } : {}),
                  url: leftUrl,
                }
              : undefined;
          if (left) {
            void guest.leaveHistory({
              as: browserTargetOf(visitIdOf(left)),
              url: left.url,
            });
          } else {
            guest.clearHistory();
          }
          change("pageBecomesFile", {
            file: { href: fileHref(filePath), id: newScreenId() },
            hosted: StoreId.newTabId(),
            ...(left ? { left } : {}),
            page: id,
          });
          return;
        }
        // A file tab's page that moves while no viewer of the tab is drawn,
        // an agent's in a tab behind, moves the tab as its viewer would have.
        const undrawn = undrawnHostedStep(latest.current.allTabs, {
          pageId: id,
          url,
        });
        if (undrawn?.step.kind === "site") {
          const leftFile = latest.current.allTabs.find(
            (tab) => tab.id === undrawn.owner,
          );
          const path = pageFileOfTab(leftFile);
          if (path === undefined) {
            guest.clearHistory();
          } else {
            const leftUrl = fileUrlOf(path);
            void guest.leaveHistory({
              as: pageComingBack({ tab: undrawn.owner }, leftUrl),
              url: leftUrl,
            });
          }
          const { url: siteUrl } = undrawn.step;
          change("pageTakesOver", {
            page: id,
            tab: undrawn.owner,
            url: siteUrl,
          });
        } else if (undrawn?.step.kind === "file") {
          const href = fileHref(undrawn.step.path);
          const { owner } = undrawn;
          const replace =
            getFileType({ filename: undrawn.step.path }) === "html";
          change("fileTabWalked", owner, href, { replace });
        }
      };
      // A local page's own `history.pushState` moves its address without
      // loading anything, and every `file://` page shares one origin, so the
      // address it names can be any file on the computer. The tab stays at
      // the file the page loaded: the new address is never kept, shown as
      // the file, or loaded for real, and Edit never opens the file it names.
      const onNavigateInPage = () => {
        if (hostPathOfFileUrl(guest.url()) === undefined) {
          onNavigate({ isNewDocument: false });
        }
      };
      const onTitle = ({ title }: { title: string }) => {
        if (title) {
          patch(id, { title });
        }
      };
      // A page that finished loading without a title of its own goes by the
      // browser's name for it, its address.
      const onStopLoading = () => {
        const url = guest.url();
        if (
          url === "" ||
          url === "about:blank" ||
          latest.current.tabs.find((tab) => tab.id === id)?.title
        ) {
          return;
        }
        const title = guest.title();
        if (title) {
          patch(id, { title });
        }
      };
      const onFavicon = ({ favicons }: { favicons: string[] }) => {
        const favicon = favicons[0];
        patch(id, { favicon });
        if (!favicon) {
          return;
        }
        // Under the page the tab is on now, and nothing else: a tab that
        // wandered off a visited page must not hand it the icon of wherever
        // it went.
        const url =
          guest.url() ||
          latest.current.tabs.find((entry) => entry.id === id)?.url;
        if (originOf(url)) {
          // The site's own icon, kept for it (see `site-icons.ts`); only for
          // a page opened here, never one merely named.
          const pageUrl = url;
          if (pageUrl !== undefined) {
            askAgainForPageIcon(favicon, pageUrl);
            void rpcClient.browser.rememberPageIcon
              .call({ iconUrls: favicons, pageUrl })
              .then(({ stored }) => {
                if (stored) {
                  siteIconChanged(pageUrl);
                }
              })
              .catch(() => null);
          }
        }
      };
      onNavigate({ hasLanded: false, isNewDocument: false });
      const named = guest.favicons();
      if (
        named.length > 0 &&
        !latest.current.tabs.find((tab) => tab.id === id)?.favicon
      ) {
        onFavicon({ favicons: named });
      }
      const stops = [
        guest.on("did-navigate", () => {
          onNavigate({ isNewDocument: true });
        }),
        // A failed load commits an error page at the address that failed,
        // and Electron says so only with did-fail-load, never did-navigate.
        // One called off (-3) leaves the page where it was.
        guest.on("did-fail-load", ({ errorCode, isMainFrame }) => {
          if (isMainFrame && errorCode !== -3) {
            onNavigate({ isNewDocument: true });
          }
        }),
        guest.on("did-navigate-in-page", onNavigateInPage),
        guest.on("page-title-updated", onTitle),
        guest.on("did-stop-loading", onStopLoading),
        guest.on("page-favicon-updated", onFavicon),
      ];
      return () => {
        for (const stop of stops) {
          stop();
        }
      };
    });
    return () => {
      for (const cleanup of cleanups) {
        cleanup?.();
      }
    };
  }, [attached, change, tabIds]);

  const store = useStore();
  useImperativeHandle(
    ref,
    () => ({
      navigate: (url) => {
        const page = latest.current.active;
        const guest = page && getGuest(targetOf(page));
        if (guest) {
          change("pageNavigatedUp");
          // A rejection is a failed or interrupted load, which did-fail-load shows.
          void guest.load(url).catch(noop);
        }
      },
      navigateTab: (tabId, url) => {
        const tab = store
          .get(windowTabsAtom)
          .tabs.find((entry) => entry.id === tabId);
        if (tab?.kind !== "page") {
          return;
        }
        change("pageNavigated", tabId, url);
        const guest = getGuest(targetOf(tab));
        if (guest) {
          void guest.load(url).catch(noop);
          return;
        }
        void rpcClient.browser.open.call({
          targetId: targetOf(tab),
          url,
        });
      },
      open: (url, options) => openTab(openWithGuest, url, options),
      openBehind: (
        url,
        {
          after,
          from,
          group,
          id: given,
          isLoaded = false,
          isPersons = false,
          openedBy,
        },
      ) => {
        const id = given ?? StoreId.newTabId();
        openWithGuest(
          {
            ...(isPersons ? { allowSound: true } : {}),
            id: firstVisitOf(id),
            ...(isLoaded ? { isLoaded: true } : {}),
            ...(url && !isLoaded ? { url } : {}),
          },
          "addPages",
          [
            {
              group,
              id,
              openedAt: Date.now(),
              ...(openedBy === undefined ? {} : { openedBy }),
              ...(url ? { openedUrl: url, url } : {}),
            },
          ],
          {
            ...(after === undefined ? {} : { after }),
            ...(from === undefined ? {} : { from }),
          },
        );
        return id;
      },
      openBeside: (url, { id: given, isLoaded = false, openedBy, ...ask }) => {
        if (
          given !== undefined &&
          latest.current.allTabs.some((tab) => tab.id === given)
        ) {
          return undefined;
        }
        // Under the window's spare guest where one is up, so the side
        // opens with no page process to start beside it.
        const id =
          given ??
          (isLoaded ? undefined : takeSpareId({ loads: !!url })) ??
          StoreId.newTabId();
        // A page already loaded is opened with no address, so it stays as
        // it is; the window browser keeps its lifetime from here. A tab
        // already showing the page has its guest, and main makes none.
        const guest = {
          ...((isShownByAgent(ask.agent) || ask.gesture !== undefined) &&
          url !== undefined &&
          document.hasFocus()
            ? { allowSound: true }
            : {}),
          id: firstVisitOf(id),
          ...(isLoaded ? { isLoaded: true } : {}),
          ...(url && !isLoaded ? { url } : {}),
        };
        const placed = openWithGuest(guest, "openPageBesideChat", {
          ask,
          id,
          openedAt: Date.now(),
          ...(openedBy === undefined ? {} : { openedBy }),
          ...(url ? { url } : {}),
        });
        if (placed === undefined || "unopened" in placed) {
          return undefined;
        }
        // A tab already showing the page comes up instead; a link to a
        // passage scrolls it there again.
        const showing = latest.current.tabs.find((tab) => tab.id === placed.id);
        if (placed.id !== id && showing && url && hasTextDirective(url)) {
          void getGuest(targetOf(showing))?.load(url).catch(noop);
        }
        return {
          front: placed.front,
          id: StoreId.TabSchema.parse(placed.id),
        };
      },
      openForAnotherWindow: (url, into) => {
        const id = StoreId.newTabId();
        change("addPages", [
          { group: into, id, openedAt: Date.now(), openedUrl: url, url },
        ]);
        return id;
      },
      openOrFocus: (url, options) => {
        // A page drawn inside a surface is in no group, and is that
        // surface's one page.
        const drawnIn = options?.drawnIn;
        if (drawnIn !== undefined) {
          const member = drawnPageMember(drawnIn);
          const drawn =
            options?.returnAs === undefined
              ? store
                  .get(windowTabsAtom)
                  .tabs.find(
                    (tab) =>
                      tab.kind === "page" &&
                      tab.drawnIn !== undefined &&
                      drawnPageMember(tab.drawnIn) === member &&
                      sameAddress(tab.url, url),
                  )
              : undefined;
          return drawn?.id ?? openTab(openWithGuest, url, options);
        }
        const key = options?.group ?? latest.current.group;
        // An address already open in the group comes forward rather than
        // opening twice: a file has one tab per place, the way it has one tab
        // in Files, and a link to a page a task left open is that page.
        // Only the exact address counts, so a second page on a site still
        // gets a tab of its own. Only the group's own: another chat's tab
        // is that chat's.
        // A page coming back has its history waiting under an id of its own.
        const atAddress =
          options?.returnAs === undefined
            ? latest.current.tabs.find(
                (tab) => tab.group === key && sameAddress(tab.url, url),
              )
            : undefined;
        if (atAddress) {
          if (options?.show || key === latest.current.group) {
            change("arriveAt", atAddress.id);
          }
          // A link to a passage scrolls to it again, wherever the page was
          // scrolled since, as following it in a browser would.
          if (hasTextDirective(url)) {
            void getGuest(targetOf(atAddress))?.load(url).catch(noop);
          }
          return atAddress.id;
        }
        // A group waiting behind with its new tab up gets the page in that
        // tab, the way the group on screen does: the tab that was there to
        // be told where to go is told, rather than left beside the page.
        const fresh =
          key === undefined || key === latest.current.group
            ? undefined
            : blankUpIn(
                {
                  activeByGroup: latest.current.activeByGroup,
                  tabs: latest.current.allTabs,
                },
                key,
              );
        return openTab(
          openWithGuest,
          url,
          fresh ? { ...options, replacing: fresh } : options,
        );
      },
      pageInPlaceOf: (tab, url) => {
        const visitId = newVisitId();
        const page = visitInTab(tab, {
          kind: "page",
          openedAt: Date.now(),
          openedUrl: url,
          url,
          visitId,
        });
        openWithGuest({ id: visitId, url }, "replaceTab", tab.id, page);
        return visitId;
      },
      readPage: async (tabId) => {
        const { active: shown, tabs: all } = latest.current;
        const current =
          tabId === undefined ? shown : all.find((tab) => tab.id === tabId);
        if (!current) {
          return;
        }
        // A guest not ready yet: what the tab remembers of the page is the answer.
        const guest = getGuest(targetOf(current));
        let url = guest?.url();
        const title = guest?.title() || (current.title ?? "");
        if (!url || url === "about:blank") {
          url = current.url;
        }
        if (!url) {
          return;
        }
        // The tabs a task can be handed: the group's own, since a note is
        // written for the chat that is up (or the draft being written) and
        // another chat's tab is that chat's.
        const groupKey =
          tabId === undefined ? latest.current.group : current.group;
        const own = all.filter((tab) => tab.group === groupKey);
        const base: PageContext = {
          tab: current.id,
          tabs: own.map((tab) => ({
            id: tab.id,
            title: tab.title ?? "",
            url: tab.url ?? "",
          })),
          title,
          url,
        };
        if (!guest) {
          return base;
        }
        // Undefined for a page mid-navigation, or one that blocks scripts:
        // its address and title still say what the user was looking at.
        const [, words] = await safe(
          rpcClient.browser.readPageWords.call({
            targetId: targetOf(current),
          }),
        );
        return { ...base, ...words };
      },
      restore: (targetId) => {
        const tab = store
          .get(windowTabsAtom)
          .tabs.find(
            (entry): entry is PageTab =>
              entry.kind === "page" && visitIdOf(entry) === targetId,
          );
        if (!tab) {
          return false;
        }
        void rpcClient.browser.open.call({
          targetId: targetOf(tab),
          ...(tab.url && tab.url !== "about:blank"
            ? { restoreUrl: tab.url }
            : {}),
        });
        return true;
      },
    }),
    // The handle reads the strip, the page up included, through `latest` at
    // call time, so it is made once. What an agent asks for can come ahead of
    // the render that shows the tab it names, and reads the store.
    [change, openWithGuest, store],
  );

  // A file shown as a page has its text a step away, which the page's menu
  // offers; a site's page has nothing here to show that way.
  const activeFilePath = hostPathOfFileUrl(active?.url);

  return (
    <div className="relative h-full min-h-0">
      <ForgetTypedAnswers />
      {tabs.flatMap((tab) => {
        const filePath = hostPathOfFileUrl(tab.url);
        return filePath === undefined
          ? []
          : [
              <FilePageReload
                isShown={tab.id === active?.id}
                // A page drawn in Files goes on to the next file in the
                // same tab; the version it is showing is that file's.
                key={`${tab.id}\n${filePath}`}
                path={filePath}
                target={targetOf(tab)}
              />,
            ];
      })}
      {active ? (
        <AskedFromTab tab={active.id}>
          <BrowserPanel
            active={attached.has(targetOf(active))}
            chrome={{
              fieldInto,
              into: chromeInto,
              reloadInto,
            }}
            // Square and flat, like the pane it fills: a page not drawn yet
            // shows the panel, and a card inset in the pane reads as a frame.
            className="h-full rounded-none shadow-none"
            key={visitIdOf(active)}
            {...withAgentLayoutWidth(active)}
            {...(activeFilePath === undefined
              ? {}
              : {
                  // The tab itself turns to the file's text, the way it turns
                  // back to the page from there, once any editor open on the
                  // file has written what it holds.
                  onEditSource: () => {
                    void flushFileWrites(activeFilePath).then(() => {
                      navigateScreen(
                        fileHref(activeFilePath, { source: true }),
                      );
                    });
                  },
                })}
            restoreUrl={active.url}
            tabId={active.id}
            targetId={targetOf(active)}
          />
        </AskedFromTab>
      ) : null}
      {/* A page's file keeps its asks at its foot while viewed. */}
      {activeFilePath !== undefined && (
        <AskTray path={activeFilePath} tabId={active?.id} />
      )}
      {ownPages.map((own) => {
        const sideUp = allTabs.find((tab) => tab.id === own.tabId);
        return sideUp?.kind === "page" ? (
          <ComposePagePanel
            attached={attached.has(targetOf(sideUp))}
            host={{
              chrome: own.chrome ?? false,
              into: own.element,
              isActive: own.isActive,
              place: own.place,
              tabId: own.tabId,
            }}
            key={own.key}
            {...withAgentLayoutWidth(sideUp)}
            group={own.group}
            tab={sideUp}
          />
        ) : null;
      })}
      {Object.entries(hosts).map(([group, host]) => {
        // The page the host draws: the tab it names; else, for a surface
        // (`drawnPageMember`), the page drawn in it last; else the one its
        // group remembers, or its first.
        const drawn = allTabs.findLast(
          (tab) =>
            tab.drawnIn !== undefined && drawnPageMember(tab.drawnIn) === group,
        );
        const hostUp =
          host.tabId === undefined
            ? (drawn ?? windowTabs.selectedTabIn(group))
            : allTabs.find((tab) => tab.id === host.tabId);
        return hostUp?.kind === "page" ? (
          <ComposePagePanel
            attached={attached.has(targetOf(hostUp))}
            host={host}
            key={group}
            {...withAgentLayoutWidth(hostUp)}
            group={group}
            tab={hostUp}
          />
        ) : null;
      })}
    </div>
  );
}

// The desktop width for a page an agent opened to work in. A page it opened
// to show the person lays out at the side's own width, as the person's own
// pages do, and so does a file: an HTML file is made to fit any width.
export function withAgentLayoutWidth(
  tab: Pick<WindowTab, "openedBy" | "shownToPerson"> & Pick<BrowserTab, "url">,
) {
  return tab.openedBy === undefined ||
    tab.shownToPerson === true ||
    hostPathOfFileUrl(tab.url) !== undefined
    ? {}
    : { layoutWidth: AGENT_PAGE_LAYOUT_WIDTH };
}

export function TabIcon({
  favicon,
  url,
}: {
  favicon: string | undefined;
  url: string | undefined;
}) {
  return <PageFavicon className="size-3.5" favicon={favicon} url={url} />;
}

/**
 * The window's opens as a page's own bar, menus and notices ask them: from
 * the page's tab unless they name where they were asked from, as a screen's
 * are (`group-item.tsx`). A page is drawn by the window rather than inside
 * its tab, so without this a press on it would be placed from whichever tab
 * has the keyboard.
 */
function AskedFromTab({ children, tab }: { children: ReactNode; tab: string }) {
  const appWindow = useContext(WindowContext);
  if (!appWindow) {
    return children;
  }
  return (
    <WindowContext
      value={{
        ...appWindow,
        openPage: (url, ask) => appWindow.openPage(url, askedFromTab(ask, tab)),
        openScreen: (href, ask) => {
          appWindow.openScreen(href, askedFromTab(ask, tab));
        },
      }}
    >
      {children}
    </WindowContext>
  );
}

/**
 * A group's page drawn somewhere besides the window's own page: a side
 * without the keyboard (`page-placement.ts`), a file tab's viewer, or Quick
 * Look (`PageHost`). Under a
 * provider of its own, so it is active while its surface is. The page comes
 * back after a launch the way the window's does: the panel opens the guest,
 * and this reopens it at the page the tab remembers.
 */
function ComposePagePanel({
  attached,
  group,
  host,
  layoutWidth,
  tab,
}: {
  attached: boolean;
  group: string;
  host: PageHost;
  /** The width an agent's page lays out at (`AGENT_PAGE_LAYOUT_WIDTH`), zoomed out to fit a narrower side. */
  layoutWidth?: number;
  tab: PageTab;
}) {
  // Where the page stands, which the window's card changing width moves.
  const rowWidth = useAtomValue(rowWidthAtom);
  const place = host.place ?? `${group}:${rowWidth}`;
  return createPortal(
    <ActiveTabProvider isActive={host.isActive}>
      <AskedFromTab tab={tab.id}>
        <BrowserPanel
          active={attached}
          chrome={host.chrome}
          // Over the whole element, a layer of its own, so the window's page
          // standing in the same element for a moment never pushes it.
          className="absolute inset-0 rounded-none shadow-none"
          // The caret stays where the person is working; the bar is read, not
          // typed into, when a site arrives here.
          focusAddress={false}
          insideOverlay={host.insideOverlay ?? false}
          key={visitIdOf(tab)}
          {...(host.layer === undefined ? {} : { layer: host.layer })}
          {...(layoutWidth === undefined ? {} : { layoutWidth })}
          relayoutKey={place}
          restoreUrl={tab.url}
          tabId={tab.id}
          targetId={browserTargetOf(visitIdOf(tab))}
        />
      </AskedFromTab>
    </ActiveTabProvider>,
    host.into,
  );
}

/**
 * Keeps a page tab showing a file on this computer at the file as it is: the
 * file is watched while a slot shows the page, and the guest reloads when it
 * is written, so an edit landing in the file shows the way it would in a
 * viewer of it rather than waiting for the person to reload. A page out of
 * sight is looked at once when the tab opens, for the version its guest
 * loaded, and once when it is shown again. "Updated" floats
 * over the page for a moment after each one, since the part that changed is
 * often off screen and the page can look the same.
 *
 * Kept by hand (`memo`): the strip draws one per file page in the window, in
 * a loop the React Compiler keeps nothing of, and draws them all again on
 * every change to the window's tabs.
 */
const FilePageReload = memo(function FilePageReload({
  isShown,
  path,
  target,
}: {
  isShown: boolean;
  path: string;
  target: BrowserTargetId;
}) {
  const onScreen = useGuestShown(target);
  const [modifiedAt, setModifiedAt] = useState<number>();
  // The version the guest is showing. The first the watch reports is taken as
  // that one, since the guest loaded the file on its own; a missing file is
  // left as it was shown, so a save that replaces the file is one reload.
  const shown = useRef<number | undefined>(undefined);
  const updated = useUpdatedNote();
  const { mark: markUpdated } = updated;
  useEffect(() => {
    if (modifiedAt === undefined) {
      return;
    }
    if (shown.current !== undefined && shown.current !== modifiedAt) {
      // A guest not yet ready needs no reload: its first load, still to
      // come or under way, reads the file as it is. A change reported that
      // early is a cached version from an earlier visit being brought up to
      // date.
      const guest = getGuest(target);
      if (guest) {
        void reloadKeepingScroll(guest);
        markUpdated(modifiedAt);
      }
    }
    shown.current = modifiedAt;
  }, [markUpdated, modifiedAt, target]);

  return (
    <>
      {onScreen || modifiedAt === undefined ? (
        <FileWatch onModified={setModifiedAt} path={path} />
      ) : null}
      {isShown ? (
        <UpdatedNote
          ago={updated.ago}
          shown={updated.shown}
          turn={updated.turn}
        />
      ) : null}
    </>
  );
});

/**
 * Watches a page's file. Mounted while a slot shows the page, and for a
 * hidden page only until its first look, so a page out of sight holds no
 * watch, and the first look on showing it again is the one check it needs.
 */
function FileWatch({
  onModified,
  path,
}: {
  onModified: (modifiedAt: number) => void;
  path: string;
}) {
  const modifiedAt = useQuery(
    rpcClient.files.live.info.experimental_liveOptions({ input: { path } }),
  ).data?.modifiedAt;
  // In a layout effect, so the state it sets renders before the next file's
  // first look is told. A passive effect's waits for React's scheduler, and
  // over 50 looks told ahead of that count as one endless update (error #185).
  useLayoutEffect(() => {
    if (modifiedAt !== undefined) {
      onModified(modifiedAt);
    }
  }, [modifiedAt, onModified]);
  return null;
}

/**
 * Reloads the page and puts it back where the person had scrolled. Chromium
 * restores a reload's place only if the page is already that tall when it
 * tries, and a page that builds itself in script is not, so the place is set
 * again each frame until the page reaches it, for two seconds at most, and
 * left alone as soon as the person scrolls or types.
 */
async function reloadKeepingScroll(guest: GuestHandle) {
  const at = await guest.run("[scrollX, scrollY]").catch(() => null);
  const url = guest.url();
  guest.reload({ byItself: true });
  const parsed = z.tuple([z.number(), z.number()]).safeParse(at);
  if (!parsed.success || (parsed.data[0] === 0 && parsed.data[1] === 0)) {
    return;
  }
  const [x, y] = parsed.data;
  const off = guest.on("did-stop-loading", () => {
    off();
    if (guest.url() !== url) {
      return;
    }
    void guest
      .run(
        `(() => {
          const until = Date.now() + 2000;
          let left = false;
          for (const type of ["wheel", "touchstart", "keydown", "mousedown"]) {
            addEventListener(type, () => { left = true; }, { capture: true, once: true, passive: true });
          }
          const step = () => {
            if (left) return;
            scrollTo(${x}, ${y});
            const there = Math.abs(scrollX - ${x}) < 1 && Math.abs(scrollY - ${y}) < 1;
            if (!there && Date.now() < until) requestAnimationFrame(step);
          };
          step();
        })()`,
      )
      .catch(noop);
  });
}
