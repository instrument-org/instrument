import {
  type DrawnIn,
  drawnPageMember,
  isDrawnInTab,
  ownerOfDrawnPage,
} from "@/shared/kept-state";
import { type WindowTab } from "@/shared/window/window-tab";
import { useGuest } from "@/client/hooks/use-browser-targets";
import { getGuest, goGuest, onPageThumb } from "@/client/lib/browser-pool";
import {
  fileUrlOf,
  hostPathOfFileUrl,
  movedHostAddress,
} from "@/shared/file-url";
import { pathAfterMoves } from "@/shared/window/host-path";
import { mainClient } from "@/client/rpc/main-client";
import { expandHomePath } from "@instrument-org/shared";
import {
  browserTargetOf,
  type BrowserTargetId,
  BrowserTargetIdSchema,
  StoreId,
  type VisitId,
} from "@instrument-org/workspace/client";
import { getFileType } from "@/shared/get-file-type";
import { useStore } from "jotai";
import { noop } from "radashi";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useWindow } from "./context";
import { type PageHost, usePageHost } from "./page-hosts";
import { matchScreen } from "@/shared/window/window-href";
import { visitIdOf } from "@/shared/window/tab-history";
import {
  useWindowTabs,
  useWindowTabsChange,
  windowTabsAtom,
} from "./window-tabs";

/**
 * What a page drawn in a file tab's viewer moving means for the
 * tab around it:
 *
 * - `back`: the mouse's back button pressed over the page, or the back
 *   chord pressed in it, with nothing of the page's own behind it. The file
 *   is the start of the page's history, so the step is the tab's, back to
 *   where the file was opened from.
 * - `forward`: the same forward, with nothing of the page's own ahead of it:
 *   the tab's step forward.
 * - `file`: the page went to another file on the computer (a link, or a step
 *   through its own history), which the tab shows in the file's place, its
 *   tree following, without a step of the tab's own.
 * - `site`: a link took the page off the computer, and the tab becomes the
 *   page at that address.
 *
 * Anything else (the file itself, reloaded) is the tab
 * staying where it is.
 */
export type HostedPageStep =
  | undefined
  | { kind: "back" }
  | { kind: "forward" }
  | { kind: "file"; path: string }
  | { kind: "site"; url: string };

export function hostedPageStep(
  url: string,
  { fileUrl }: { fileUrl: string },
): HostedPageStep {
  if (url === "" || sameDocument(url, fileUrl)) {
    return undefined;
  }
  if (url === "about:blank") {
    return undefined;
  }
  const path = hostPathOfFileUrl(url);
  return path === undefined ? { kind: "site", url } : { kind: "file", path };
}

/**
 * Where a page on a file stands now, as a browser would show it: the file's
 * address with the query and fragment the page has gone to in itself.
 * Nothing when the guest is gone or on another file (a page
 * kept blank, or still loading the file it was sent to), whose address would
 * not be this file's.
 */
export function liveFileAddress(target: BrowserTargetId, path: string) {
  const url = getGuest(target)?.url();
  return url &&
    hostPathOfFileUrl(url) === expandHomePath(path, window.api.homeDir)
    ? url
    : undefined;
}

/** {@link liveFileAddress} for the page a file tab draws in its viewer, by the tab's id. */
export function liveHostedFileAddress(
  tabs: readonly WindowTab[],
  tabId: string,
  path: string,
) {
  const hosted = tabs.find(
    (tab) => isDrawnInTab(tab, tabId) && tab.kind === "page",
  );
  return hosted && liveFileAddress(browserTargetOf(visitIdOf(hosted)), path);
}

/**
 * Follows the guest of a page drawn inside a file tab and hands each move
 * that takes it off the file to the tab; see `hostedPageStep`. The mouse's
 * thumb buttons over the page walk the page's own history, and a step past
 * either end of it is the tab's. A page going on to a site starts its own history
 * there, since what came before it is the tab's.
 */
export function useHostedPageNavigation(
  target: BrowserTargetId | undefined,
  fileUrl: string | undefined,
  drawnIn: DrawnIn,
  onStep: (step: NonNullable<HostedPageStep>) => void,
) {
  const guest = useGuest(target);
  const latest = useRef({ drawnIn, fileUrl, onStep });
  useEffect(() => {
    latest.current = { drawnIn, fileUrl, onStep };
  });
  useEffect(() => {
    if (target === undefined || !guest) {
      return;
    }
    const onNavigate = () => {
      const { fileUrl: shown, onStep: step } = latest.current;
      if (shown === undefined) {
        return;
      }
      const url = guest.url();
      // A file the host sent the page to is the tab staying where it is,
      // however late it lands: walking a folder sends the next file before
      // the last has arrived. The page's history starts there, as a page
      // opened there would, so back from it is the tab's.
      if (tookHostLoad(target, url)) {
        guest.clearHistory();
        return;
      }
      const next = hostedPageStep(url, { fileUrl: shown });
      if (!next) {
        return;
      }
      // The tab's own history holds the file now, behind the page; the
      // guest's would hold it a second time.
      if (next.kind === "site") {
        void guest.leaveHistory({
          as: pageComingBack(latest.current.drawnIn, shown),
          url: shown,
        });
      }
      // A file of another kind takes the page away, so its history is kept
      // for back to the file before the tab moves.
      if (
        next.kind === "file" &&
        getFileType({ filename: next.path }) !== "html"
      ) {
        void guest
          .leaveHistory({
            as: pageComingBack(latest.current.drawnIn, shown),
            url: shown,
          })
          .then(() => {
            if (guest.url() === url) {
              latest.current.onStep(next);
            }
          });
        return;
      }
      step(next);
    };
    const stopNavigate = guest.on("did-navigate", onNavigate);
    const releaseThumbs = onPageThumb(target, (direction) => {
      if (!goGuest(target, direction) && latest.current.fileUrl !== undefined) {
        latest.current.onStep({ kind: direction });
      }
    });
    return () => {
      stopNavigate();
      releaseThumbs();
    };
  }, [guest, target]);
}

/**
 * Follows the guest of a page drawn as a preview of a file (the List's,
 * beside the folder) and hands each move that takes it off the file to
 * `onLeave`, which opens where it went somewhere of its own; the page goes
 * back to the file, since a preview shows what is selected and nothing else.
 */
export function useHostedPagePreview(
  target: BrowserTargetId | undefined,
  fileUrl: string | undefined,
  onLeave: (
    step: { kind: "file"; path: string } | { kind: "site"; url: string },
  ) => void,
) {
  const guest = useGuest(target);
  const latest = useRef({ fileUrl, onLeave });
  useEffect(() => {
    latest.current = { fileUrl, onLeave };
  });
  useEffect(() => {
    if (target === undefined || !guest) {
      return;
    }
    return guest.on("did-navigate", () => {
      const { fileUrl: shown } = latest.current;
      if (shown === undefined) {
        return;
      }
      const url = guest.url();
      // A file the folder sent the page to as the selection walked, however
      // late it lands.
      if (tookHostLoad(target, url)) {
        guest.clearHistory();
        return;
      }
      const next = hostedPageStep(url, { fileUrl: shown });
      if (next?.kind !== "file" && next?.kind !== "site") {
        return;
      }
      latest.current.onLeave(next);
      noteHostLoad(target, shown);
      void guest
        .load(shown)
        .then(() => {
          guest.clearHistory();
        })
        .catch(noop);
    });
  }, [guest, target]);
}

/**
 * The addresses a host sent each page to, oldest first, until the page's
 * navigation to each lands. Few are ever waiting, but a page whose host never
 * watches it (Quick Look's) keeps only the latest.
 */
const hostLoads = new Map<BrowserTargetId, string[]>();
const HOST_LOADS_KEPT = 8;
/**
 * The page each surface comes back to its file as, by the surface's member
 * (`drawnPageMember`): made up as the page before it left, so that page's
 * history is kept under it (`GuestHandle.leaveHistory`).
 */
const pagesComingBack = new Map<
  string,
  { closed?: string; id: StoreId.Tab; url: string }
>();

/** The target a surface's page comes back at `url` as, for the history of the one leaving to be kept under. */
export function pageComingBack(
  drawnIn: DrawnIn,
  url: string,
  closed?: string,
): BrowserTargetId {
  const id = StoreId.newTabId();
  pagesComingBack.set(drawnPageMember(drawnIn), {
    id,
    url,
    ...(closed === undefined ? {} : { closed }),
  });
  return browserTargetOf(id);
}

/** Whether a surface's page has a history waiting for it at `url`, by the surface's member. */
function isComingBack(member: string, url: string) {
  return pagesComingBack.get(member)?.url === url;
}

/** Takes the page a surface comes back as, if it comes back at `url`, by the surface's member. */
function takePageComingBack(member: string, url: string) {
  const page = pagesComingBack.get(member);
  pagesComingBack.delete(member);
  return page?.url === url ? page.id : undefined;
}

/**
 * Keeps what a page's history is before it closes, for its surface coming
 * back to the file: a step back and forward, or the tab reopened.
 */
function keepHistoryOf(id: string, target: BrowserTargetId, drawnIn: DrawnIn) {
  const path = hostPathOfFileUrl(getGuest(target)?.url() ?? "");
  // Only a tab's own page comes back (Quick Look's does not), and one whose
  // surface and tab both close it is kept once.
  if (
    path === undefined ||
    getFileType({ filename: path }) !== "html" ||
    !("tab" in drawnIn) ||
    pagesComingBack.get(drawnPageMember(drawnIn))?.closed === id
  ) {
    return;
  }
  const url = fileUrlOf(path);
  void mainClient.browser.keepHistory
    .call({
      as: pageComingBack(drawnIn, url, id),
      leaving: false,
      targetId: target,
      url,
    })
    .catch(() => {
      // The page comes back without its history, which nobody asked for.
    });
}

/** How long a page put away for a file of another kind is kept for the next page. */
const PARKED_PAGE_MS = 30_000;

/**
 * How many surfaces draw each page now, by the surface's member
 * (`drawnPageMember`). A surface drawn afresh (its tab moved to the other
 * side, its screen's router made again) goes and comes back in one commit,
 * and the one coming finds the page the one going left, so the one going
 * lets the page be.
 */
const hostsOfMember = new Map<string, number>();

function countHost(member: string, by: 1 | -1) {
  const count = (hostsOfMember.get(member) ?? 0) + by;
  if (count > 0) {
    hostsOfMember.set(member, count);
  } else {
    hostsOfMember.delete(member);
  }
}

function noteHostLoad(target: BrowserTargetId, url: string) {
  const loads = [...(hostLoads.get(target) ?? []), url];
  hostLoads.set(target, loads.slice(-HOST_LOADS_KEPT));
}

/**
 * Whether the page's navigation to `url` is one its host sent it on, taking
 * it and every one sent before it, which the page has gone past.
 */
function tookHostLoad(target: BrowserTargetId, url: string) {
  const loads = hostLoads.get(target) ?? [];
  const at = loads.findIndex((sent) => sameDocument(sent, url));
  if (at === -1) {
    return false;
  }
  hostLoads.set(target, loads.slice(at + 1));
  return true;
}

/**
 * The address with a place in its page (a query or a fragment a link named)
 * each surface's page was last sent to, by the surface's member. A surface drawn again at the
 * same address leaves the page wherever it has gone since; one asked for
 * another place sends it there.
 */
const placesSent = new Map<string, string>();

/** The place in its file an address names, from the `?` or `#` that starts it. */
const placeIn = (url: string | undefined) => /[?#].*/.exec(url ?? "")?.[0];

/**
 * Whether a surface's page, on its file already, is to go to the place in it
 * `url` names: one not the last it was sent to, wherever the file was then. A
 * file's address escapes a `?` or a `#` in its name, so one of them as written
 * starts the place.
 */
function isNewPlace(member: string, url: string) {
  const place = placeIn(url);
  return place !== undefined && placeIn(placesSent.get(member)) !== place;
}

/** Notes where a surface's page was sent, as `isNewPlace` reads it. */
function notePlaceSent(member: string, url: string) {
  if (/[?#]/.test(url)) {
    placesSent.set(member, url);
  } else {
    placesSent.delete(member);
  }
}

/**
 * Two addresses of one document: the same but for a fragment, or one file
 * however its path was escaped.
 */
function sameDocument(a: string, b: string) {
  const path = hostPathOfFileUrl(a);
  if (path !== undefined) {
    return path === hostPathOfFileUrl(b);
  }
  return a.replace(/#.*$/, "") === b.replace(/#.*$/, "");
}

/**
 * A page drawn inside a surface rather than as a tab of its own (a file's
 * page in its viewer, the page under Quick Look): a page at `url` drawn in
 * the surface (`drawnIn`), the one page the surface keeps, drawn into the
 * element handed to `setSlot`, and closed a while after `url` goes
 * (`PARKED_PAGE_MS`) or when the surface does. A tab handed to `release` outlives the surface, for a page that has
 * gone on to be a tab of the window's. `followFile` takes the page along with
 * its file, which another program renamed or moved, ahead of `url` saying so:
 * the page stays up, and main loads it from there, or leaves it for what was
 * typed in it.
 *
 * While the window's browser has not arrived (a window opening on a file),
 * the surface's page is left as it is, so a page kept from the last launch
 * is taken up rather than closed and opened again.
 */
export function useHostedPage({
  drawnIn,
  host,
  keepsPage,
  url,
}: {
  drawnIn: DrawnIn;
  host: Omit<PageHost, "into">;
  /** Whether the page outlives the surface, asked as the surface goes; without it the page closes then. */
  keepsPage?: () => boolean;
  url: string | undefined;
}) {
  const { browser } = useWindow();
  const { allTabs, close } = useWindowTabs();
  const change = useWindowTabsChange();
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const hasBrowser = browser !== null;
  // The surface by the member it is kept under, a string the effects and
  // the maps above can key on.
  const member = drawnPageMember(drawnIn);
  const pages = allTabs.filter(
    (tab) =>
      tab.drawnIn !== undefined && drawnPageMember(tab.drawnIn) === member,
  );
  const tabIds = pages.map((tab) => tab.id);
  const tabIdsKey = tabIds.join("\n");
  // The tabs as they stand now, for the way out: the cleanup below runs once,
  // long after the render that set it up.
  const tabIdsNow = useRef(tabIds);
  useEffect(() => {
    tabIdsNow.current = tabIdsKey.split("\n").filter(Boolean);
  }, [tabIdsKey]);
  // Each of those tabs' guests, by the tab's id, kept for the way out too.
  const targetsKey = pages
    .map((page) => `${page.id} ${visitIdOf(page)}`)
    .join("\n");
  const targetsNow = useRef(new Map<string, BrowserTargetId>());
  useEffect(() => {
    for (const pair of targetsKey.split("\n").filter(Boolean)) {
      const [id = "", visit = ""] = pair.split(" ");
      targetsNow.current.set(id, BrowserTargetIdSchema.parse(visit));
    }
  }, [targetsKey]);
  const targetOf = (id: string) => targetsNow.current.get(id);
  // One page at a time: the one opened replaces any before it. A page
  // already up goes on to the next address in its own guest, rather than a
  // guest being made for each file a folder is walked through.
  const parked = useRef<number | undefined>(undefined);
  // Where the page's file went, until `url` is there: what the guest says of
  // its address can still be the old one then.
  const fileMove = useRef<((address: string) => string) | undefined>(undefined);
  const showPage = useEffectEvent(() => {
    if (url !== undefined && !browser) {
      return;
    }
    window.clearTimeout(parked.current);
    parked.current = undefined;
    const moved = fileMove.current;
    fileMove.current = undefined;
    const current = pages.find(
      (tab) => tab.kind === "page" && tabIdsNow.current.includes(tab.id),
    );
    let kept: string | undefined;
    if (url !== undefined && browser) {
      // One with a history waiting comes back in a guest given that history,
      // which a guest that has loaded anything cannot be.
      if (current?.kind !== "page" || isComingBack(member, url)) {
        const returnAs = takePageComingBack(member, url);
        kept = browser.openOrFocus(url, {
          drawnIn,
          ...(returnAs === undefined ? {} : { returnAs }),
        });
      } else {
        // A page kept from the last launch at this address is taken up as
        // it is. The guest's own address goes first, since one kept while
        // a file of another kind was shown is blank.
        const stood =
          getGuest(browserTargetOf(visitIdOf(current)))?.url() || current.url;
        const shown =
          stood === undefined ? undefined : (moved?.(stood) ?? stood);
        if (
          shown === undefined ||
          !sameDocument(shown, url) ||
          isNewPlace(member, url)
        ) {
          noteHostLoad(browserTargetOf(visitIdOf(current)), url);
          browser.navigateTab(current.id, url);
        }
        kept = current.id;
      }
      notePlaceSent(member, url);
    } else if (url === undefined && current) {
      // A page put away for a file of another kind keeps its guest a while,
      // blank so nothing of it plays on out of sight, for the next page in a
      // folder being walked to go on in. Its history goes with what it
      // showed: back would otherwise walk the hidden guest onto the file it
      // left for, a video playing again where no one can see or stop it.
      const { id } = current;
      const target = browserTargetOf(visitIdOf(current));
      kept = id;
      const guest = getGuest(target);
      guest
        ?.load("about:blank")
        .then(() => {
          guest.clearHistory();
        })
        .catch(noop);
      parked.current = window.setTimeout(() => {
        parked.current = undefined;
        hostLoads.delete(target);
        close(id);
      }, PARKED_PAGE_MS);
    }
    for (const id of tabIdsNow.current) {
      if (id !== kept) {
        const target = targetOf(id);
        if (target !== undefined) {
          hostLoads.delete(target);
        }
        close(id);
      }
    }
  });
  // Once per page and surface; the browser handle is stable once it exists.
  useEffect(() => {
    showPage();
  }, [url, member, hasBrowser]);
  const closeAll = useEffectEvent(() => {
    // A page still on its file stays live in its guest when the surface
    // says so, for the surface coming back, or an agent, to take up; one put
    // away blank closes as it would have.
    if (parked.current === undefined && keepsPage?.() === true) {
      return;
    }
    window.clearTimeout(parked.current);
    for (const id of tabIdsNow.current) {
      const target = targetOf(id);
      if (target !== undefined) {
        keepHistoryOf(id, target, drawnIn);
        hostLoads.delete(target);
      }
      close(id);
    }
  });
  // On the way out alone, once the commit taking this surface away is
  // done: a surface for the same page mounted in it takes the page up.
  useEffect(() => {
    countHost(member, 1);
    return () => {
      countHost(member, -1);
      queueMicrotask(() => {
        if (hostsOfMember.has(member)) {
          window.clearTimeout(parked.current);
        } else {
          closeAll();
        }
      });
    };
  }, [member]);
  // A page put away stops being drawn at once. Its slot can outlive it, inside
  // a viewer fading out, and the guest stands apart from that fade: at full
  // strength, blank, over whatever the viewer is giving way to.
  usePageHost(member, { ...host, into: url === undefined ? null : slot });
  return {
    followFile: (move: { from: string; to: string }) => {
      const page = pages[0];
      if (
        page?.kind !== "page" ||
        getFileType({ filename: move.to }) !== "html"
      ) {
        return;
      }
      const where = pathAfterMoves([move]);
      const moved = (address: string) => movedHostAddress(address, where);
      fileMove.current = moved;
      if (page.url !== undefined) {
        change("patchPage", page.id, { url: moved(page.url) });
      }
      void mainClient.browser.movePage
        .call({ ...move, targetId: browserTargetOf(visitIdOf(page)) })
        .catch(() => {
          // The page stays as it is, and loads from there when next opened.
        });
    },
    release: (tabId: string) => {
      tabIdsNow.current = tabIdsNow.current.filter((id) => id !== tabId);
    },
    setSlot,
    /** The page's tab, once the surface has one. */
    tabId: url === undefined ? undefined : tabIds[0],
    /** That tab's guest. */
    targetId:
      url === undefined || pages[0] === undefined
        ? undefined
        : browserTargetOf(visitIdOf(pages[0])),
  };
}

/**
 * The HTML file a tab draws as its page: a Files tab standing on a page's
 * file, not asked for its source. Nothing for any other tab.
 */
export function pageFileOfTab(tab: WindowTab | undefined) {
  if (tab?.kind !== "screen") {
    return undefined;
  }
  const screen = matchScreen(tab.href);
  if (
    screen.kind !== "computer" ||
    screen.file === undefined ||
    new URLSearchParams(tab.href.split("?")[1]).has("source")
  ) {
    return undefined;
  }
  return getFileType({ filename: screen.file }) === "html"
    ? screen.file
    : undefined;
}

/**
 * Whether the page a file tab draws in its viewer outlives the
 * viewer going: while the tab still stands on a page's file. A group draws
 * only the tab up, so the viewer goes whenever another tab comes up; the
 * guest stays live in the pool under its page tab, for the viewer coming back
 * and for an agent driving the file's page, which is the tab's own.
 */
export function keepsHostedPage(tabs: readonly WindowTab[], tabId: string) {
  const tab = tabs.find((each) => each.id === tabId);
  return tab?.group !== undefined && pageFileOfTab(tab) !== undefined;
}

/**
 * The pages kept live for file tabs ({@link keepsHostedPage}) whose tab has
 * since closed or gone on from a page's file. A tab counts as closed only
 * once it was `seen`, so a page whose tab the window has not read yet is
 * left alone.
 */
export function strandedHostedPages(
  tabs: readonly WindowTab[],
  seen: ReadonlySet<string>,
) {
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));
  return tabs.flatMap((page) => {
    const owner = ownerOfDrawnPage(page);
    if (owner === undefined || !seen.has(owner)) {
      return [];
    }
    return pageFileOfTab(byId.get(owner)) === undefined ? [page.id] : [];
  });
}

/** Closes the window's {@link strandedHostedPages} as they come about. */
export function useCloseStrandedHostedPages() {
  const { allTabs, close } = useWindowTabs();
  const seen = useRef(new Set<string>());
  const closeStranded = useEffectEvent((tabs: readonly WindowTab[]) => {
    for (const tab of tabs) {
      if (tab.drawnIn === undefined) {
        seen.current.add(tab.id);
      }
    }
    for (const id of strandedHostedPages(tabs, seen.current)) {
      const page = tabs.find((tab) => tab.id === id);
      if (page !== undefined) {
        const target = browserTargetOf(visitIdOf(page));
        if (page.drawnIn !== undefined) {
          keepHistoryOf(id, target, page.drawnIn);
        }
        hostLoads.delete(target);
      }
      close(id);
    }
  });
  useEffect(() => {
    closeStranded(allTabs);
  }, [allTabs]);
}

/** {@link keepsHostedPage} for a file tab's viewer, read from the window's tabs as the viewer goes. */
export function useKeepsHostedPage(tabId: string) {
  const store = useStore();
  return () => keepsHostedPage(store.get(windowTabsAtom).tabs, tabId);
}

/**
 * The page an agent drives in a tab: a page tab's own, the page a tab on a
 * page's file already has, or, for one that has none yet, where to open it.
 * Nothing for any other screen. This is where a tab's id meets the guest
 * an agent drives in it: the agent names the tab by the tab's own id
 * whichever it is, and the page's id is only for driving it.
 */
export function agentPageOfTab(
  tabs: readonly WindowTab[],
  tab: WindowTab,
): { id: VisitId } | { open: { drawnIn: DrawnIn; url: string } } | undefined {
  if (tab.kind === "page") {
    return { id: visitIdOf(tab) };
  }
  const file = pageFileOfTab(tab);
  if (file === undefined) {
    return undefined;
  }
  const page = tabs.find(
    (entry) => isDrawnInTab(entry, tab.id) && entry.kind === "page",
  );
  return page
    ? { id: visitIdOf(page) }
    : { open: { drawnIn: { tab: tab.id }, url: fileUrlOf(file) } };
}

/**
 * The page a tab draws, by its id: a page tab's own, or the page a file
 * tab's viewer draws ({@link agentPageOfTab}). Nothing for any other screen,
 * or a file tab whose page is not open yet.
 */
export function pageIdOfTab(
  tabs: readonly WindowTab[],
  tab: WindowTab,
): VisitId | undefined {
  const page = agentPageOfTab(tabs, tab);
  return page !== undefined && "id" in page ? page.id : undefined;
}

/**
 * The id of the tab a page is drawn in, which the person sees it as: the
 * file tab whose viewer draws it, else the page's own.
 */
export function tabIdOfPage(page: Pick<WindowTab, "drawnIn" | "id">): string {
  return ownerOfDrawnPage(page) ?? page.id;
}

/**
 * Where a file tab's page going to `url` takes the tab when no viewer of the
 * tab is drawn to take the step itself (`useHostedPageNavigation`): a tab
 * behind another, whose page an agent drives. Only a move to another file or
 * off the computer is the tab's; nothing for a page of no file tab's, or one
 * a viewer draws now.
 */
export function undrawnHostedStep(
  tabs: readonly WindowTab[],
  {
    isDrawn = (drawnIn) => hostsOfMember.has(drawnPageMember(drawnIn)),
    pageId,
    url,
  }: {
    isDrawn?: (drawnIn: DrawnIn) => boolean;
    pageId: string;
    url: string;
  },
):
  | undefined
  | {
      owner: string;
      step: { kind: "file"; path: string } | { kind: "site"; url: string };
    } {
  const drawnIn = tabs.find((tab) => tab.id === pageId)?.drawnIn;
  const owner =
    drawnIn === undefined ? undefined : ownerOfDrawnPage({ drawnIn });
  if (owner === undefined || drawnIn === undefined || isDrawn(drawnIn)) {
    return undefined;
  }
  const file = pageFileOfTab(tabs.find((tab) => tab.id === owner));
  if (file === undefined) {
    return undefined;
  }
  const step = hostedPageStep(url, { fileUrl: fileUrlOf(file) });
  return step?.kind === "file" || step?.kind === "site"
    ? { owner, step }
    : undefined;
}
