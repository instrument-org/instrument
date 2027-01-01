import { visitIdOf } from "@/shared/window/tab-history";
import { closedTabsOf, newestFirst } from "@/shared/window/closed-entry";
import { joinTabGroups } from "@/shared/window/tab-members";
import { noteRestored } from "@/electron-main/browser-view/history-intents";
import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import { publisher } from "@/electron-main/rpc/publisher";
import { captureServerException } from "@/electron-main/lib/capture-server-exception";
import { browserSessionDir } from "@/electron-main/lib/main-place";
import { type KeptFile, type TabGuestOpen } from "@/shared/kept-state";
import { CdpCommandTimeoutError } from "@instrument-org/workspace/browser";
import {
  AbsolutePathSchema,
  type BrowserTargetId,
  browserTargetOrNull,
  parseBrowserTargetId,
  type VisitId,
} from "@instrument-org/workspace/schemas";
import ms from "ms";

import { logger } from "../../lib/electron-logger";
import { countPageTabsWith, noteLoad } from "../../lib/load-note";
import { type ClosedEntry } from "./closed-list";
import { everyClosedEntry, everyKeptTabs, onTabGroupsKept } from "./kept-state";
import { isHistoryOff } from "./preferences";
import { tabMembersIn } from "./tab-service";

/**
 * A page's guest lives as long as its tab: the main process, which keeps the
 * tabs, makes the guest of a page tab as an ask opens it (`makeTabGuest`)
 * and ends the guest of every page tab that goes, whichever window or agent
 * closed it and whichever window hosts the guest. A tab stays while any group
 * holds it, a window's own pages included, as what it shows or as a step back
 * or forward in a tab's history.
 *
 * A guest no tab has held yet is an agent's page still opening, or a blank
 * one that has not gone anywhere, which is kept as it has (`agentPages`) and
 * ends with whoever asked for it, so it is left alone.
 */

/** How many tabs that went are remembered, for a guest that comes up after its tab went. */
const GONE_KEPT = 4096;

/**
 * The visits kept anywhere, by the id each goes by, which is a page's
 * guest's: what each tab shows (`up`) and the visits back and forward in
 * its history (`steps`).
 */
export function keptTabIds(
  kept: readonly { file: KeptFile; keys: Record<string, unknown> }[],
) {
  const up = new Set<VisitId>();
  const steps = new Set<VisitId>();
  for (const { file, keys } of kept) {
    for (const tab of joinTabGroups(new Map(tabMembersIn(file, keys))).tabs) {
      up.add(visitIdOf(tab));
      for (const visit of [...(tab.past ?? []), ...(tab.future ?? [])]) {
        steps.add(visitIdOf(visit));
      }
    }
  }
  return { steps, up };
}

/** Whether a tab in a group, or one drawn inside a surface, shows a page or has it a step away in its history. */
export function isPageInTab(targetId: BrowserTargetId): boolean {
  return everyKeptTabs().some(({ file, keys }) =>
    joinTabGroups(new Map(tabMembersIn(file, keys))).tabs.some(
      (tab) =>
        (tab.group !== undefined || tab.drawnIn !== undefined) &&
        [tab, ...(tab.past ?? []), ...(tab.future ?? [])].some(
          (visit) => browserTargetOrNull(visitIdOf(visit)) === targetId,
        ),
    ),
  );
}

/** How many page tabs are kept anywhere, a discarded page's included and not the steps of a tab's history. */
function keptPageTabCount(
  kept: readonly { file: KeptFile; keys: Record<string, unknown> }[],
) {
  const pages = new Set<string>();
  for (const { file, keys } of kept) {
    for (const tab of joinTabGroups(new Map(tabMembersIn(file, keys))).tabs) {
      if (tab.kind === "page") {
        pages.add(tab.id);
      }
    }
  }
  return pages.size;
}

/** What following the tabs remembers between runs. */
export interface TabGuestsMemo {
  /** Every visit kept as of the last run. */
  held: ReadonlySet<VisitId>;
  /** Visits that went, newest last, whose guest is to end whenever it comes up. */
  gone: ReadonlySet<VisitId>;
}

export const NO_TAB_GUESTS: TabGuestsMemo = {
  gone: new Set(),
  held: new Set(),
};

/**
 * The guests to end for the tabs kept now: every live guest of a tab that has
 * gone, this run or before, the tab no longer kept anywhere. A tab kept again
 * (a step forward back onto a page) is no longer gone. What is kept of pages
 * whose guests have gone is ended by the same rule, a closed tab that can
 * come back counting as kept.
 */
export function guestsToEnd({
  held,
  live,
  memo,
}: {
  held: ReadonlySet<VisitId>;
  live: ReadonlySet<BrowserTargetId>;
  memo: TabGuestsMemo;
}): { end: BrowserTargetId[]; memo: TabGuestsMemo } {
  const gone = new Set([...memo.gone].filter((id) => !held.has(id)));
  for (const id of memo.held) {
    if (!held.has(id)) {
      gone.delete(id);
      gone.add(id);
    }
  }
  while (gone.size > GONE_KEPT) {
    const [oldest] = gone;
    if (oldest === undefined) {
      break;
    }
    gone.delete(oldest);
  }
  const end = [...gone].flatMap((id) => {
    const target = browserTargetOrNull(id);
    return target !== null && live.has(target) ? [target] : [];
  });
  return { end, memo: { gone, held } };
}

/**
 * How many closes, newest first, keep their pages' histories for a reopen:
 * as many as Chrome does, fewer than the closed list has, since every history
 * saved is in one file written whole.
 */
const REOPENS_WITH_HISTORY = 25;

/** The pages of the tabs closed last, each tab's steps back and forward included; none for a person who keeps no history. */
export function reopenablePages(closed: readonly ClosedEntry[]): Set<VisitId> {
  return new Set(
    newestFirst(closed)
      .slice(0, REOPENS_WITH_HISTORY)
      .flatMap(closedTabsOf)
      .flatMap((tab) =>
        [tab, ...(tab.past ?? []), ...(tab.future ?? [])].map(visitIdOf),
      ),
  );
}

/**
 * Ends each page's guest as its tab goes, and tells the browser which pages
 * are kept only as a step of a tab's history (`put-away-sound.ts`). Run as
 * the tabs or the guests change, once for all that changed together.
 */
export function followTabsWithGuests() {
  let memo = NO_TAB_GUESTS;
  let keptMemo = NO_TAB_GUESTS;
  // What calls off forgetting each page nothing can bring back.
  const forgetting = new Map<BrowserTargetId, () => void>();
  const ending = new Set<BrowserTargetId>();
  let isWaiting = false;
  const run = async () => {
    isWaiting = false;
    const manager = getBrowserViewManager();
    const { steps, up } = keptTabIds(everyKeptTabs());
    const live = new Set(
      (await manager.browser.listTargets()).flatMap((target) => {
        const id = parseBrowserTargetId(target.id);
        return id === null ? [] : [id];
      }),
    );
    const held = new Set([...up, ...steps]);
    const next = guestsToEnd({ held, live, memo });
    memo = next.memo;
    const reopenable = isHistoryOff()
      ? new Set<VisitId>()
      : reopenablePages(everyClosedEntry());
    const comesBack = new Set([...held, ...reopenable]);
    const nextKept = guestsToEnd({
      held: comesBack,
      live: new Set(manager.keptPages()),
      memo: keptMemo,
    });
    keptMemo = nextKept.memo;
    const kept = new Set(nextKept.end);
    for (const [target, callOff] of forgetting) {
      if (!kept.has(target)) {
        forgetting.delete(target);
        callOff();
      }
    }
    for (const target of kept) {
      if (!forgetting.has(target)) {
        forgetting.set(target, manager.forgetKeptPage(target));
      }
    }
    for (const target of next.end) {
      if (ending.has(target)) {
        continue;
      }
      ending.add(target);
      logger.info(`Closing the page of a tab that went, targetId=${target}`);
      // One on no closed list can still come back, by the Undo of the delete
      // of the chat it closed with.
      void (
        isHistoryOff()
          ? manager.browser.closeTarget(target)
          : manager.closeForReopen(target)
      ).finally(() => {
        ending.delete(target);
      });
    }
    const putAway = new Set(
      [...steps].flatMap((visit) =>
        up.has(visit) ? [] : (browserTargetOrNull(visit) ?? []),
      ),
    );
    manager.setGuestsPutAway([...live].filter((target) => putAway.has(target)));
    noteLoad();
  };
  countPageTabsWith(() => keptPageTabCount(everyKeptTabs()));
  const schedule = () => {
    if (isWaiting) {
      return;
    }
    isWaiting = true;
    setImmediate(() => {
      void run().catch((error: unknown) => {
        logger.error("Could not follow the tabs with their pages", error);
      });
    });
  };
  onTabGroupsKept(schedule);
  void (async () => {
    for await (const _ of publisher.subscribe("browser.targets-changed")) {
      schedule();
    }
  })();
}

/** How a window tab's guest opens: where it goes, and the window that mounts it. */
interface GuestOpening {
  /** Whether the page may play sound; every guest starts muted. */
  allowSound?: boolean;
  /** The window that mounts the guest, by its web contents, and whether it takes one another window has. */
  host?: { take?: "always" | "parked"; webContentsId: number };
  /** Where the tab stood, which a guest that comes up blank goes back to. */
  restoreUrl?: string;
  targetId: BrowserTargetId;
  /** The address the tab was opened at. */
  url?: string;
}

/**
 * How many opens at an address are under way for each target, from the
 * moment the open arrives until its load is answered. A window opening a tab
 * at a page also draws that tab, and a tab drawn with no guest asks for a
 * restore of the same target at the same moment. The restore stands aside:
 * it would load the guest a second time and mark the person's own visit as a
 * reopening, which the history leaves out.
 */
const pagesOnTheirWay = new Map<BrowserTargetId, number>();

/**
 * Notes that a page the person asked for is on its way to `targetId`; the
 * function it returns says it arrived or failed.
 */
function pageOnItsWay(targetId: BrowserTargetId): () => void {
  pagesOnTheirWay.set(targetId, (pagesOnTheirWay.get(targetId) ?? 0) + 1);
  return () => {
    const left = (pagesOnTheirWay.get(targetId) ?? 1) - 1;
    if (left === 0) {
      pagesOnTheirWay.delete(targetId);
    } else {
      pagesOnTheirWay.set(targetId, left);
    }
  };
}

/**
 * Makes (or reuses) the guest of a window tab and sends it where the tab is:
 * `url` when the tab was opened at an address, else back to the page it last
 * stood on, `restoreUrl` where nothing is kept for it. A guest is made once
 * per tab, so an agent's later commands reuse the same page, cookies and
 * debugger. Rejects when no guest could be made; a load that fails once the
 * guest is up is reported, never thrown, since the tab is open as asked and
 * only came up blank.
 *
 * All of it is main's own, whatever the workspace's host process is doing.
 */
export async function openTabGuest(opening: GuestOpening): Promise<void> {
  const { allowSound, host, restoreUrl, targetId, url } = opening;
  const manager = getBrowserViewManager();
  // Noted before the attach, so a restore of the same target sent beside
  // this open, as a window drawing the tab it just opened sends one, finds
  // it there and stands aside.
  const arrived = url === undefined ? undefined : pageOnItsWay(targetId);
  try {
    await manager.browser.createTarget(
      targetId,
      AbsolutePathSchema.parse(browserSessionDir()),
      host,
      url === undefined ? restoreUrl : undefined,
    );
    if (allowSound === true) {
      manager.allowSound(targetId);
    }
    await sendToItsPage(opening);
  } finally {
    arrived?.();
  }
}

/**
 * Loads the page of `opening` in its guest: `url` whatever the guest is on,
 * since it is the page the person just asked for, else `restoreUrl` where the
 * guest is blank, so a page already up is never disturbed, nor one on its way
 * back to its history, which the load would end. A popup's page
 * goes where its opener sent it, and stays blank where that was a file, which
 * loading the address again would download twice. Reports a failure.
 */
async function sendToItsPage({ restoreUrl, targetId, url }: GuestOpening) {
  const manager = getBrowserViewManager();
  try {
    if (url !== undefined) {
      await manager.loadPage(targetId, url);
      return;
    }
    if (restoreUrl === undefined || restoreUrl === "about:blank") {
      return;
    }
    const targets = await manager.browser.listTargets();
    if (
      targets.find(({ id }) => id === targetId)?.url !== "about:blank" ||
      manager.isComingBack(targetId) ||
      manager.popupOf(targetId) !== null ||
      pagesOnTheirWay.has(targetId)
    ) {
      return;
    }
    noteRestored(targetId, restoreUrl);
    await manager.loadPage(targetId, restoreUrl);
  } catch (error) {
    // A load that timed out is a slow server rather than a bug, and carries
    // on in the guest, so only other failures are reported. A tab closed
    // while its load was in flight fails it too, and is gone as asked.
    if (
      !(error instanceof CdpCommandTimeoutError) &&
      manager.browser.getTargetMeta(targetId) !== null
    ) {
      captureServerException(error);
    }
  }
}

/**
 * Opens the guest of a page tab an ask opened (`openTabGuest`), mounted in
 * the window `host` names by its web contents, where the open says
 * (`TabGuestOpen`): a page already loaded goes nowhere.
 *
 * The open has asked the browser for the guest by the time this returns, so
 * an agent's `restore`, which waits for the guest, finds this one already on
 * its way with its window and its kept history.
 */
export function makeTabGuest(guest: TabGuestOpen, host: number | undefined) {
  const targetId = browserTargetOrNull(guest.id);
  if (targetId === null) {
    return;
  }
  const { restoreUrl, url } = guest.isLoaded ? {} : guest;
  const made = openTabGuest({
    ...(guest.allowSound === undefined ? {} : { allowSound: guest.allowSound }),
    ...(host === undefined ? {} : { host: { webContentsId: host } }),
    ...(restoreUrl === undefined ? {} : { restoreUrl }),
    targetId,
    ...(url === undefined ? {} : { url }),
  })
    .then(() =>
      url === undefined && restoreUrl === undefined
        ? undefined
        : pageArrived(targetId),
    )
    .catch((error: unknown) => {
      logger.warn(
        `Could not open the page of a tab, targetId=${targetId}`,
        error,
      );
    })
    .finally(() => {
      if (guestsOnTheWay.get(targetId) === made) {
        guestsOnTheWay.delete(targetId);
      }
    });
  guestsOnTheWay.set(targetId, made);
}

/**
 * How long main waits at most for a guest's page to commit once its load was
 * answered or its history given back, before it stops counting the guest as
 * on its way.
 */
const PAGE_ARRIVAL_WAIT_MS = ms("30 seconds");

/**
 * Resolves once the guest of `targetId` is on a page other than the blank
 * one it attaches on, or once it has gone; after `PAGE_ARRIVAL_WAIT_MS` at
 * most, for a page that failed to load.
 */
function pageArrived(targetId: BrowserTargetId): Promise<void> {
  const manager = getBrowserViewManager();
  const isThere = () => {
    const address = manager.browser.getTargetAddress(targetId);
    return address === undefined
      ? manager.browser.getTargetMeta(targetId) === null
      : address !== "" && address !== "about:blank";
  };
  if (isThere()) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let isSettled = false;
    const stops: (() => void)[] = [];
    const settle = () => {
      isSettled = true;
      for (const stop of stops.splice(0)) {
        stop();
      }
      resolve();
    };
    const keep = (stop: () => void) => {
      if (isSettled) {
        stop();
      } else {
        stops.push(stop);
      }
    };
    const timer = setTimeout(settle, PAGE_ARRIVAL_WAIT_MS);
    keep(() => {
      clearTimeout(timer);
    });
    keep(
      manager.onGuestsChanged(() => {
        if (isThere()) {
          settle();
        }
      }),
    );
    keep(manager.onTargetDestroyed(targetId, settle));
  });
}

/** The guests `makeTabGuest` is making, by target, each until the browser has taken its first address, or failed. */
const guestsOnTheWay = new Map<BrowserTargetId, Promise<void>>();

/** Whether `makeTabGuest` is making the target's guest, for a tab just opened. */
export function isGuestOnTheWay(targetId: BrowserTargetId) {
  return guestsOnTheWay.has(targetId);
}

/**
 * Resolves once a guest `makeTabGuest` is making has taken its first
 * address, or failed, and at once for any other; after `waitMs` at most.
 * Its document may still be loading.
 */
export async function guestArrived(
  targetId: BrowserTargetId,
  waitMs: number,
): Promise<void> {
  const made = guestsOnTheWay.get(targetId);
  if (made === undefined) {
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    made,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, waitMs);
    }),
  ]);
  clearTimeout(timer);
}
