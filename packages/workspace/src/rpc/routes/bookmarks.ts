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
    await markCardUndone(card, outcome);
    if (outcome.undone > 0) {
      recordAction({
        did: "undone",
        kind: "change",
        name: `${outcome.undone} ${outcome.undone === 1 ? "bookmark" : "bookmarks"}`,
        thing: "bookmarks",
      });
    }
  });

export const bookmarks = { markUndone };
