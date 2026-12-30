import {
  outsideLinks as listed,
  removeOutsideLink,
} from "@/electron-main/outside-links/serve-outside-links";
import { type OutsideLinkItem } from "@/shared/outside-links-list";
import { liveRead } from "@instrument-org/workspace/rpc";
import { eventIterator } from "@orpc/server";
import { z } from "zod";

import { base } from "../base";
import { publisher } from "../publisher";

const ItemSchema = z.object({
  at: z.number(),
  hosted: z.literal(true).optional(),
  id: z.string(),
  topic: z.string().optional(),
  url: z.string(),
}) satisfies z.ZodType<OutsideLinkItem>;

const remove = base
  .input(z.object({ id: z.string() }))
  .handler(({ input }) => removeOutsideLink(input.id));

const live = {
  /** What links from outside opened, newest first. */
  list: base
    .output(eventIterator(z.array(ItemSchema)))
    .handler(async function* ({ signal }) {
      yield* liveRead({
        changes: [publisher.subscribe("outsideLinks.updated", { signal })],
        read: listed,
      });
    }),
};

export const outsideLinks = { live, remove };
