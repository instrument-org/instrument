import { type FoldedTick, tickKey } from "../schemas/checklist-tick";
import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";

/**
 * The task list items whose state moved since the session was last told,
 * read from the `data-checklistTicks` notes in its history; an item never
 * told of stands as its reply wrote it. A list answered with its button told
 * of every line on it. One the person left out of a message
 * counts as told until it moves again. Nothing when none moved.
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
      const items =
        part.type === "data-checklistTicks"
          ? part.data.items
          : part.type === "data-viewContext"
            ? (part.data.ticksLeftOut ?? [])
            : part.type === "data-listAnswer"
              ? part.data.lines.map(({ checked, item }) => ({
                  checked,
                  item,
                  part: part.data.list.partId,
                }))
              : [];
      for (const item of items) {
        told.set(tickKey(item), item.checked);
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
