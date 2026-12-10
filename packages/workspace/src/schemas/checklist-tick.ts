import { z } from "zod";

import { StoreId } from "./store-id";

/**
 * The person ticking or unticking an item of a task list in a reply: the
 * reply's text part, the item by its words as the person read them, and
 * the state the reply wrote it in, so a tick that puts an item back as
 * written reads as no change.
 */
export const ChecklistTickSchema = z.object({
  checked: z.boolean(),
  item: z.string(),
  part: StoreId.PartSchema,
  written: z.boolean(),
});

export type ChecklistTick = z.output<typeof ChecklistTickSchema>;

/** A tick as the chat's records hold it, the newest per item standing. */
export type FoldedTick = ChecklistTick & { at: Date };

/** What names an item across devices: its reply's part and its words. */
export const tickKey = ({ item, part }: { item: string; part: string }) =>
  `${part}\n${item}`;
