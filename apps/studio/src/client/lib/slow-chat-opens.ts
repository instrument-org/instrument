import { rpcClient } from "@/client/rpc/client";
import {
  CHAT_OPEN_STEPS,
  type ChatOpenStep,
  type SlowChatOpen,
} from "@/shared/slow-chat-open";
import { type ChatId } from "@instrument-org/workspace/client";
import { useEffect, useEffectEvent } from "react";

import { afterNextPaint } from "./tab-view-state";

/** A chat that comes up within this is not logged. */
export const SLOW_OPEN_MS = 1000;

/** A chat still not up after this is logged as it stands, since it may never be. */
export const STILL_OPENING_MS = 10_000;

/** An input handled longer ago than this is not what brought a chat up. */
const INPUT_RECENT_MS = 500;

type Input = {
  /** When the person did it, which is before a busy window hears of it. */
  at: number;
  by: NonNullable<SlowChatOpen["by"]>;
  handledAt: number;
  /** Whether its handlers may still be running. */
  isHandling: boolean;
};

/** The chat coming up, until its turns are on screen or another takes its place. */
type Opening = {
  askedAt: number;
  chat: ChatId;
  input: Input | undefined;
  isDrawing: boolean;
  reached: Map<ChatOpenStep, number>;
  still: ReturnType<typeof setTimeout>;
};

let opening: Opening | undefined;
let lastInput: Input | undefined;

/**
 * Tells main when a chat is slow to come up in this window, and which part
 * of it was: the window hearing of the press, drawing the chat's screen,
 * waiting on each read, or drawing what came. A chat left before it was up
 * is told of too, since that is what a person who can't switch chats does.
 * `subscribe` calls back as the chat the window has up changes, which is
 * before anything of it is drawn.
 */
export function watchSlowChatOpens({
  chatUp,
  subscribe,
}: {
  chatUp: () => ChatId | undefined;
  subscribe: (onChange: () => void) => () => void;
}) {
  const heard = new AbortController();
  for (const by of ["click", "keydown", "pointerdown"] as const) {
    window.addEventListener(
      by,
      (event) => {
        const input = {
          at: event.timeStamp,
          by,
          handledAt: performance.now(),
          isHandling: true,
        };
        lastInput = input;
        // oxlint-disable-next-line studio/no-loose-timers -- the handlers all run before this, however long they take
        setTimeout(() => {
          input.isHandling = false;
          input.handledAt = performance.now();
        }, 0);
      },
      { capture: true, passive: true, signal: heard.signal },
    );
  }
  // A hidden window draws no frames, so how long a chat takes there says nothing.
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) {
        forget();
      }
    },
    { signal: heard.signal },
  );
  let up = chatUp();
  const unsubscribe = subscribe(() => {
    const next = chatUp();
    if (next === up) {
      return;
    }
    up = next;
    if (opening) {
      report(opening, "left");
      forget();
    }
    if (next !== undefined && !document.hidden) {
      begin(next);
    }
  });
  return () => {
    heard.abort();
    unsubscribe();
    forget();
    lastInput = undefined;
  };
}

function begin(chat: ChatId) {
  const askedAt = performance.now();
  const begun: Opening = {
    askedAt,
    chat,
    input:
      lastInput &&
      (lastInput.isHandling || askedAt - lastInput.handledAt < INPUT_RECENT_MS)
        ? lastInput
        : undefined,
    isDrawing: false,
    reached: new Map(),
    still: setTimeout(() => {
      report(begun, "still");
    }, STILL_OPENING_MS),
  };
  opening = begun;
}

function forget() {
  clearTimeout(opening?.still);
  opening = undefined;
}

/**
 * Says a chat's screen has come as far as `step`, once `isReached`. `readAt`
 * is when a step that waits on a read had it (a query's `dataUpdatedAt`), so
 * the drawing that follows is not counted as waiting.
 */
export function useChatOpenStep(
  chat: ChatId,
  step: ChatOpenStep,
  { isReached = true, readAt }: { isReached?: boolean; readAt?: number } = {},
) {
  const reach = useEffectEvent(() => {
    if (opening?.chat !== chat || opening.reached.has(step)) {
      return;
    }
    opening.reached.set(
      step,
      readAt === undefined
        ? performance.now()
        : readAt - performance.timeOrigin,
    );
    if (step === "turns" && !opening.isDrawing) {
      opening.isDrawing = true;
      endOnceDrawn(opening);
    }
  });
  useEffect(() => {
    if (isReached) {
      reach();
    }
  }, [chat, isReached, step]);
}

/** Ends an opening once the frame with its turns is on screen. */
function endOnceDrawn(drawing: Opening) {
  void afterNextPaint().then(() => {
    if (opening === drawing) {
      report(drawing, "shown");
      forget();
    }
  });
}

function report(of: Opening, outcome: SlowChatOpen["outcome"]) {
  const now = performance.now();
  const from = of.input?.at ?? of.askedAt;
  if (now - from < SLOW_OPEN_MS) {
    return;
  }
  const parts: SlowChatOpen["parts"] = [];
  let since = from;
  const spend = (
    name: SlowChatOpen["parts"][number]["name"],
    until: number,
  ) => {
    // What a chat already held was read before it was asked for.
    const at = Math.min(now, Math.max(since, until));
    parts.push({ ms: Math.round(at - since), name });
    since = at;
  };
  if (of.input) {
    spend("press", of.askedAt);
  }
  let waiting: SlowChatOpen["waiting"] = "draw";
  for (const step of CHAT_OPEN_STEPS) {
    const at = of.reached.get(step);
    if (at === undefined) {
      waiting = step;
      break;
    }
    spend(step, at);
  }
  if (outcome === "shown") {
    spend("draw", now);
  }
  rpcClient.window.noteSlowChatOpen
    .call({
      afterMs: Math.round(now - from),
      ...(of.input && { by: of.input.by }),
      outcome,
      parts,
      ...(outcome !== "shown" && { waiting }),
    })
    .catch(() => {
      // A line for the log alone.
    });
}
