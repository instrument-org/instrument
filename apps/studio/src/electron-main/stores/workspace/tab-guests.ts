import { visitIdOf } from "@/shared/window/tab-history";
import { joinTabGroups } from "@/shared/window/tab-members";
import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import { publisher } from "@/electron-main/rpc/publisher";
import { browserSessionDir } from "@/electron-main/lib/main-place";
import {
  isHostRunStarted,
  isInHostProcess,
  postToHost,
  whenHostReady,
} from "@/electron-main/lib/workspace-host-client";
import { getWorkspaceRun } from "@/electron-main/lib/workspace-run";
import { type KeptFile, type TabGuestOpen } from "@/shared/kept-state";
import {
  type BrowserTargetId,
  browserTargetOrNull,
  createTabGuestTarget,
  type InboxMessage,
  openTabGuest,
  parseBrowserTargetId,
  type VisitId,
} from "@instrument-org/workspace/electron";
import ms from "ms";

import { logger } from "../../lib/electron-logger";
import { countPageTabsWith, noteLoad } from "../../lib/load-note";
import { everyKeptTabs, onTabGroupsKept } from "./kept-state";
import { tabMembersIn } from "./tab-service";

/**
 * A page's guest lives as long as its tab: the main process, which keeps the
 * tabs, makes the guest of a page tab as an ask opens it (`makeTabGuest`)
 * and ends the guest of every page tab that goes, whichever window or agent
 * closed it and whichever window hosts the guest. A tab stays while any group
 * holds it, a window's own pages included, as what it shows or as a step back
 * or forward in a tab's history.
 *
 * A guest no tab has held yet is an agent's page that has not gone anywhere,
 * which gets its tab as it does, and is the agent's to close, so it is left
 * alone.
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
 * (a step forward back onto a page) is no longer gone.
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
 * Ends each page's guest as its tab goes, and tells the browser which pages
 * are kept only as a step of a tab's history (`put-away-sound.ts`). Run as
 * the tabs or the guests change, once for all that changed together.
 */
export function followTabsWithGuests() {
  let memo = NO_TAB_GUESTS;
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
    const next = guestsToEnd({
      held: new Set([...up, ...steps]),
      live,
      memo,
    });
    memo = next.memo;
    for (const target of next.end) {
      if (ending.has(target)) {
        continue;
      }
      ending.add(target);
      logger.info(`Closing the page of a tab that went, targetId=${target}`);
      void manager.browser.closeTarget(target).finally(() => {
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

/**
 * Makes the guest of a page tab an ask opened, mounted in the window `host`
 * names by its web contents, and sends it where the open says
 * (`TabGuestOpen`). Nothing before the workspace has started, whose browser
 * the guest is; the tab's page is opened when it is shown then.
 *
 * The open has asked the browser for the guest by the time this returns:
 * an agent bringing back a tab whose page was let go asks for the same
 * guest itself right after its restore is answered, and has to find this
 * one already on its way with its window and its kept history.
 *
 * Where the workspace runs in its host process, main makes the guest in its
 * own browser and tells the host the rest (`makeTabGuestForHost`).
 */
export function makeTabGuest(guest: TabGuestOpen, host: number | undefined) {
  if (isInHostProcess()) {
    makeTabGuestForHost(guest, host);
    return;
  }
  const run = getWorkspaceRun();
  const targetId = browserTargetOrNull(guest.id);
  if (run.kind !== "started" || !run.workspaceConfig || targetId === null) {
    return;
  }
  const { workspaceConfig, workspaceRef } = run;
  const made = openTabGuest(openOf(guest, host, targetId), {
    browser: workspaceConfig.browser,
    captureException: workspaceConfig.captureException,
    register: (target) => {
      workspaceRef.send({
        type: "registerBrowserTarget",
        value: { targetId: target },
      });
    },
  })
    .then(() => {
      if (guest.allowSound) {
        getBrowserViewManager().allowSound(targetId);
      }
    })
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

/** How the guest of `guest` opens, in the window `host` names: a page already loaded goes nowhere. */
function openOf(
  guest: TabGuestOpen,
  host: number | undefined,
  targetId: BrowserTargetId,
) {
  return {
    ...(host === undefined ? {} : { host: { webContentsId: host } }),
    ...(guest.restoreUrl === undefined || guest.isLoaded
      ? {}
      : { restoreUrl: guest.restoreUrl }),
    targetId,
    ...(guest.url === undefined || guest.isLoaded ? {} : { url: guest.url }),
  };
}

/**
 * `makeTabGuest` where the workspace runs in its host process: main makes
 * the guest in its own browser, in its own browser profile, and once it
 * has attached tells the started run to send it where the open says
 * (`openTabGuest`). Told after the attach, so the host never registers a
 * guest that failed to attach; and before main answers anything that
 * waited on it (an agent's `createTarget` for the same tab, a window's
 * restore), which the host holds until it has applied the message. A guest
 * that attaches after its run ended is told to the next run once it has
 * started. Nothing while no run has started, as before the start.
 */
function makeTabGuestForHost(guest: TabGuestOpen, host: number | undefined) {
  const targetId = browserTargetOrNull(guest.id);
  if (!isHostRunStarted() || targetId === null) {
    return;
  }
  const open = openOf(guest, host, targetId);
  const manager = getBrowserViewManager();
  const made = createTabGuestTarget(open, {
    browser: manager.browser,
    sessionDir: browserSessionDir(),
  })
    .then(() => {
      const message: InboxMessage = {
        targetId,
        type: "openTabGuest",
        ...(open.restoreUrl === undefined
          ? {}
          : { restoreUrl: open.restoreUrl }),
        ...(open.url === undefined ? {} : { url: open.url }),
      };
      if (isHostRunStarted()) {
        postToHost(message);
      } else {
        void whenHostReady().then(() => {
          postToHost(message);
        });
      }
      if (guest.allowSound) {
        manager.allowSound(targetId);
      }
      return open.url === undefined && open.restoreUrl === undefined
        ? undefined
        : pageArrived(targetId);
    })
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
 * How long main waits at most for the page the host sends a guest main
 * made to, before it stops counting the guest as on its way.
 */
const PAGE_ARRIVAL_WAIT_MS = ms("30 seconds");

/**
 * Resolves once the guest of `targetId` is on a page other than the blank
 * one it attaches on, as the host's navigate or restore commits, or once it
 * has gone; after `PAGE_ARRIVAL_WAIT_MS` at most, for a page that failed to
 * load or a message its run never applied.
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

/** The guests `makeTabGuest` is making, by target, each until its first page has loaded or failed. */
const guestsOnTheWay = new Map<BrowserTargetId, Promise<void>>();

/**
 * Resolves once a guest `makeTabGuest` is making has loaded its first page,
 * or failed, and at once for any other; after `waitMs` at most.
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
