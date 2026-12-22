import { type Draft } from "@/shared/drafts";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { act, renderHook } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { chatBoxesAtom } from "./chat-box";
import { WORDS_SETTLE_MS } from "./settle-words";
import { draftsAtom, resetDrafts, updateDraftAtom } from "./store";
import { useComposerWords } from "./use-composer-words";

const store = getDefaultStore();
const ID = "d1";

const draft = (words: string): Draft => ({
  createdAt: 1,
  id: ID,
  updatedAt: 1,
  words,
});

/** A composer on a draft, whose editor says what it was told. */
function composer(words = "") {
  resetDrafts([draft(words)]);
  store.sub(draftsAtom, () => undefined);
  const setEditor = vi.fn();
  const rendered = renderHook(() =>
    useComposerWords(
      { draftId: ID, scope: "draft" },
      { current: { setValue: setEditor } },
    ),
  );
  return { ...rendered, setEditor };
}

/** What another window, or an edit of its file, wrote into the draft, as it reaches this one. */
function arrives(words: string) {
  act(() => {
    store.set(updateDraftAtom, {
      id: ID,
      update: (current) => ({ ...current, words }),
    });
  });
}

function type(typed: ReturnType<typeof composer>, words: string) {
  act(() => {
    typed.result.current.setValue(words);
  });
}

function settle() {
  act(() => {
    vi.advanceTimersByTime(WORDS_SETTLE_MS);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetDrafts();
});

describe("words written elsewhere", () => {
  it("come into the composer once its own words are written, so its next key adds to them", () => {
    const typed = composer("Plan");
    type(typed, "Plan a");
    settle();
    arrives("Plan the trip");
    expect(typed.setEditor).toHaveBeenCalledWith("Plan the trip");
  });

  it("leave words still on their way into the draft as they are", () => {
    const typed = composer("Plan");
    type(typed, "Plan a");
    arrives("Plan the trip");
    expect(typed.setEditor).not.toHaveBeenCalled();
  });
});

describe("a chat's box emptied down to spaces", () => {
  it("keeps its spaces once the reply it wrote into is taken away", () => {
    const chatId = ChatIdSchema.parse("plan-the-trip");
    resetDrafts([{ ...draft("Plan"), chatId }]);
    store.set(chatBoxesAtom, {});
    store.sub(draftsAtom, () => undefined);
    const setEditor = vi.fn();
    const typed = renderHook(() =>
      useComposerWords(
        { chatId, scope: "chat" },
        { current: { setValue: setEditor } },
      ),
    );
    act(() => {
      typed.result.current.setValue(" ");
    });
    settle();
    expect(setEditor).not.toHaveBeenCalled();
  });
});
