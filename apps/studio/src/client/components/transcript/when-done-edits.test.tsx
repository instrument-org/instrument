import {
  applyDraftOpsAtom,
  draftsAtom,
  resetDrafts,
} from "@/client/drafts/store";
import { clearKeptState } from "@/client/lib/kept-state";
import { type DraftOp } from "@/shared/drafts";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { createStore } from "jotai";
import { afterEach, describe, expect, it } from "vitest";

import {
  endedEditsAtom,
  takeEndedEditsAtom,
  whenDoneEditsAtom,
} from "./when-done-edits";

const CHAT = ChatIdSchema.parse("harbor");
const PROMPT = "Then summarize it";

afterEach(() => {
  resetDrafts();
  clearKeptState();
});

/** A window with a message waiting in the chat, sent from the draft `waits`, open with `words` in its box. */
function editing(words: string) {
  resetDrafts([
    {
      chatId: CHAT,
      createdAt: 1,
      id: "waits",
      send: { chatId: CHAT, stage: "sending" },
      updatedAt: 1,
      words: PROMPT,
    },
  ]);
  const store = createStore();
  store.sub(draftsAtom, () => undefined);
  store.set(whenDoneEditsAtom, {
    a: { chatId: CHAT, fromDraft: "waits", prompt: PROMPT, words },
  });
  return {
    apply: (op: DraftOp) => store.set(applyDraftOpsAtom, [op]),
    store,
    take: () => store.set(takeEndedEditsAtom, CHAT),
  };
}

describe("an edit of a message waiting for the agent to be done", () => {
  it.each([
    [
      "sent",
      { id: "waits", messageId: "msg_1", type: "sent" } as const,
      { isSent: true, words: `${PROMPT} in French` },
    ],
    [
      "sent and answered",
      { id: "waits", type: "finish" } as const,
      { isSent: true, words: `${PROMPT} in French` },
    ],
    [
      "taken back by a Stop",
      { id: "waits", type: "release" } as const,
      { isSent: false, words: `${PROMPT} in French` },
    ],
  ])(
    "is given back once, and not before its message is %s",
    async (_, op, given) => {
      const { apply, take } = editing(`${PROMPT} in French`);
      expect(take()).toBeUndefined();
      await apply(op);
      expect(take()).toEqual(given);
      expect(take()).toBeUndefined();
    },
  );

  it("gives nothing back where it changed nothing, and lets go of it", async () => {
    const { apply, store, take } = editing(`${PROMPT} `);
    await apply({ id: "waits", messageId: "msg_1", type: "sent" });
    expect(store.get(endedEditsAtom(CHAT))).toHaveLength(1);
    expect(take()).toBeUndefined();
    expect(store.get(whenDoneEditsAtom)).toEqual({});
  });
});
