import { z } from "zod";

import { recordAction } from "../../lib/actions/log";
import { ChangesCardSchema, markCardUndone } from "../../lib/chat/card-undone";
import { base } from "../base";

/**
 * Marks a bookmarks card undone, once the window it was undone in has put
 * the bookmarks back through its own store.
 */
const markUndone = base
  .input(
    z.object({
      card: ChangesCardSchema,
      skipped: z.number(),
      undone: z.number(),
    }),
  )
  .output(z.void())
  .handler(async ({ input: { card, ...outcome } }) => {
    // Recorded before the card is marked, which can fail with the bookmarks
    // already back.
    if (outcome.undone > 0) {
      recordAction({
        did: "undone",
        kind: "change",
        name: `${outcome.undone} ${outcome.undone === 1 ? "bookmark" : "bookmarks"}`,
        thing: "bookmarks",
      });
    }
    await markCardUndone(card, outcome);
  });

export const bookmarks = { markUndone };
