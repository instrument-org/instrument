import { storedWordsAtom } from "@/client/atoms/prompt-value";
import { renderInBrowser } from "@/tests/render-browser";
import {
  ChatIdSchema,
  StoreId,
  transcriptMessage,
  turnsOf,
} from "@instrument-org/workspace/client";
import { createStore } from "jotai";
import { expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { EditMessageBox } from "./edit-message-box";
import { type MessageEditing } from "./message-editing";
import { closeEditAtom, editDraftKey, editItems } from "./open-edits";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

const sessionId = StoreId.newSessionId();

function sent(words: string) {
  const id = StoreId.newMessageId();
  const createdAt = new Date(1000);
  const message = transcriptMessage(
    // A stored message with only the fields a light message is made from.
    {
      id,
      metadata: { createdAt, sessionId },
      parts: [
        {
          metadata: {
            createdAt,
            id: StoreId.newPartId(),
            messageId: id,
            sessionId,
          },
          state: "done",
          text: words,
          type: "text",
        },
      ],
      role: "user",
    } as unknown as Parameters<typeof transcriptMessage>[0],
  );
  const opener = message
    ? turnsOf([message], { isRunning: false, sessionId })[0]?.opener
    : undefined;
  if (!opener) {
    throw new Error("Not a turn opener");
  }
  return opener;
}

const editing: MessageEditing = {
  isSending: false,
  onCancel: vi.fn(),
  onEdit: vi.fn(),
  onModelChange: vi.fn(),
  onModelChoiceChange: vi.fn(),
  onSend: vi.fn(),
  onShowVersion: vi.fn(),
};

test("words typed into the box stay through a reload and the chat going, until the edit closes", async () => {
  const chatId = ChatIdSchema.parse("c1");
  const opener = sent("Plan the bake sale");
  const box = (
    <EditMessageBox chatId={chatId} editing={editing} opener={opener} />
  );
  const store = createStore();
  const first = await renderInBrowser(box, { store });
  const words = first.getByRole("textbox");
  await expect.element(words).toHaveTextContent("Plan the bake sale");
  await userEvent.type(words, " for Saturday");
  await expect
    .element(words)
    .toHaveTextContent("Plan the bake sale for Saturday");

  // A fresh store, as a reloaded window starts with, holding what the window
  // kept before the first render, as a reloaded window's modules read it; a
  // reload unmounts nothing.
  const reloaded = createStore();
  reloaded.sub(
    storedWordsAtom(editDraftKey(opener.message.id)),
    () => undefined,
  );
  editItems.clear();
  const again = await renderInBrowser(box, { store: reloaded });
  await expect
    .element(again.getByRole("textbox").nth(1))
    .toHaveTextContent("Plan the bake sale for Saturday");

  // The chat goes each time another tab comes up, and the box with it.
  await first.unmount();
  await again.unmount();
  const back = await renderInBrowser(box, { store });
  await expect
    .element(back.getByRole("textbox"))
    .toHaveTextContent("Plan the bake sale for Saturday");
  expect(document.activeElement?.closest("[data-slot=edit-message-box]")).toBe(
    null,
  );
  await back.unmount();

  // Cancel and Send both close the edit, which lets go of the words.
  store.set(closeEditAtom, { chatId, message: opener.message.id });
  const reopened = await renderInBrowser(box, { store });
  await expect
    .element(reopened.getByRole("textbox"))
    .toHaveTextContent("Plan the bake sale");
  await expect
    .element(reopened.getByRole("textbox"))
    .not.toHaveTextContent("Saturday");
});
