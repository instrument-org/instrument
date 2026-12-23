import { keepListening } from "@/client/lib/keep-listening";
import { rpcClient } from "@/client/rpc/client";
import { closedPictureKeys } from "@/shared/tab-pictures";
import { safe } from "@orpc/client";
import { useAtomValue, useStore } from "jotai";
import { useEffect, useRef } from "react";

import { recentlyClosedAtom } from "./app-tabs";
import { dropPictures } from "./tab-pictures";
import { openPictureKeysAtom } from "./window-tabs";

/**
 * Keeps the pictures to what there is: one goes with its tab or group, or
 * with the closed entry that kept it. Main reads every window's tabs and
 * closed lists and whether history is saved, so it sweeps what an earlier
 * run left and has the last word on what goes. Whatever it throws away, for
 * this window or for any other reason, goes from this window's memory too.
 */
export function usePictureHousekeeping() {
  const store = useStore();
  const open = useAtomValue(openPictureKeysAtom);
  const recentlyClosed = useAtomValue(recentlyClosedAtom);
  const previous =
    useRef<Record<"closed" | "open", ReadonlySet<string>>>(undefined);
  useEffect(() => {
    void safe(rpcClient.tabPictures.sweep.call());
    const controller = new AbortController();
    void keepListening({
      signal: controller.signal,
      start: (signal) =>
        rpcClient.tabPictures.events.thrownAway.call(undefined, { signal }),
      onEach: ({ urls }) => {
        dropPictures(store, urls);
      },
    });
    return () => {
      controller.abort();
    };
  }, [store]);
  useEffect(() => {
    const closed = new Set(recentlyClosed.flatMap(closedPictureKeys));
    const before = previous.current;
    previous.current = { closed, open };
    const gone = [
      ...new Set([...(before?.open ?? []), ...(before?.closed ?? [])]),
    ].filter(
      (key) =>
        !open.has(key) && (before?.open.has(key) === true || !closed.has(key)),
    );
    if (gone.length > 0) {
      void safe(
        rpcClient.tabPictures.forget.call({
          closed: gone.filter((key) => closed.has(key)),
          keys: gone,
        }),
      );
    }
  }, [open, recentlyClosed]);
}
