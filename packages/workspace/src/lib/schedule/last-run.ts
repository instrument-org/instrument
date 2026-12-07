import { type ChatId } from "../../schemas/chat-id";
import { ChatReads } from "../chat-reads";
import { sessionOfChat } from "../record-folders";

/**
 * The latest run time the chat's records say a scheduled run was for, in
 * epoch ms: where catch-up after a launch starts looking, so a slot a run
 * already took is never run again. None when no scheduled run is recorded.
 */
export async function lastScheduledRunDue(
  chatId: ChatId,
): Promise<number | undefined> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return undefined;
  }
  const messages = await ChatReads.transcript({ chatId, sessionId });
  if (messages.isErr()) {
    return undefined;
  }
  let latest: number | undefined;
  for (const message of messages.value) {
    for (const part of message.parts) {
      if (part.type === "data-scheduledRun") {
        const ran = Math.max(part.data.due ?? 0, ...(part.data.skipped ?? []));
        latest = Math.max(latest ?? 0, ran);
      }
    }
  }
  return latest === 0 ? undefined : latest;
}
