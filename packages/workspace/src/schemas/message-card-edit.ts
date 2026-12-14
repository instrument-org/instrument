import { z } from "zod";

import { SessionMessageDataPart } from "./session/message-data-part";

const { EditedMessageSchema } = SessionMessageDataPart;

/**
 * The person editing a message card in a reply, by Done, or putting it back
 * as the agent wrote it, by Revert, when `words` is left out.
 */
export const MessageCardEditSchema = z.object({
  card: EditedMessageSchema.shape.card,
  words: EditedMessageSchema.omit({ card: true }).optional(),
});

export type MessageCardEdit = z.output<typeof MessageCardEditSchema>;

/** A card edit as the chat's records hold it, the newest per card standing. */
export type FoldedCardEdit = MessageCardEdit & { at: Date };

/** What names a card across devices: its reply's part and its place there. */
export const cardEditKey = ({ card }: Pick<MessageCardEdit, "card">) =>
  `${card.partId}:${String(card.fence)}`;
