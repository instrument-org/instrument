import { useGuest } from "@/client/hooks/use-browser-targets";
import { useTargetAgentLastAt } from "@/client/hooks/use-target-agent-activity";
import { getGuest } from "@/client/lib/browser-pool";
import { rpcClient } from "@/client/rpc/client";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { safe } from "@orpc/client";
import { useAtomValue, useStore } from "jotai";
import { selectAtom } from "jotai/utils";
import { isEqual } from "radashi";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { type WindowTab } from "@/shared/window/window-tab";

import { pagePictureKey } from "@/shared/tab-pictures";
import {
  holdPictures,
  readPictures,
  type TabPicture,
  tabPicturesAtom,
  useTabPictures,
} from "../window/tab-pictures";

/** How long after a page loads, moves, or renames itself its picture is taken. */
const CHANGE_SETTLE_MS = 500;

/**
 * How long after an agent's last command in a page its picture is taken: one
 * command of the agent's arrives as a burst, and the page redraws after.
 */
const AGENT_SETTLE_MS = 1000;

/** How long after a picture that could not be taken, while none is shown, it is asked for again. */
const RETRY_MS = 2000;

/** How many pictures in a row may fail, while none is shown, before the next change is waited for. */
const RETRIES = 3;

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

/** How long a page a card has moved on to may go without a picture before the card shows it all the same. */
const HOLD_MS = 3000;

/**
 * The page a card shows for the one a session is at: that page once there is
 * a picture of it, and until then the last page the card had a picture of, as
 * a browser keeps a page up until the next one draws. A run through many
 * pages, each gone within a second or two, so goes from picture to picture
 * with no blank card between. A page still without a picture after `HOLD_MS`
 * is shown without one, and another tab's page at once.
 */
export function useHeldPage<Page extends { pictureOf: string; url?: string }>(
  page: Page | undefined,
): Page | undefined {
  const picture = usePictureOnHand(pagePictureKey(page?.pictureOf ?? ""));
  const isPictured = page !== undefined && isOf(picture, page.url);
  const [last, setLast] = useState<Page>();
  if (isPictured && !isEqual(last, page)) {
    setLast(page);
  }
  const at = page?.url;
  const [overdue, setOverdue] = useState<string>();
  const isHeld =
    !isPictured &&
    last !== undefined &&
    last.pictureOf === page?.pictureOf &&
    overdue !== at;
  useEffect(() => {
    if (!isHeld) {
      return;
    }
    const timer = setTimeout(() => {
      setOverdue(at);
    }, HOLD_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [at, isHeld]);
  return isHeld ? last : page;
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
 * A picture of the page at `page`, taken of the tab as it stands `at` its
 * address, once its guest is
 * ready, again shortly after it loads, moves or renames itself and after each
 * agent command in it, and again a few times while none of this page could be
 * taken yet. Every picture the main process hands back is kept: it answers
 * nothing for a capture a newer one replaced, so a newer capture that fails
 * never hides an older one that worked. A picture of any address but `page`
 * is never shown, so a card never draws one page's picture under another's
 * name.
 */
export function usePagePicture({
  at,
  page,
  tab,
  targetId,
}: {
  at: string | undefined;
  page: string | undefined;
  tab: string;
  targetId: BrowserTargetId;
}): string | undefined {
  const store = useStore();
  const key = pagePictureKey(tab);
  const picture = useKeptPicture(key, at);
  const guest = useGuest(targetId);
  // Captures asked for and not yet answered, failures in a row since the page
  // last changed, the one retry waiting, and whether the card is still up.
  const inFlight = useRef(0);
  const misses = useRef(0);
  const retry = useRef<ReturnType<typeof setTimeout>>(undefined);
  const isMounted = useRef(false);
  const capture = useRef((_asked: { isRetry: boolean }) => {});
  useLayoutEffect(() => {
    capture.current = ({ isRetry }) => {
      clearTimeout(retry.current);
      if (!isRetry) {
        misses.current = 0;
      }
      // A guest not ready yet has nothing drawn to take; its arrival asks again.
      const webContentsId = getGuest(targetId)?.webContentsId;
      if (webContentsId === undefined) {
        return;
      }
      inFlight.current += 1;
      // The main process keeps the newest picture that worked and answers
      // nothing for one a newer capture already replaced, so every picture
      // that comes back is the one to show.
      void safe(
        rpcClient.tabPictures.takePage.call({ key, webContentsId }),
      ).then(({ data: taken }) => {
        inFlight.current -= 1;
        if (taken) {
          misses.current = 0;
          void holdPictures(store, [taken]);
          return;
        }
        // A capture still on its way answers for this one, which may only
        // have been replaced by it.
        if (inFlight.current > 0 || !isMounted.current) {
          return;
        }
        misses.current += 1;
        if (
          misses.current <= RETRIES &&
          !isOf(store.get(tabPicturesAtom).get(key), at)
        ) {
          clearTimeout(retry.current);
          retry.current = setTimeout(() => {
            capture.current({ isRetry: true });
          }, RETRY_MS);
        }
      });
    };
  });
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      clearTimeout(retry.current);
    };
  }, []);
  useEffect(() => {
    if (!guest) {
      return;
    }
    let pending: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(pending);
      pending = setTimeout(() => {
        capture.current({ isRetry: false });
      }, CHANGE_SETTLE_MS);
    };
    const stops = (
      [
        "did-stop-loading",
        "did-navigate",
        "did-navigate-in-page",
        "page-title-updated",
      ] as const
    ).map((event) => guest.on(event, soon));
    // The page as it stands when its guest is ready, before anything changes it.
    soon();
    return () => {
      for (const stop of stops) {
        stop();
      }
      clearTimeout(pending);
    };
  }, [guest]);
  const agentAt = useTargetAgentLastAt(targetId);
  useEffect(() => {
    if (agentAt === undefined) {
      return;
    }
    const pending = setTimeout(() => {
      capture.current({ isRetry: false });
    }, AGENT_SETTLE_MS);
    return () => {
      clearTimeout(pending);
    };
  }, [agentAt]);
  return isOf(picture, page) ? picture?.url : undefined;
}
