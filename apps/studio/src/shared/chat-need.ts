import { type Chat } from "@instrument-org/workspace/chats";

/** Whether a chat waits on the person, read or not, on screen or not. */
function isAsking(chat: Pick<Chat, "status"> | undefined): boolean {
  return chat?.status === "waiting";
}

/** Whether a chat's last turn stopped short: it failed, or ran into a limit. */
export function isStopped(chat: Pick<Chat, "status"> | undefined): boolean {
  return chat?.status === "failed" || chat?.status === "limited";
}

/** What a chat's state asks of the person, read or not: it waits on them, or its last turn stopped short. */
export type ChatBadge = "asking" | "stopped";

export function chatBadgeOf(
  chat: Pick<Chat, "status"> | undefined,
): ChatBadge | undefined {
  if (isAsking(chat)) {
    return "asking";
  }
  return isStopped(chat) ? "stopped" : undefined;
}

/** What a chat has for the person: what its state asks of them, or something in it not yet seen. */
export type ChatNeed = "unread" | ChatBadge;

/** Strongest first. */
export const NEEDS = [
  "asking",
  "stopped",
  "unread",
] as const satisfies ChatNeed[];

/**
 * The strongest thing any of these chats has for the person, which a chat's
 * dot, a tab group, a folded project and the menu bar's menu all go by. Work
 * is none of them, since it asks nothing.
 */
export function chatNeedOf(
  chats: readonly (Pick<Chat, "status" | "unread"> | undefined)[],
): ChatNeed | undefined {
  const needs = new Set(
    chats.flatMap((chat) => [
      chatBadgeOf(chat),
      ...(chat?.unread === true ? (["unread"] as const) : []),
    ]),
  );
  return NEEDS.find((need) => needs.has(need));
}

/**
 * What a chat has that the person has yet to deal with: a question until it is
 * answered, and a stop or a reply until it is seen. The hidden sidebar's
 * button goes by it, where one chat that failed long ago would otherwise hide
 * every new reply. The chat's own dot still says it stopped (`chatNeedOf`).
 */
export function pendingNeedOf(
  chat: Pick<Chat, "status" | "unread">,
): ChatNeed | undefined {
  const need = chatNeedOf([chat]);
  return need === "stopped" && !chat.unread ? undefined : need;
}
