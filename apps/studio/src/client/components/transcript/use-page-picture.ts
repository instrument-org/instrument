import { useGuest } from "@/client/hooks/use-browser-targets";
import { useTargetAgentLastAt } from "@/client/hooks/use-target-agent-activity";
import { getGuest } from "@/client/lib/browser-pool";
import { rpcClient } from "@/client/rpc/client";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { safe } from "@orpc/client";
import { useAtomValue, useStore } from "jotai";
import { selectAtom } from "jotai/utils";
import { isEqual } from "radashi";
import { useEffect, useMemo, useRef, useState } from "react";

import { type WindowTab } from "@/shared/window/window-tab";

import { pagePictureKey } from "@/shared/tab-pictures";
import {
  holdPictures,
  readPictures,
  type TabPicture,
  tabPicturesAtom,
  useTabPictures,
} from "../window/tab-pictures";

/**
 * The least time between one picture of a page and the next, and so how long
 * a card keeps each up: a run through many pages reads as steady progress.
 */
const APART_MS = 2000;

/** How long after a page loads, moves or renames itself its picture is taken. */
const CHANGE_SETTLE_MS = 300;

/** The longest further changes put that off, so a page always changing has a picture. */
const LONGEST_SETTLE_MS = 700;

/**
 * How long after an agent's last command in a page its picture is taken: one
 * command of the agent's arrives as a burst, and the page redraws after.
 */
const AGENT_SETTLE_MS = 1000;

/** How long after a picture that could not be taken, as when the page moved meanwhile, it is asked for again. */
const RETRY_MS = 150;

/** How many pictures in a row may fail before the next change is waited for. */
const RETRIES = 5;

/** Two addresses for one page, whatever their fragment or a trailing slash. */
const sameAddress = (one: string, other: string) => {
  const plain = (url: string) => url.replace(/#.*$/, "").replace(/\/+$/, "");
  return plain(one) === plain(other);
};

/** Whether a picture shows the page at `page`; any does for a tab with no address yet. */
const isOf = (picture: TabPicture | undefined, page: string | undefined) =>
  picture !== undefined &&
  (page === undefined || sameAddress(picture.shows, page));

/** The page picture on hand under `key`. */
function usePictureOnHand(key: string): TabPicture | undefined {
  return useAtomValue(
    useMemo(() => selectAtom(tabPicturesAtom, (held) => held.get(key)), [key]),
  );
}

/** How long the page a tab is on may go without a picture before a card shows it all the same. */
const HOLD_MS = 4000;

/** How many of the pages a tab was on last a card knows by name, for a picture that comes once the tab has left. */
const RECENT_PAGES = 10;

/** A page as a card shows it, and its picture. */
interface Shown<Page> {
  page: Page;
  picture?: string;
}

/**
 * What a card shows of the tab a session is in: the newest picture taken of
 * it, with the name and icon of the page in that picture, which the tab may
 * have left by then. The two are kept together, so one page's picture is
 * never under another's name, and stay up until there is a picture to follow
 * them. A page still without a picture after `HOLD_MS` is shown without one,
 * and another tab's page at once.
 */
export function useShownPage<Page extends { pictureOf: string; url?: string }>(
  page: Page | undefined,
): Shown<Page> | undefined {
  const picture = usePictureOnHand(pagePictureKey(page?.pictureOf ?? ""));
  const [recent, setRecent] = useState<readonly Page[]>([]);
  const isLatest = ({ pictureOf, url }: Page) =>
    pictureOf === page?.pictureOf && url === page.url;
  // A page come back to has no name or icon until it loads, so it keeps those it had.
  const newest = page && { ...recent.find(isLatest), ...page };
  if (newest && !isEqual(recent[0], newest)) {
    setRecent(
      [newest, ...recent.filter((each) => !isLatest(each))].slice(
        0,
        RECENT_PAGES,
      ),
    );
  }
  const [last, setLast] = useState<Shown<Page>>();
  const pictured = recent.find(
    ({ pictureOf, url }) => pictureOf === page?.pictureOf && isOf(picture, url),
  );
  if (picture && pictured) {
    const next = { page: pictured, picture: picture.url };
    if (!isEqual(last, next)) {
      setLast(next);
    }
  }
  // None on hand where there was one: it was thrown away, as with cleared history.
  if (
    picture === undefined &&
    last !== undefined &&
    last.page.pictureOf === page?.pictureOf
  ) {
    setLast(undefined);
  }
  const at = page?.url;
  const [overdue, setOverdue] = useState<string>();
  const isOther =
    last !== undefined &&
    last.page.pictureOf === page?.pictureOf &&
    last.page.url !== at;
  useEffect(() => {
    if (!isOther) {
      return;
    }
    const timer = setTimeout(() => {
      setOverdue(at);
    }, HOLD_MS);
    return () => {
      clearTimeout(timer);
      setOverdue(undefined);
    };
  }, [at, isOther]);
  if (page === undefined) {
    return undefined;
  }
  return last?.page.pictureOf === page.pictureOf && !(isOther && overdue === at)
    ? last
    : { page };
}

/** The page picture on hand under `key`, one of `page` read back from the main process as that page comes up here. */
function useKeptPicture(
  key: string,
  page: string | undefined,
): TabPicture | undefined {
  const store = useStore();
  useEffect(() => {
    if (page !== undefined) {
      void readPictures(store, [{ key, shows: page }]);
    }
  }, [key, page, store]);
  return usePictureOnHand(key);
}

/**
 * A picture already kept of a page out of sight, at the address its tab has
 * now: the one taken as a chat worked in it, else the one taken while the tab
 * was up in the window. It takes none, since a page out of sight is soon put to
 * sleep and has no frame to give.
 */
export function useKeptPagePicture(
  tab: Extract<WindowTab, { kind: "page" }>,
): string | undefined {
  const page = tab.url ?? tab.openedUrl;
  const kept = useKeptPicture(pagePictureKey(tab.id), page);
  const seen = useTabPictures([tab]).get(tab.id);
  return kept !== undefined && kept.shows === page ? kept.url : seen;
}

/**
 * Takes pictures of a tab's page for `useShownPage` while a card of it is up:
 * once its guest is ready, shortly after the page loads, moves or renames
 * itself, and after an agent's commands in it, at least `APART_MS` apart. One
 * that could not be taken is asked for again a few times. Every picture the
 * main process hands back is kept: it answers nothing for a capture a newer
 * one replaced.
 */
export function useTakePagePictures({
  page,
  tab,
  targetId,
}: {
  /** The tab's address, whose kept picture is read back. */
  page: string | undefined;
  tab: string;
  targetId: BrowserTargetId;
}) {
  const store = useStore();
  const key = pagePictureKey(tab);
  useKeptPicture(key, page);
  const guest = useGuest(targetId);
  const changed = useRef<() => void>(undefined);
  useEffect(() => {
    if (!guest) {
      return;
    }
    let isOver = false;
    let due: ReturnType<typeof setTimeout> | undefined;
    // On `performance.now()`: when the waiting picture was first asked for,
    // and when the next may be taken.
    let askedAt = 0;
    let freeAt = 0;
    let misses = 0;
    const ask = (settleMs: number) => {
      const now = performance.now();
      if (due === undefined) {
        askedAt = now;
      }
      clearTimeout(due);
      const settled = Math.min(now + settleMs, askedAt + LONGEST_SETTLE_MS);
      due = setTimeout(take, Math.max(settled, freeAt) - now);
    };
    const take = () => {
      due = undefined;
      // A guest not ready yet has nothing drawn to take; its load asks again.
      const webContentsId = getGuest(targetId)?.webContentsId;
      if (webContentsId === undefined) {
        return;
      }
      freeAt = performance.now() + APART_MS;
      void safe(
        rpcClient.tabPictures.takePage.call({ key, webContentsId }),
      ).then(({ data: taken }) => {
        if (taken) {
          misses = 0;
          void holdPictures(store, [taken]);
          return;
        }
        misses += 1;
        if (!isOver && misses <= RETRIES) {
          freeAt = 0;
          ask(RETRY_MS);
        }
      });
    };
    const change = () => {
      misses = 0;
      ask(CHANGE_SETTLE_MS);
    };
    changed.current = change;
    const stops = (
      [
        "did-stop-loading",
        "did-navigate-in-page",
        "page-title-updated",
      ] as const
    ).map((event) => guest.on(event, change));
    // The page as it stands when its guest is ready, before anything changes it.
    change();
    return () => {
      isOver = true;
      changed.current = undefined;
      clearTimeout(due);
      for (const stop of stops) {
        stop();
      }
    };
  }, [guest, key, store, targetId]);
  const agentAt = useTargetAgentLastAt(targetId);
  useEffect(() => {
    if (agentAt === undefined) {
      return;
    }
    const settled = setTimeout(() => {
      changed.current?.();
    }, AGENT_SETTLE_MS);
    return () => {
      clearTimeout(settled);
    };
  }, [agentAt]);
}
