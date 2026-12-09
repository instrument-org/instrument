import { newChatBoxesAtom } from "@/client/drafts/new-chat-box";
import { type useStore } from "jotai";

import { BOX_DRAWN_MS, editorWithin } from "./use-guide-commands";

type Store = ReturnType<typeof useStore>;

/**
 * Writes in the words a link from outside the app brought, in the new chat
 * box that takes up the draft made for them, the way a guide's request
 * writes in (`handOver`), with the keyboard in the box after. Only on this
 * arrival: the draft has the words from the start, and any box showing it
 * later shows them as they are.
 */
export async function writeInWordsFromLink(
  store: Store,
  draftId: string,
  words: string,
): Promise<void> {
  // Settles after the effect that bound the box has put the draft's words
  // in it, so the hand-over finds them there and only writes them in.
  const tabId = await tabTakingUp(store, draftId, BOX_DRAWN_MS);
  if (tabId === undefined) {
    return;
  }
  const editor = await editorWithin(
    store,
    { scope: "newChat", tabId },
    BOX_DRAWN_MS,
  );
  editor?.handOver(words);
  editor?.focus();
}

/** The window tab whose new chat takes up a draft, once one does, or nothing after `ms`. */
function tabTakingUp(
  store: Store,
  draftId: string,
  ms: number,
): Promise<string | undefined> {
  const find = () =>
    Object.entries(store.get(newChatBoxesAtom)).find(
      ([, box]) => box?.draftId === draftId,
    )?.[0];
  const found = find();
  if (found !== undefined) {
    return Promise.resolve(found);
  }
  return new Promise((resolve) => {
    const finish = (tabId: string | undefined) => {
      clearTimeout(timer);
      unsubscribe();
      resolve(tabId);
    };
    const unsubscribe = store.sub(newChatBoxesAtom, () => {
      const tabId = find();
      if (tabId !== undefined) {
        finish(tabId);
      }
    });
    const timer = setTimeout(finish, ms, undefined);
  });
}
