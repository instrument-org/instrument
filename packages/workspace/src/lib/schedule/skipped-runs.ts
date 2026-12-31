import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { readDismissals, writeDismissals } from "../dismissals";
import { skippedRunKey } from "./unfinished-run";

/** What every key starts with, before its chat. */
const PREFIX = skippedRunKey("");

/**
 * The time each chat's runs that didn't finish were skipped through, in
 * epoch ms, on any computer that shares the workspace: a run missed or
 * stopped by then waits on the person no more, and a later one does.
 */
export async function skippedRuns(): Promise<ReadonlyMap<ChatId, number>> {
  return new Map(
    Object.entries(await readDismissals()).flatMap(([key, { about }]) => {
      const chat = key.startsWith(PREFIX)
        ? ChatIdSchema.safeParse(key.slice(PREFIX.length))
        : undefined;
      const through = Number(about);
      return chat?.success && Number.isFinite(through)
        ? [[chat.data, through] as const]
        : [];
    }),
  );
}

/** Keeps that the person skipped what these chats didn't finish, each through the time given. */
export async function keepSkippedRuns(
  through: ReadonlyMap<ChatId, number>,
): Promise<void> {
  const at = Date.now();
  await writeDismissals(
    Object.fromEntries(
      [...through].map(([chatId, time]) => [
        skippedRunKey(chatId),
        { about: time.toString(), at },
      ]),
    ),
  );
}
