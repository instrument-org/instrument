import { promptDraftRefAtom } from "@/client/atoms/prompt-value";
import { type PromptEditorRef } from "@/client/components/prompt-editor";
import { newChatBoxesAtom } from "@/client/drafts/new-chat-box";
import { createStore } from "jotai";
import { describe, expect, it, vi } from "vitest";

import { writeInWordsFromLink } from "./words-from-link";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

function fakeEditor() {
  return {
    focus: vi.fn(),
    handOver: vi.fn(),
  } satisfies Partial<PromptEditorRef>;
}

describe("words a link from outside brought", () => {
  it("write in, with the keyboard there, in the box that takes up their draft", async () => {
    const store = createStore();
    const elsewhere = fakeEditor();
    const taking = fakeEditor();
    store.set(
      promptDraftRefAtom({ scope: "newChat", tabId: "other" }),
      elsewhere as unknown as PromptEditorRef,
    );
    const arrived = writeInWordsFromLink(store, "draft-1", "Plan my week");

    store.set(newChatBoxesAtom, { other: { draftId: "draft-0" } });
    store.set(newChatBoxesAtom, {
      other: { draftId: "draft-0" },
      up: { draftId: "draft-1" },
    });
    // The box's editor is drawn after its tab takes the draft up.
    store.set(
      promptDraftRefAtom({ scope: "newChat", tabId: "up" }),
      // A stand-in with only what the hand-over calls.
      taking as unknown as PromptEditorRef,
    );
    await arrived;

    expect(taking.handOver).toHaveBeenCalledWith("Plan my week");
    expect(taking.focus).toHaveBeenCalled();
    expect(elsewhere.handOver).not.toHaveBeenCalled();
  });
});
