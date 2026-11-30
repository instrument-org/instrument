import {
  type BrowserTab,
  originOf,
  type WindowTab,
  rowWidthAtom,
} from "@/client/atoms/window";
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
  takeGuestTraversal,
} from "@/client/lib/browser-pool";
import { siteIconChanged } from "@/client/lib/favicon-url";
import { flushFileWrites } from "@/client/lib/file-flush";
import { fileUrlOf, hostPathOfFileUrl } from "@/client/lib/file-url";
import { getFileType } from "@/client/lib/get-file-type";
import { rpcClient } from "@/client/rpc/client";
import { fileHref } from "@/shared/computer-href";
import { hostGroupOf, ownerOfHostGroup } from "@/shared/kept-state";
import { isPageEditAddress } from "@instrument-org/shared";
import { pageTextOf, READ_PAGE_TEXT } from "@instrument-org/shared/page-text";
import {
  type BrowserTargetId,
  type ChatId,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { noop, omit } from "radashi";
import { useAtomValue, useSetAtom } from "jotai";
import {
  memo,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { z } from "zod";

import { AskTray } from "./ask-tray";
import { type BesideAsk } from "./beside-chat";
import { PageEditMenuItem, PageEditSession } from "./page-edit";
import { pageHostsAtom, type PageHost } from "./page-hosts";
import { pageEditTabsAtom, usePageEditToggleOnScreen } from "./page-edit-state";
import {
  EMPTY_GUEST_MEMO,
  putAwayGuests,
  reconcileGuests,
} from "./reconcile-guests";
import {
  pageComingBack,
  pageFileOfTab,
  undrawnHostedStep,
} from "./hosted-page";
import { visitInTab } from "./tab-history";
import { type Opening } from "./tab-openers";
import {
  blankUpIn,
  type PageTab,
  type Placing,
  titleAtNavigation,
  sideOf,
} from "./tab-model";
import {
  everyTabIdAtom,
  newScreenId,
  useWindowTabs,
  useWindowTabsChange,
} from "./window-tabs";

/** Where a page opened behind goes: a group, right after `after` on its side, under `id` when given, marked as the page of the chat whose agent opened it. */
interface BehindPlace {
  after?: string;
  /** Why it opens, for what the person opened. */
  from?: Opening;
  group: string;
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
  open: (url?: string, options?: OpenOptions) => StoreId.Tab;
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
  openOrFocus: (url: string, options?: OpenOptions) => string;
  /**
   * Puts a page in a tab's place, whatever the tab showed, keeping where it
   * sits in the strip and whether it was up. Returns the page's tab, which
   * has an id of its own.
   */
  pageInPlaceOf: (tab: WindowTab, url: string) => StoreId.Tab;
  /**
   * Reads the page on screen as it is at that moment, or the page in the tab
   * named, for a host drawing a tab of its own; undefined while there is
   * none.
   */
  readPage: (tabId?: string) => Promise<PageContext | undefined>;
  /**
   * The whole text of the page in a page tab, as the person sees it, or
   * undefined when the tab has no live page to read.
   */
  readPageText: (tabId: string) => Promise<string | undefined>;
  /**
   * Makes a page tab's guest again, at the page it last showed, without
   * showing the tab: after a launch a guest comes back only when its tab is
   * shown, and a task working in the tab needs it before then.
   */
  restore: (tabId: string) => boolean;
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
  /** The control the user's cursor is in, described: "the editor, after 'Prototype'". */
  focus?: string;
  selection?: string;
  /** The tab on screen, by the id a task can be handed. */
  tab?: string;
  tabs?: { id: string; title: string; url: string }[];
  title: string;
  url: string;
}

/** How much of what is selected goes with a message. */
const SELECTION_MAX = 2000;

const PageWordsSchema = z.object({
  focus: z.string(),
  selection: z.string(),
});

/**
 * Runs in the page: what is selected and where the cursor is. The focused
 * control is described by what any page says about itself (its role or tag,
 * its label or placeholder, and the words around the caret when it holds
 * text), never by knowing the site.
 */
const READ_PAGE_WORDS = `(() => {
  const fold = (words) => String(words ?? "").replace(/\\s+/g, " ").trim();
  const describeFocus = () => {
    const el = document.activeElement;
    if (!el || el === document.body || el === document.documentElement) return "";
    const kind =
      el.getAttribute("role") ||
      (el.isContentEditable ? "editor" : el.tagName.toLowerCase());
    const label = fold(
      el.getAttribute("aria-label") ||
        el.getAttribute("placeholder") ||
        el.getAttribute("title") ||
        el.getAttribute("name") ||
        (el.labels && el.labels[0] && el.labels[0].innerText) ||
        "",
    );
    let around = "";
    const selection = window.getSelection();
    if (el.isContentEditable && selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      const block = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
      around = fold(block && block.innerText).slice(0, 160);
    } else if ("value" in el && typeof el.value === "string") {
      around = fold(el.value).slice(0, 160);
    }
    return (
      "the " + kind + (label ? ' "' + label.slice(0, 80) + '"' : "") +
      (around ? ", at the line \u201C" + around + "\u201D" : ", which is empty")
    );
  };
  return {
    focus: describeFocus(),
    selection: String(window.getSelection() ?? ""),
  };
})()`;

/** Where a page opens: in a tab's place, in a named group, or beside the tab up. */
interface OpenOptions {
  /** The tab it opens right after, on that tab's side: a link opened from it in a new tab. */
  after?: string;
  /** With `newTab`, the page waits behind the tab up. */
  behind?: boolean;
  /** Why it opens, for what the person opened; one asked for with `newTab` is linked to the tab up where none is named. */
  from?: Opening;
  /** The group the page belongs to; the group on screen when left out. */
  group?: string;
  /** The id it opens under, for a page that already has one: a popup. */
  id?: StoreId.Tab;
  /** The guest is already at the address, so nothing loads again. */
  isLoaded?: boolean;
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

/** Opens a page tab and its guest, returning the tab's id. */
function openTab(
  change: ReturnType<typeof useWindowTabsChange>,
  url?: string,
  {
    after,
    behind = false,
    from,
    group: into,
    id: given,
    isLoaded = false,
    newTab = false,
    replacing,
    returnAs,
    show = false,
    side,
  }: OpenOptions = {},
) {
  const id = returnAs ?? given ?? StoreId.newTabId();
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
  change("openPageTab", {
    ...(after === undefined ? {} : { after }),
    behind,
    ...(from === undefined ? {} : { from }),
    ...(into === undefined ? {} : { into }),
    newTab,
    page,
    ...(replacing ? { replacing } : {}),
    show,
    ...(side === undefined ? {} : { side }),
  });
  // Read now: by the time the guest is up, the window may have lost focus
  // to whatever the page opened.
  const audible = url !== undefined && document.hasFocus();
  void rpcClient.workspace.browser.open
    .call({
      targetId: browserTargetOf(id),
      ...(url && !isLoaded ? (returnAs ? { restoreUrl: url } : { url }) : {}),
    })
    .then(() => {
      if (audible) {
        getGuest(browserTargetOf(id))?.allowSound();
      }
    });
  return id;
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
  // Every other place a group's page is drawn: each group's page in its own.
  const hosts = useAtomValue(pageHostsAtom);
  const { activeByGroup, allTabs, groupOnScreen, navigateScreen } = windowTabs;
  const change = useWindowTabsChange();
  const everyTabId = useAtomValue(everyTabIdAtom);
  const tabs = allTabs.filter((tab): tab is PageTab => tab.kind === "page");
  const attached = useBrowserTargets();
  // Each page stands in its group's side, two of which show pages side by
  // side at widths of their own, so a page behind is laid out at its side's.
  const panes = tabs
    .map((tab) => `${tab.id} ${tab.group ?? ""}:${sideOf(tab)}`)
    .join("\n");
  useEffect(() => {
    setPagePanes(
      new Map(
        panes
          .split("\n")
          .filter((line) => line !== "")
          .map((line) => {
            const [id = "", pane = ""] = line.split(" ");
            return [browserTargetOf(id), pane];
          }),
      ),
    );
  }, [panes]);

  const targetOf = (tab: BrowserTab): BrowserTargetId =>
    browserTargetOf(tab.id);
  // The page the group on screen has up, when what it has up is a page.
  const up = windowTabs.active;
  const active = up?.kind === "page" ? up : undefined;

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

  // A tab closed anywhere takes its guest with it.
  const guestMemo = useRef(EMPTY_GUEST_MEMO);
  useEffect(() => {
    const { close, memo: reconciled } = reconcileGuests({
      attached,
      heldIds: everyTabId,
      memo: guestMemo.current,
    });
    guestMemo.current = reconciled;
    for (const target of close) {
      // The guest stays attached until the close lands; one that fails is
      // asked for again on the next run.
      void rpcClient.workspace.browser.close
        .call({ targetId: target })
        .catch(() => {
          const closing = new Set(guestMemo.current.closing);
          closing.delete(target);
          guestMemo.current = { ...guestMemo.current, closing };
        });
    }
  }, [attached, everyTabId]);

  // Main closes a page the window keeps only as a step of a tab's history
  // once it makes sound, so it is told which pages those are.
  const upIds = allTabs.map((tab) => tab.id).join("\n");
  const putAwayReported = useRef<null | string>(null);
  useEffect(() => {
    const targetIds = putAwayGuests({
      attached,
      heldIds: everyTabId,
      upIds: new Set(upIds.split("\n")),
    });
    const reported = targetIds.join("\n");
    if (reported === putAwayReported.current) {
      return;
    }
    putAwayReported.current = reported;
    void rpcClient.browser.syncGuestsPutAway.call({ targetIds }).catch(() => {
      putAwayReported.current = null;
    });
  }, [attached, everyTabId, upIds]);

  // Titles, addresses and icons come off the guests as the pages announce
  // them: the pages navigate by the user's hand and by an agent's, so the
  // strip is told rather than polled. Listeners are put on each guest once it
  // has attached, and again for a tab that arrives later.
  const tabIds = tabs.map((tab) => tab.id).join(",");
  useEffect(() => {
    const patch = (
      id: string,
      changes: Partial<Pick<BrowserTab, "favicon" | "title" | "url">>,
    ) => {
      change("patchPage", id, changes);
    };
    const cleanups = tabIds.split(",").map((id) => {
      if (!id) {
        return;
      }
      const target = browserTargetOf(id);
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
        // A page's file in Edit is loaded at the file's address with the
        // Edit parameter added; the tab is still at the file.
        if (isPageEditAddress(url)) {
          return;
        }
        // Listening again reads where the page is, and a step still on its
        // way is for the navigation it makes to take.
        const isHistoryStep = hasLanded
          ? takeGuestTraversal(target)
          : hasGuestTraversal(target);
        if (
          !isHistoryStep &&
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
        // the agent, a link, a bookmark. The guest goes on as the page that
        // tab draws, under the id agents already know it by; what it showed
        // before is a step back in the tab's own history, as the file is
        // behind a page that left it, so the guest's own history goes.
        const filePath = hostPathOfFileUrl(url);
        const before = latest.current.tabs.find((tab) => tab.id === id);
        const group = before?.group;
        if (
          filePath !== undefined &&
          group !== undefined &&
          ownerOfHostGroup(group) === undefined &&
          getFileType({ filename: filePath }) === "html"
        ) {
          const fileTab = newScreenId();
          const leftUrl = before?.url;
          const left =
            leftUrl && leftUrl !== "about:blank" && leftUrl !== url
              ? {
                  id: StoreId.newTabId(),
                  ...(before?.title ? { title: before.title } : {}),
                  url: leftUrl,
                }
              : undefined;
          if (left) {
            void guest.leaveHistory({
              as: browserTargetOf(left.id),
              url: left.url,
            });
          } else {
            guest.clearHistory();
          }
          change("pageBecomesFile", {
            file: { href: fileHref(filePath), id: fileTab },
            hostGroup: hostGroupOf(fileTab),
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
              as: pageComingBack(hostGroupOf(undrawn.owner), leftUrl),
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
          isPageEditAddress(url) ||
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
      const stops = [
        guest.on("did-navigate", () => {
          onNavigate({ isNewDocument: true });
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

  useImperativeHandle(
    ref,
    () => ({
      navigate: (url) => {
        const page = latest.current.active;
        const guest = page && getGuest(browserTargetOf(page.id));
        if (guest) {
          change("pageNavigatedUp");
          // A rejection is a failed or interrupted load, which did-fail-load shows.
          void guest.load(url).catch(noop);
        }
      },
      navigateTab: (tabId, url) => {
        const tab = latest.current.tabs.find((entry) => entry.id === tabId);
        if (!tab) {
          return;
        }
        change("pageNavigated", tabId, url);
        const guest = getGuest(targetOf(tab));
        if (guest) {
          void guest.load(url).catch(noop);
          return;
        }
        void rpcClient.workspace.browser.open.call({
          targetId: browserTargetOf(tab.id),
          url,
        });
      },
      open: (url, options) => openTab(change, url, options),
      openBehind: (
        url,
        { after, from, group, id: given, isLoaded = false, openedBy },
      ) => {
        const id = given ?? StoreId.newTabId();
        change(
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
        void rpcClient.workspace.browser.open.call({
          targetId: browserTargetOf(id),
          ...(url && !isLoaded ? { url } : {}),
        });
        return id;
      },
      openBeside: (url, { id: given, isLoaded = false, openedBy, ...ask }) => {
        if (
          given !== undefined &&
          latest.current.allTabs.some((tab) => tab.id === given)
        ) {
          return undefined;
        }
        const id = given ?? StoreId.newTabId();
        const placed = change("openPageBesideChat", {
          ask,
          id,
          openedAt: Date.now(),
          ...(openedBy === undefined ? {} : { openedBy }),
          ...(url ? { url } : {}),
        });
        const opened = placed && {
          front: placed.front,
          id: StoreId.TabSchema.parse(placed.id),
        };
        // A page already loaded is opened with no address, so it stays as
        // it is; the window browser keeps its lifetime from here. A tab
        // already showing the page has its guest.
        if (opened?.id === id) {
          const audible =
            (ask.isShown === true || ask.gesture !== undefined) &&
            url !== undefined &&
            document.hasFocus();
          void rpcClient.workspace.browser.open
            .call({
              targetId: browserTargetOf(id),
              ...(url && !isLoaded ? { url } : {}),
            })
            .then(() => {
              if (audible) {
                getGuest(browserTargetOf(id))?.allowSound();
              }
            });
        }
        return opened;
      },
      openForAnotherWindow: (url, into) => {
        const id = StoreId.newTabId();
        change("addPages", [
          { group: into, id, openedAt: Date.now(), openedUrl: url, url },
        ]);
        return id;
      },
      openOrFocus: (url, options) => {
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
            change("selectTab", atAddress.id);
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
          change,
          url,
          fresh ? { ...options, replacing: fresh } : options,
        );
      },
      pageInPlaceOf: (tab, url) => {
        const id = StoreId.newTabId();
        const page = visitInTab(tab, {
          id,
          kind: "page",
          openedAt: Date.now(),
          openedUrl: url,
          url,
        });
        change("replaceTab", tab.id, page);
        void rpcClient.workspace.browser.open.call({
          targetId: browserTargetOf(id),
          url,
        });
        return id;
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
        let raw: unknown;
        try {
          raw = await guest.run(READ_PAGE_WORDS);
        } catch {
          // A page mid-navigation, or one that blocks scripts: its address and
          // title still say what the user was looking at.
          return base;
        }
        const words = PageWordsSchema.safeParse(raw);
        if (!words.success) {
          return base;
        }
        const selection = words.data.selection.trim().slice(0, SELECTION_MAX);
        const { focus } = words.data;
        return {
          ...base,
          ...(focus ? { focus } : {}),
          ...(selection ? { selection } : {}),
        };
      },
      readPageText: async (tabId) => {
        const tab = latest.current.tabs.find((entry) => entry.id === tabId);
        const guest = tab ? getGuest(targetOf(tab)) : undefined;
        if (!guest) {
          return;
        }
        try {
          const raw: unknown = await guest.run(READ_PAGE_TEXT);
          return pageTextOf(raw);
        } catch {
          return;
        }
      },
      restore: (tabId) => {
        const tab = latest.current.allTabs.find(
          (entry): entry is Extract<WindowTab, { kind: "page" }> =>
            entry.kind === "page" && entry.id === tabId,
        );
        if (!tab) {
          return false;
        }
        void rpcClient.workspace.browser.open.call({
          targetId: browserTargetOf(tab.id),
          ...(tab.url && tab.url !== "about:blank"
            ? { restoreUrl: tab.url }
            : {}),
        });
        return true;
      },
    }),
    // The handle reads the strip, the page up included, through `latest` at
    // call time, so it is made once.
    [change],
  );

  // A file shown as a page has its text a step away, which the page's menu
  // offers; a site's page has nothing here to show that way.
  const activeFilePath = hostPathOfFileUrl(active?.url);
  // A page's file can be edited in place, from its tab.
  const editTabs = useAtomValue(pageEditTabsAtom);
  const setEditTabs = useSetAtom(pageEditTabsAtom);
  const editableId = active && isEditablePage(active) ? active.id : undefined;
  // Edit lasts while its tab is open on an HTML file: a tab that closes, or
  // goes on to a picture, a PDF or a site, is out of it.
  const editableKey = tabs
    .filter((tab) => isEditablePage(tab))
    .map((tab) => tab.id)
    .join(",");
  useEffect(() => {
    const keep = new Set(editableKey.split(","));
    setEditTabs((current) =>
      Object.keys(current).every((id) => keep.has(id))
        ? current
        : Object.fromEntries(
            Object.entries(current).filter(([id]) => keep.has(id)),
          ),
    );
  }, [editableKey, setEditTabs]);
  usePageEditToggleOnScreen(
    editableId === undefined
      ? null
      : () => {
          setEditTabs((current) => {
            const rest = omit(current, [editableId]);
            return current[editableId] ? rest : { ...rest, [editableId]: true };
          });
        },
  );

  return (
    <div className="relative h-full min-h-0">
      {tabs.flatMap((tab) => {
        const filePath = hostPathOfFileUrl(tab.url);
        return filePath === undefined
          ? []
          : [
              editTabs[tab.id] && isEditablePage(tab) ? (
                <PageEditSession
                  isShown={tab.id === active?.id}
                  key={tab.id}
                  path={filePath}
                  tabId={tab.id}
                  target={targetOf(tab)}
                />
              ) : (
                <FilePageReload
                  isShown={tab.id === active?.id}
                  // A page drawn in Files goes on to the next file in the
                  // same tab; the version it is showing is that file's.
                  key={`${tab.id}\n${filePath}`}
                  path={filePath}
                  target={targetOf(tab)}
                />
              ),
            ];
      })}
      {active ? (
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
          key={active.id}
          {...withAgentLayoutWidth(active)}
          {...(editableId === undefined
            ? {}
            : {
                editPage: <PageEditMenuItem tabId={editableId} />,
              })}
          {...(activeFilePath === undefined
            ? {}
            : {
                // The tab itself turns to the file's text, the way it turns
                // back to the page from there, once the page's editor has
                // written what it holds.
                onEditSource: () => {
                  void flushFileWrites(activeFilePath).then(() => {
                    navigateScreen(fileHref(activeFilePath, { source: true }));
                  });
                },
              })}
          restoreUrl={active.url}
          tabId={StoreId.TabSchema.parse(active.id)}
        />
      ) : null}
      {/* A page's file keeps its asks at its foot while viewed; in Edit the
          page's own dock holds them. */}
      {activeFilePath !== undefined && !(active && editTabs[active.id]) && (
        <AskTray path={activeFilePath} tabId={active?.id} />
      )}
      {Object.entries(hosts).map(([group, host]) => {
        // The page the window has up, when what it has up is a page: the
        // tab the host names, or else the one its group remembers, or its
        // first.
        const hostUp =
          host.tabId === undefined
            ? windowTabs.selectedTabIn(group)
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

/**
 * The width a page an agent opened lays out at. Most sites switch to their
 * tablet or phone layout below 1024px, which hides content the agent reads
 * the page by, so a side narrower than this shows such a page zoomed out to
 * its desktop layout.
 */
const AGENT_PAGE_LAYOUT_WIDTH = 1024;

// The desktop width for a page an agent opened, unless the page is a file: an
// HTML file is made to fit any width, so it lays out at the side's own.
function withAgentLayoutWidth(
  tab: Pick<WindowTab, "openedBy"> & Pick<BrowserTab, "url">,
) {
  return tab.openedBy === undefined || hostPathOfFileUrl(tab.url) !== undefined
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
 * A draft window's page, drawn into its band with the browser's own bar,
 * since the band has no row above it to carry the address. Under a provider
 * of its own, since the pane around the strip is inactive while a draft
 * window is up. The page comes back after a launch the way the pane's does:
 * the panel opens the guest, and this reopens it at the page the tab
 * remembers.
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
  tab: BrowserTab;
}) {
  // Where the page stands, which the window's card changing width moves.
  const rowWidth = useAtomValue(rowWidthAtom);
  const place = host.place ?? `${group}:${rowWidth}`;
  return createPortal(
    <ActiveTabProvider isActive={host.isActive}>
      <BrowserPanel
        active={attached}
        chrome={host.chrome}
        className="h-full rounded-none shadow-none"
        // The draft's words keep the caret; the bar is read, not typed into,
        // when a site arrives from the band.
        focusAddress={false}
        insideOverlay={host.insideOverlay ?? false}
        key={tab.id}
        {...(host.layer === undefined ? {} : { layer: host.layer })}
        {...(layoutWidth === undefined ? {} : { layoutWidth })}
        relayoutKey={place}
        restoreUrl={tab.url}
        tabId={StoreId.TabSchema.parse(tab.id)}
      />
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
  useEffect(() => {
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
  guest.reload();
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

/** A page tab of the window's own on an HTML file, which Edit can change in place. */
function isEditablePage(tab: BrowserTab) {
  const filePath = hostPathOfFileUrl(tab.url);
  return (
    filePath !== undefined && getFileType({ filename: filePath }) === "html"
  );
}

/** Two addresses are the same tab when they differ only by a trailing slash or a fragment. */
function sameAddress(a: string | undefined, b: string) {
  return a !== undefined && trimAddress(a) === trimAddress(b);
}

function trimAddress(url: string) {
  return url.replace(/#.*$/, "").replace(/\/+$/, "");
}
