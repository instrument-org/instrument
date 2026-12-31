import { z } from "zod";

import { ChatIdSchema } from "../../schemas/chat-id";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import { ChatWrites } from "../chat-writes";

/** A changes card's part, by where it is in its chat. */
export const ChangesCardSchema = z.object({
  chatId: ChatIdSchema,
  messageId: StoreId.MessageSchema,
  partId: StoreId.PartSchema,
  sessionId: StoreId.SessionSchema,
});

export type ChangesCard = z.output<typeof ChangesCardSchema>;

/**
 * Writes onto a changes card that its Undo put something back, once: every
 * device then shows it undone, and the next message the person sends tells
 * the agent (`undone-changes-model-text.ts`). A turn's setup changes part
 * has a card per kind, so `cardOf` names which of them was undone.
 */
export async function markCardUndone(
  card: ChangesCard,
  { skipped, undone }: { skipped: number; undone: number },
  { cardOf = "project" }: { cardOf?: "memory" | "project" } = {},
): Promise<void> {
  if (undone === 0) {
    return;
  }
  const mark = { at: new Date().toISOString(), skipped };
  const written = await ChatWrites.updatePart(
    card,
    (part): SessionMessagePart.Type => {
      if (part.type === "data-setupChanges") {
        if (cardOf === "memory" && !part.data.memoryUndone) {
          return { ...part, data: { ...part.data, memoryUndone: mark } };
        }
        if (cardOf === "project" && !part.data.undone) {
          return { ...part, data: { ...part.data, undone: mark } };
        }
        return part;
      }
      if (part.type === "data-bookmarkChanges" && !part.data.undone) {
        return { ...part, data: { ...part.data, undone: mark } };
      }
      if (part.type === "data-chatChanges" && !part.data.undone) {
        return { ...part, data: { ...part.data, undone: mark } };
      }
      return part;
    },
  );
  if (written.isErr()) {
    throw written.error;
  }
}

/**
 * Writes onto a settings card what its Undo put back and which settings it
 * left as the turn set them, whose Undo the card still has: a later one that
 * puts more back is written over the first.
 */
export async function markSettingsUndone(
  card: ChangesCard,
  {
    left,
    skipped,
    undone,
  }: { left: string[]; skipped: number; undone: number },
): Promise<void> {
  if (undone === 0) {
    return;
  }
  const at = new Date().toISOString();
  const written = await ChatWrites.updatePart(
    card,
    (part): SessionMessagePart.Type => {
      if (part.type !== "data-settingChanges") {
        return part;
      }
      const before = part.data.undone;
      if (before && !before.left) {
        return part;
      }
      return {
        ...part,
        data: {
          ...part.data,
          undone: {
            at,
            ...(left.length > 0 && { left }),
            // Undone again, the card's Undo was only for what the last one left.
            skipped: before ? before.skipped - undone : skipped,
          },
        },
      };
    },
  );
  if (written.isErr()) {
    throw written.error;
  }
}
