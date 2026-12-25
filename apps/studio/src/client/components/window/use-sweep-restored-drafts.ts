import { draftsLoadedAtom, removeDraftAtom } from "@/client/drafts/store";
import { type Draft, isOnItsWay } from "@/shared/drafts";
import { rpcClient } from "@/client/rpc/client";
import { useAtomValue, useSetAtom } from "jotai";
import { useEffect, useEffectEvent, useRef } from "react";
import { isWorthKeeping } from "./tab-groups";

export function useSweepRestoredDrafts(drafts: Draft[]) {
  const draftsLoaded = useAtomValue(draftsLoadedAtom);
  const removeDraft = useSetAtom(removeDraftAtom);
  // A draft with no words is not kept, so one left over from a launch goes.
  // Once, over what was restored, once main has read the drafts: before
  // then every draft looks gone.
  const isSwept = useRef(false);
  const sweepRestored = useEffectEvent(() => {
    // A reply waiting in a chat's box is kept by the chat, not by a window
    // of its own, so nothing here takes one away. Nor one on its way: a crash
    // may have left its words nowhere else, and `settleSentDraftsAtLaunch`
    // finishes it or gives it back.
    const isKept = (draft: Draft) =>
      draft.chatId !== undefined || isOnItsWay(draft) || isWorthKeeping(draft);
    // A draft's folder goes with it, and what was pasted into it. Once a launch,
    // since a window opening later finds another's new chat box as empty as these.
    void rpcClient.window.takeLaunchSweep.call().then((isFirstUp) => {
      if (isFirstUp) {
        for (const draft of drafts) {
          if (!isKept(draft)) {
            void removeDraft(draft.id);
          }
        }
      }
    });
  });
  useEffect(() => {
    if (draftsLoaded && !isSwept.current) {
      isSwept.current = true;
      sweepRestored();
    }
  }, [draftsLoaded]);
}
