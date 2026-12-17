import { visitIdOf } from "@/shared/window/tab-history";
import { type WindowTab } from "@/shared/window/window-tab";
import {
  canShowInPlaceOf,
  hasFailedLoad,
  showInPlaceOf,
} from "@/client/lib/browser-pool";
import { hostPathOfFileUrl } from "@/shared/file-url";
import { rpcClient } from "@/client/rpc/client";
import {
  type BrowserTargetId,
  browserTargetOf,
} from "@instrument-org/workspace/client";
import { type QueryClient, type QueryKey } from "@tanstack/react-query";
import { startTransition } from "react";

import { type PageCover, pageCoverOf } from "./page-cover";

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
  /** What covers the arriving page (`pageCoverOf`), "none" for nothing; undefined when that is not known. */
  cover: "none" | PageCover | undefined;
  /** Whether the window is waiting beneath a tab being carried off, which shows no page. */
  isBeneath: boolean;
  /** Whether the arriving page is viewed as a device, at a size of its own. */
  isEmulated: boolean;
  /** Whether the side pressed in has the window's page stage, as the window's placement last put it (`page-placement.ts`), in the group on screen. */
  isSideUp: boolean;
  /** The tab the side has up. */
  leaving: undefined | WindowTab;
};

/**
 * The two pages a press swaps ahead of the render, when it is a press from
 * one page tab to another on the side the window's page stage is in, and the
 * render would show the arriving page bare over its panel's slot: not a file's page
 * (which brings its own tray or editor), not one a notice covers, not one
 * viewed as a device. What the pool alone knows (asleep, gone, shown
 * elsewhere) `canShowInPlaceOf` says.
 */
export function pagesToSwap({
  arriving,
  cover,
  isBeneath,
  isEmulated,
  isSideUp,
  leaving,
}: PressFacts): undefined | { arriving: PageTab; leaving: PageTab } {
  if (
    !isSideUp ||
    isBeneath ||
    isEmulated ||
    cover !== "none" ||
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
 * What covers a page (`pageCoverOf`), from the lists the page's panel reads
 * as they stand in the cache and the pool's word on its last load; undefined
 * while a list has never been read.
 */
export function pageCoverNow(
  queries: QueryClient,
  targetId: BrowserTargetId,
): "none" | PageCover | undefined {
  const named = (queryKey: QueryKey) =>
    queries
      .getQueryData<{ targetId: BrowserTargetId }[]>(queryKey)
      ?.some((each) => each.targetId === targetId);
  const signIns = named(
    rpcClient.browser.live.signIns.experimental_liveOptions().queryKey,
  );
  const certificates = named(
    rpcClient.browser.live.certificateRequests.experimental_liveOptions()
      .queryKey,
  );
  const shares = named(
    rpcClient.browser.live.screenShares.experimental_liveOptions().queryKey,
  );
  const dialog = named(
    rpcClient.browser.live.pageDialogs.experimental_liveOptions().queryKey,
  );
  const hangs = queries.getQueryData<BrowserTargetId[]>(
    rpcClient.browser.live.pageHangs.experimental_liveOptions().queryKey,
  );
  if (
    signIns === undefined ||
    certificates === undefined ||
    shares === undefined ||
    dialog === undefined ||
    hangs === undefined
  ) {
    return undefined;
  }
  return (
    pageCoverOf({
      dialog,
      hang: hangs.includes(targetId),
      isAsking: signIns || certificates || shares,
      loadError: hasFailedLoad(targetId),
    }) ?? "none"
  );
}

/** A tab drawn chosen in its strip ahead of the render, with the tab its side drew up when it was pressed. */
export type ChosenAhead = { from: string | undefined; id: string };

/**
 * The tab a press put up ahead of the render, while the side still draws
 * up the tab it was pressed from; none once a render has drawn another.
 */
export function pressedAhead(
  ahead: ChosenAhead | undefined,
  up: string | undefined,
): string | undefined {
  return ahead !== undefined && ahead.from === up ? ahead.id : undefined;
}

/**
 * Selects the pressed tab, putting its page up from the press when
 * `pagesToSwap` and the pool allow: the selection is then a transition, so
 * the frame showing the page is drawn before the render, and the leaving
 * tab's row (its address, reload and controls, all still the leaving page's
 * until the render) takes no input meanwhile, and the strip is told to draw
 * the arriving tab chosen in the same frame (`markChosen`). Otherwise the
 * selection is the ordinary synchronous one.
 */
export function selectPressedTab({
  isUp,
  layoutWidth,
  leavingScreen,
  markChosen,
  select,
  swap,
}: {
  /** Whether the window's tabs have the arriving tab up, read live. */
  isUp: () => boolean;
  /** The arriving page's slot's (see showOverSlot). */
  layoutWidth: number | undefined;
  /** The leaving tab's screen, whose row belongs to the leaving page until the render. */
  leavingScreen: null | Pick<HTMLElement, "inert">;
  /**
   * Told true once the arriving page is up ahead of the render, for an
   * urgent update that draws its tab chosen in the strip, and false when a
   * render undoes the press. A press that held is left for the strip to drop
   * once it draws another tab up.
   */
  markChosen: (isChosen: boolean) => void;
  select: () => void;
  swap: ReturnType<typeof pagesToSwap>;
}) {
  const arriving = swap && browserTargetOf(visitIdOf(swap.arriving));
  const leaving = swap && browserTargetOf(visitIdOf(swap.leaving));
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
    onSettled: (isSwitched) => {
      if (isQuieted) {
        leavingScreen.inert = false;
      }
      // A switch that held leaves the strip to draw the arriving tab up as
      // its own render reaches it, which can be a commit after this one.
      if (!isSwitched) {
        markChosen(false);
      }
    },
  });
  if (!isShown) {
    return;
  }
  if (isQuieted) {
    leavingScreen.inert = true;
  }
  markChosen(true);
}
