import { type WindowTab } from "@/client/atoms/window";
import { canShowInPlaceOf, showInPlaceOf } from "@/client/lib/browser-pool";
import { hostPathOfFileUrl } from "@/client/lib/file-url";
import { rpcClient } from "@/client/rpc/client";
import {
  type BrowserTargetId,
  browserTargetOf,
} from "@instrument-org/workspace/client";
import { type QueryClient } from "@tanstack/react-query";
import { startTransition } from "react";

/**
 * A press on a page tab puts the page up in the next frame, from the press
 * itself, while the render that switches tabs runs as a transition behind
 * it: the browser pool stands the pressed page's guest over the slot the
 * page up is shown in and parks that one (`showInPlaceOf`), and the render's
 * slots then find both where they want them (`settlePress`). Only a switch
 * the render will draw exactly so takes it; every other one renders first,
 * as before.
 */

type PageTab = Extract<WindowTab, { kind: "page" }>;

/** What a press on a side's tab knows of the window as it is drawn. */
export type PressFacts = {
  /** The tab pressed. */
  arriving: undefined | WindowTab;
  /** Whether the arriving page has a sheet over it (a sign-in, a certificate, a screen to share); undefined when that is not known. */
  isAsking: boolean | undefined;
  /** Whether the window is waiting beneath a tab being carried off, which shows no page. */
  isBeneath: boolean;
  /** Whether the arriving page is viewed as a device, at a size of its own. */
  isEmulated: boolean;
  /** Whether the side pressed in is the one with the keyboard, in the group on screen in the window's tab up, which is where the window's page slot is. */
  isSideUp: boolean;
  /** The tab the side has up. */
  leaving: undefined | WindowTab;
};

/**
 * The two pages a press swaps ahead of the render, when it is a press from
 * one page tab to another on the side the window's page slot is in, and the
 * render would show the arriving page bare over that slot: not a file's page
 * (which brings its own tray or editor), not one under a sheet, not one
 * viewed as a device. What the pool alone knows (asleep, gone, covered by a
 * load error, shown elsewhere) `canShowInPlaceOf` says.
 */
export function pagesToSwap({
  arriving,
  isAsking,
  isBeneath,
  isEmulated,
  isSideUp,
  leaving,
}: PressFacts): undefined | { arriving: PageTab; leaving: PageTab } {
  if (
    !isSideUp ||
    isBeneath ||
    isEmulated ||
    isAsking !== false ||
    arriving?.kind !== "page" ||
    leaving?.kind !== "page" ||
    arriving.id === leaving.id ||
    hostPathOfFileUrl(arriving.url) !== undefined ||
    hostPathOfFileUrl(leaving.url) !== undefined
  ) {
    return undefined;
  }
  return { arriving, leaving };
}

/**
 * Whether a page has a sheet over it, from the lists the page's panel reads,
 * as they stand in the cache; undefined while one has never been read.
 */
export function isPageAsking(
  queries: QueryClient,
  targetId: BrowserTargetId,
): boolean | undefined {
  const lists = [
    queries.getQueryData<{ targetId: BrowserTargetId }[]>(
      rpcClient.browser.live.signIns.experimental_liveOptions().queryKey,
    ),
    queries.getQueryData<{ targetId: BrowserTargetId }[]>(
      rpcClient.browser.live.certificateRequests.experimental_liveOptions()
        .queryKey,
    ),
    queries.getQueryData<{ targetId: BrowserTargetId }[]>(
      rpcClient.browser.live.screenShares.experimental_liveOptions().queryKey,
    ),
  ];
  if (lists.some((list) => list === undefined)) {
    return undefined;
  }
  return lists.some((list) => list?.some((each) => each.targetId === targetId));
}

/**
 * Selects the pressed tab, putting its page up from the press when
 * `pagesToSwap` and the pool allow: the selection is then a transition, so
 * the frame showing the page is drawn before the render, and the leaving
 * tab's row (its address, reload and controls, all still the leaving page's
 * until the render) takes no input meanwhile. Otherwise the selection is the
 * ordinary synchronous one.
 */
export function selectPressedTab({
  isUp,
  layoutWidth,
  leavingScreen,
  select,
  swap,
}: {
  /** Whether the window's tabs have the arriving tab up, read live. */
  isUp: () => boolean;
  /** The arriving page's slot's (see showOverSlot). */
  layoutWidth: number | undefined;
  /** The leaving tab's screen, whose row belongs to the leaving page until the render. */
  leavingScreen: HTMLElement | null;
  select: () => void;
  swap: ReturnType<typeof pagesToSwap>;
}) {
  const arriving = swap && browserTargetOf(swap.arriving.id);
  const leaving = swap && browserTargetOf(swap.leaving.id);
  if (
    arriving === undefined ||
    leaving === undefined ||
    !canShowInPlaceOf(arriving, leaving)
  ) {
    select();
    return;
  }
  startTransition(select);
  // The tabs change at once, the render after: a selection refused leaves
  // the page up as it is.
  if (!isUp()) {
    return;
  }
  const isQuieted = leavingScreen !== null && !leavingScreen.inert;
  const isShown = showInPlaceOf(arriving, leaving, {
    isUp,
    layoutWidth,
    onSettled: () => {
      if (isQuieted) {
        leavingScreen.inert = false;
      }
    },
  });
  if (isShown && isQuieted) {
    leavingScreen.inert = true;
  }
}
