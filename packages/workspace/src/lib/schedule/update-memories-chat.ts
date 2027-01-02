import { type ChatId } from "../../schemas/chat-id";

/** What the chat, its schedule and the Settings row call it. */
export const UPDATE_MEMORIES_NAME = "Update memories";

/** What each run of the chat does, which the chat opens with. */
export const UPDATE_MEMORIES_INSTRUCTIONS = `Update memories from what I typed in chats since your last run. Only save something if I stated it as a lasting rule or fact, or asked for it in three different chats. Read my older chats too, and count the chats where I asked for the same thing. Read each of my messages in full before you decide. Don't treat a one-time request as a preference, and don't guess about me.

Skip text I pasted and facts that only matter to one project. Skip my health, religion, politics and personal finances unless I asked you to remember them. Don't save anything I deleted unless I've said it again since.

Update a memory if I've since said something different. Then read every memory and merge the ones that say the same thing. Leave the rest alone, even the old ones. Change no more than ten. It's fine to change nothing.

Finish by listing what you saved, changed and deleted, and any chats you didn't get to.`;

const ID = "update-memories-weekly";

/**
 * The id of a workspace's `nth` Update memories chat. It is the same on every
 * computer, so two that both make the chat before hearing from each other
 * have written one. The app makes the first by itself; the person asks for a
 * later one in Settings once they have deleted those before it.
 */
export function updateMemoriesChatId(nth: number): string {
  return nth === 1 ? ID : `${ID}-${nth}`;
}

/** Which Update memories chat an id is, counting from 1; none for any other chat's. */
function nthOf(chatId: ChatId): number | undefined {
  const [, nth] = new RegExp(String.raw`^${ID}(?:-(\d+))?$`).exec(chatId) ?? [];
  return nth === undefined ? (chatId === ID ? 1 : undefined) : Number(nth);
}

/** Whether a chat is one the app made to update memories. */
export function isUpdateMemoriesChat(chatId: ChatId): boolean {
  return nthOf(chatId) !== undefined;
}

/** The workspace's Update memories chat among its chats: the last one made. */
export function updateMemoriesChatAmong(
  chatIds: readonly ChatId[],
): ChatId | undefined {
  return chatIds
    .filter(isUpdateMemoriesChat)
    .toSorted((a, b) => (nthOf(a) ?? 0) - (nthOf(b) ?? 0))
    .at(-1);
}
