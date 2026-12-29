import {
  DOT_CLEARING,
  IconDot,
  IconWithDot,
} from "@/client/components/icons/icon-with-dot";
import { Spinner } from "@/client/components/ui/spinner";
import { type Chat } from "@/client/components/window/chats";

import { chatTypeOf } from "./chat-glyph";

/** Whether a chat is at work, here or on another computer it asked, with no question waiting on the person. */
export function isAtWork(chat: Pick<Chat, "status"> | undefined): boolean {
  return chat?.status === "working";
}

/** Whether a chat waits on the person, read or not, on screen or not. */
function isAsking(chat: Pick<Chat, "status"> | undefined): boolean {
  return chat?.status === "waiting";
}

/** Whether a chat's last turn stopped short: it failed, or ran into a limit. */
function isStopped(chat: Pick<Chat, "status"> | undefined): boolean {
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
const NEEDS = ["asking", "stopped", "unread"] as const satisfies ChatNeed[];

/**
 * The strongest thing any of these chats has for the person, which a chat's
 * dot, a tab group, a folded project and the hidden sidebar's button all go by. Work is
 * none of them, since it asks nothing.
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
 * One chat's mark, wherever it stands for the chat. The icon says what kind
 * of chat it is and stays whatever the chat's state is (`chatTypeOf`), and
 * one dot at its top right says the strongest thing the chat has for the
 * person (`chatNeedOf`): amber while it waits on them, red once it stopped
 * short, green for something not yet seen. Whether it is also unread is the
 * title's to say, in bold. Work is the one state that takes the icon's place
 * (`WorkingMark`), since it clears by itself. A question outranks work, and
 * work a stop. A chat the list has not read yet is a plain bubble.
 *
 * `className` is for the type icon alone, to fade it and leave the dot at
 * full strength.
 */
export function ChatMark({
  chat,
  className,
  size = 14,
}: {
  chat:
    | Pick<Chat, "branched" | "schedule" | "status" | "unread" | "working">
    | undefined;
  className?: string;
  /** The icon's size, in px. */
  size?: 14 | 16;
}) {
  const dot = chatNeedOf([chat]);
  if (!isAtWork(chat)) {
    return (
      <IconWithDot
        className={className}
        dot={dot}
        shape={chatTypeOf(chat)}
        size={size}
      />
    );
  }
  return (
    <span
      className={
        size === 16
          ? "relative grid size-4 shrink-0 place-items-center"
          : "relative grid size-3.5 shrink-0 place-items-center"
      }
    >
      {/* The spinner turns, so its ring can't end short of the dot as an
        icon's lines do, and is cut away around it. */}
      <span
        className="grid size-full place-items-center"
        style={dot && { maskImage: DOT_CLEARING[size] }}
      >
        <WorkingMark />
      </span>
      <IconDot dot={dot} />
    </span>
  );
}

/**
 * The app's spinner in a mark's place while a chat or a task works, thin and
 * in the ink the mark sits in. It turns by a transform on its own layer, so
 * nothing repaints for it. Hidden from screen readers, as the dot is: the
 * row's words say it.
 */
export function WorkingMark() {
  return (
    <span aria-hidden className="flex shrink-0" data-chat-working="">
      <Spinner className="size-3.5" delay={0} thickness={1.5} />
    </span>
  );
}
