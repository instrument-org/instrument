import { draftsAtom, draftsLoadedAtom } from "@/client/drafts/store";
import { keptByIdAtom, withKept } from "@/client/lib/kept-by-id";
import { WINDOW_KEPT_FILE } from "@/shared/kept-state";
import { type ChatId, ChatIdSchema } from "@instrument-org/workspace/client";
import { atom } from "jotai";
import { atomFamily, selectAtom } from "jotai/utils";
import { isEqual } from "radashi";
import { z } from "zod";

/**
 * The words typed into each message waiting for the agent to be done that is
 * open in place, by the message's id, kept with the window so the box opens
 * again with them when the chat is drawn again, after a switch of tabs or a
 * reload. Removed on Save and Cancel, and as the message goes with the box
 * open (`takeEndedEditsAtom`).
 */
export const whenDoneEditsAtom = keptByIdAtom(
  WINDOW_KEPT_FILE,
  "when-done-edits.v2",
  z.object({
    chatId: ChatIdSchema,
    /** The draft the message was sent from, whose send says whether it waits still. */
    fromDraft: z.string().optional(),
    /** What the message says without the edit. */
    prompt: z.string(),
    words: z.string(),
  }),
);

/**
 * The chat's edits whose message waits no longer: `isSent` where it went to
 * the agent, and not where a Stop or a send that failed made its draft the
 * person's again. Told by the draft alone, which says so whenever the chat is
 * drawn, however long after.
 */
export const endedEditsAtom = atomFamily((chatId: ChatId) =>
  selectAtom(
    atom((get) => {
      if (!get(draftsLoadedAtom)) {
        return [];
      }
      const drafts = get(draftsAtom);
      return Object.entries(get(whenDoneEditsAtom)).flatMap(
        ([id, { fromDraft, prompt, words, ...edit }]) => {
          if (edit.chatId !== chatId || fromDraft === undefined) {
            return [];
          }
          const draft = drafts.find((each) => each.id === fromDraft);
          return draft?.send?.stage === "sending"
            ? []
            : [
                {
                  id,
                  isSent: draft === undefined || draft.send?.stage === "sent",
                  // As Save has it, an edit that changes nothing is none.
                  words: words.trim() === prompt.trim() ? undefined : words,
                },
              ];
        },
      );
    }),
    (ended) => ended,
    isEqual,
  ),
);

/**
 * Takes the chat's edits whose message waits no longer, once however many
 * places in the window show the chat: their words, one message per line as
 * messages taken back are, or nothing where none changed any.
 */
export const takeEndedEditsAtom = atom(
  null,
  (
    get,
    set,
    chatId: ChatId,
  ): undefined | { isSent: boolean; words: string } => {
    const ended = get(endedEditsAtom(chatId));
    if (ended.length === 0) {
      return undefined;
    }
    set(whenDoneEditsAtom, (all) =>
      ended.reduce((left, { id }) => withKept(left, id, undefined), all),
    );
    const changed = ended.flatMap(({ isSent, words }) =>
      words === undefined ? [] : [{ isSent, words }],
    );
    return changed.length === 0
      ? undefined
      : {
          isSent: changed.some(({ isSent }) => isSent),
          words: changed.map(({ words }) => words).join("\n"),
        };
  },
);
