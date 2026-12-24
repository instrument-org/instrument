import { useScreenVisit } from "@/client/components/window/screen-visit";
import { keptByTab } from "@/client/lib/kept-by-tab";
import {
  StoreId,
  type TranscriptMessage,
} from "@instrument-org/workspace/client";
import { useEffect, useState, useSyncExternalStore } from "react";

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
  readonly seenReply: SeenReply;
}

/** A reply's message, null for a transcript with none, and undefined while that is not known. */
export type NewestReply = StoreId.Message | null | undefined;

/** The newest reply there was when the reader was last at the end (`newestReply`). */
class SeenReply {
  private reply: NewestReply;
  private readonly listeners = new Set<() => void>();

  get = () => this.reply;

  see(reply: NewestReply) {
    this.reply = reply;
    for (const listener of this.listeners) {
      listener();
    }
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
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
    seenReply: new SeenReply(),
  };
}

/**
 * The message the newest reply ended on, told by its own record rather than by
 * whether the chat is at work, which a transcript just drawn has yet to hear.
 * A step that goes on to more work is not one, nor a turn the person stopped.
 */
export function newestReply(
  messages: readonly TranscriptMessage[],
): StoreId.Message | null {
  const reply = messages.findLast(
    ({ metadata, role }) =>
      role === "assistant" &&
      metadata.finishedAt !== undefined &&
      metadata.finishReason !== "tool-calls" &&
      metadata.finishReason !== "aborted",
  );
  return reply?.id ?? null;
}

/**
 * Whether a reply landed since the reader of `kept` was last at the end. Being
 * there is having no place kept, which holds from the first render, before the
 * scroller has measured anything.
 */
export function useHasUnseenReply({
  isAtEnd,
  kept,
  newest,
}: {
  isAtEnd: boolean;
  kept: KeptTranscript;
  newest: NewestReply;
}): boolean {
  const { seenReply } = kept;
  const seen = useSyncExternalStore(seenReply.subscribe, seenReply.get);
  useEffect(() => {
    if (isAtEnd && kept.place === undefined && newest !== undefined) {
      seenReply.see(newest);
    }
  }, [isAtEnd, kept, newest, seenReply]);
  return (
    !isAtEnd && seen !== undefined && newest !== undefined && newest !== seen
  );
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
