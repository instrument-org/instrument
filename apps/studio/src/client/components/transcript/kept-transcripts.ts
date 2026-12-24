import { useScreenVisit } from "@/client/components/window/screen-visit";
import { keptByTab } from "@/client/lib/kept-by-tab";
import { StoreId } from "@instrument-org/workspace/client";
import { useEffect, useState } from "react";

import { type KeptRows } from "../ui/scroll-owner/far-rows";
import { type ReadingPlace } from "../ui/scroll-owner/reading-place";
import { KeptOpen } from "./kept-open";

/**
 * What a transcript goes back to as its tab comes back up, since it is drawn
 * afresh each time (`kept-screens.ts`): where its reader was in it, how tall
 * the turns far from there were, so they come back as boxes, and what the
 * reader had opened. Kept only for a reader who left it above its end; one
 * left at its end opens at its end.
 */
export interface KeptTranscript {
  readonly open: KeptOpen;
  /** Where the reader is, written as they scroll; none at the end. */
  place: ReadingPlace | undefined;
  readonly rows: KeptRows;
}

interface OfSession {
  kept: KeptTranscript;
  sessionId: StoreId.Session;
}

/** Each tab's, by the visit and the session it shows. */
const transcripts = keptByTab<Map<string, OfSession>>();

function newTranscript(): KeptTranscript {
  return {
    open: new KeptOpen(),
    place: undefined,
    rows: { boxed: new Map(), states: new Map() },
  };
}

/**
 * What the transcript of `sessionId` keeps in the tab it is drawn in, as it
 * was left there or new. Outside a tab of a group it lasts as long as the
 * component does.
 */
export function useKeptTranscript(sessionId: StoreId.Session): KeptTranscript {
  const visit = useScreenVisit();
  const tabId = visit?.tabId;
  const key = `${visit?.visitId ?? ""}:${sessionId}`;
  const find = () => ({
    kept:
      (tabId === undefined
        ? undefined
        : transcripts.get(tabId)?.get(key)?.kept) ?? newTranscript(),
    key,
    tabId,
  });
  const [current, setCurrent] = useState(find);
  let shown = current;
  if (current.key !== key || current.tabId !== tabId) {
    shown = find();
    setCurrent(shown);
  }
  const { kept } = shown;
  useEffect(() => {
    if (tabId === undefined) {
      return;
    }
    const ofTab = transcripts.get(tabId) ?? new Map<string, OfSession>();
    ofTab.set(key, { kept, sessionId });
    transcripts.set(tabId, ofTab);
    return () => {
      if (kept.place === undefined) {
        ofTab.delete(key);
      }
    };
  }, [kept, key, sessionId, tabId]);
  return kept;
}

/** The turns readers of `sessionId` are at, in every tab, by the message each starts with. */
export function turnsReadIn(sessionId: StoreId.Session): StoreId.Message[] {
  return [...transcripts.values()].flatMap((ofTab) =>
    [...ofTab.values()].flatMap(({ kept, sessionId: of }) => {
      const turn = StoreId.MessageSchema.safeParse(kept.place?.turn);
      return of === sessionId && turn.success ? [turn.data] : [];
    }),
  );
}
