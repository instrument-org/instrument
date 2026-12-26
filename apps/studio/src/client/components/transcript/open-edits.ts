import { removeTransientDraftAtom } from "@/client/atoms/prompt-value";
import { keptByIdAtom, withKept } from "@/client/lib/kept-by-id";
import { WINDOW_KEPT_FILE } from "@/shared/kept-state";
import { type ChatId, StoreId } from "@instrument-org/workspace/client";
import { atom } from "jotai";

import { type AttachedItem } from "../prompt-input";

/**
 * The message each chat has open in its edit box, by chat id, kept with the
 * window. It outlasts the chat being drawn, which ends each time another tab
 * comes up (`kept-screens.ts`), and goes only as the edit is sent or canceled
 * (`closeEditAtom`) or another message is opened in its place.
 */
export const editingMessagesAtom = keptByIdAtom(
  WINDOW_KEPT_FILE,
  "editing-messages.v1",
  StoreId.MessageSchema,
);

/**
 * What each open edit box holds besides its words, by message id, and which
 * of the message's own files have been put in it, so one taken out stays out.
 * In memory only, since bytes do not belong in storage.
 */
export const editItems = new Map<
  StoreId.Message,
  { items: AttachedItem[]; placed: Set<string> }
>();

/** The draft an edit box writes its words into. */
export function editDraftKey(message: StoreId.Message) {
  return { id: `edit:${message}`, scope: "transient" } as const;
}

/** Closes the box a message is open in and lets go of what it held. */
export const closeEditAtom = atom(
  null,
  (
    get,
    set,
    { chatId, message }: { chatId: ChatId; message: StoreId.Message },
  ) => {
    if (get(editingMessagesAtom)[chatId] === message) {
      set(editingMessagesAtom, (all) => withKept(all, chatId, undefined));
    }
    set(removeTransientDraftAtom, editDraftKey(message).id);
    editItems.delete(message);
  },
);

/** Opens a message in the chat's edit box, in place of any other open there. */
export const openEditAtom = atom(
  null,
  (
    get,
    set,
    { chatId, message }: { chatId: ChatId; message: StoreId.Message },
  ) => {
    const open = get(editingMessagesAtom)[chatId];
    if (open !== undefined && open !== message) {
      set(closeEditAtom, { chatId, message: open });
    }
    set(editingMessagesAtom, (all) => withKept(all, chatId, message));
  },
);
