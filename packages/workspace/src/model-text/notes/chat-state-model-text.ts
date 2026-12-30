import { type ChatState } from "../../lib/chat/chat-state";

/** What a chat is doing, in the words a list of chats or tabs says it with. */
const STATUS_WORDS = {
  failed: "stopped by an error",
  idle: undefined,
  limited: "stopped by a usage limit",
  stopped: "stopped by the user",
  waiting: "waiting on the user",
  working: "working",
} as const satisfies Record<ChatState["status"], string | undefined>;

/** A chat whose turn stopped short, by why. */
const STOPPED_FOR_WORDS = {
  closing: "interrupted when the app closed",
  payment: "stopped: the user's payment failed",
  plan: "stopped: needs a plan",
  restarted: "interrupted when Instrument ran into a problem",
  usage: STATUS_WORDS.limited,
} as const;

/** Where a chat stands and whether it has been read, as its row marks it. */
export function chatStandingWords(
  chat: Pick<ChatState, "status" | "stopped_for" | "unread" | "working">,
): string[] {
  const status = chat.stopped_for
    ? STOPPED_FOR_WORDS[chat.stopped_for]
    : STATUS_WORDS[chat.status];
  return [
    ...(status === undefined ? [] : [status]),
    ...(chat.working && chat.status !== "working" ? ["still working"] : []),
    ...(chat.unread ? ["unread"] : []),
  ];
}

/** The line a chat's row shows, on one line. */
export function chatLatestWords({ latest }: Pick<ChatState, "latest">): string {
  return latest === undefined ? "" : latest.replaceAll(/\s+/g, " ").trim();
}
