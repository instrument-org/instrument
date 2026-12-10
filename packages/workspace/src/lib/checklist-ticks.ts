import { type FoldedTick, tickKey } from "../schemas/checklist-tick";
import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";

/**
 * The task list items whose state moved since the session was last told,
 * read from the `data-checklistTicks` notes in its history; an item never
 * told of stands as its reply wrote it. Nothing when none moved.
 */
export function checklistTicksSinceTold({
  messages,
  ticks,
}: {
  messages: readonly SessionMessage.WithParts[];
  ticks: readonly FoldedTick[];
}): SessionMessageDataPart.ChecklistTicksDataPart | undefined {
  const told = new Map<string, boolean>();
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === "data-checklistTicks") {
        for (const item of part.data.items) {
          told.set(tickKey(item), item.checked);
        }
      }
    }
  }
  const items = ticks
    .filter(
      (tick) => tick.checked !== (told.get(tickKey(tick)) ?? tick.written),
    )
    .map(({ checked, item, part }) => ({ checked, item, part }));
  return items.length > 0 ? { items } : undefined;
}
