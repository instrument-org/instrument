/** What the chat, its schedule and the Settings row call it. */
export const UPDATE_MEMORIES_NAME = "Update memories";

/** What each run of the chat does, which the chat opens with. */
export const UPDATE_MEMORIES_INSTRUCTIONS = `Update memories from what I typed in chats since your last run. Save something only if I said it as a lasting rule or fact, or asked for it in three different chats. Read my older chats too, to count what I keep asking for. Find my own words first. Never turn one request into a preference, or guess about me.

Skip pasted text and facts about one project. Skip my health, religion, politics and personal finances unless I asked you to remember them. Don't save anything I deleted unless I've said it again since.

Correct a memory when my newer words disagree. Then read every memory and merge ones that say the same thing. Leave the rest alone, however old. Change ten at most. Changing nothing is fine.

End with what you saved, changed and deleted, and any chats you didn't get to.`;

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
