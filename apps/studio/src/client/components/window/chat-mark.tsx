import { Spinner } from "@/client/components/ui/spinner";
import { type Chat } from "@/client/components/window/chats";
import { useDotArrival } from "@/client/hooks/use-dot-arrival";
import { cn } from "@/client/lib/utils";
import { type ReactNode } from "react";

import { ChatTypeIcon } from "./chat-glyph";

/** Whether a chat is at work: its turn runs and no question waits on the person. */
export function isAtWork(
  chat: Pick<Chat, "status" | "working"> | undefined,
): boolean {
  return chat?.working === true && !isAsking(chat);
}

/** Whether a chat waits on the person, read or not, on screen or not. */
export function isAsking(chat: Pick<Chat, "status"> | undefined): boolean {
  return chat?.status === "waiting";
}

/** Whether a chat's last turn stopped short: it failed, or ran into a limit. */
function isStopped(chat: Pick<Chat, "status"> | undefined): boolean {
  return chat?.status === "failed" || chat?.status === "limited";
}

/** What a state badge says of a chat: it waits on the person, or its last turn stopped short. */
export type ChatBadge = "asking" | "stopped";

/** The badge a chat's mark has: a question mark while it waits on the person, an exclamation mark once its last turn stopped short. */
export function chatBadgeOf(
  chat: Pick<Chat, "status"> | undefined,
): ChatBadge | undefined {
  if (isAsking(chat)) {
    return "asking";
  }
  return isStopped(chat) ? "stopped" : undefined;
}

/** What a chat has for the person: its badge's state, or something in it not yet seen. */
export type ChatNeed = "unread" | ChatBadge;

/** Strongest first. */
const NEEDS = ["asking", "stopped", "unread"] as const satisfies ChatNeed[];

/**
 * The strongest thing any of these chats has for the person, which a tab
 * group, a folded project and the hidden sidebar's button all go by. Work is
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

/** What is cut out of the icon around the 8px dot at its top right corner, which sits 2px over it and 4px past it. */
const DOT_CUT =
  "radial-gradient(circle 5.5px at 100% 2px, transparent 5px, black 5.5px)";
/** The same around the 10px badge at its lower right corner, 4px under it and 5px past it. */
const BADGE_CUT =
  "radial-gradient(circle 6.5px at 100% calc(100% - 1px), transparent 6px, black 6.5px)";

/**
 * One chat's mark, wherever it stands for the chat. The icon says what kind
 * of chat it is and stays whatever the chat's state is (`ChatTypeIcon`). A
 * badge at its lower right says the chat waits on the person or stopped
 * short, and a green dot at its top right says there is something in it not
 * yet seen and nothing else, so a chat can be unread and asking at once. Work
 * is the one state that takes the icon's place (`WorkingMark`), since it
 * clears by itself. A question outranks work, and work a stop. A chat the
 * list has not read yet is a plain bubble.
 *
 * The icon is cut away around the dot and the badge, so they read apart on any
 * background. `className` is for the type icon alone, to fade it and leave
 * the badge and the dot at full strength.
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
  const isWorking = isAtWork(chat);
  return (
    <BadgedIcon
      badge={isWorking ? undefined : chatBadgeOf(chat)}
      isUnread={chat?.unread === true}
      size={size}
    >
      {isWorking ? (
        <WorkingMark />
      ) : (
        <ChatTypeIcon chat={chat} className={cn("size-full", className)} />
      )}
    </BadgedIcon>
  );
}

/**
 * An icon with what a chat says over it: a state badge at its lower right, a
 * green dot at its top right, or both, the icon cut away around each. Both
 * reach past the icon's box, so what holds it leaves 5px at its right and must
 * not clip it.
 */
export function BadgedIcon({
  badge,
  children,
  isUnread = false,
  size,
}: {
  badge: ChatBadge | undefined;
  children: ReactNode;
  isUnread?: boolean;
  /** The icon's size, in px. */
  size: 14 | 16;
}) {
  const { dotRef } = useDotArrival(isUnread);
  const cuts = [...(isUnread ? [DOT_CUT] : []), ...(badge ? [BADGE_CUT] : [])];
  return (
    <span
      className={cn(
        "relative flex shrink-0",
        size === 16 ? "size-4" : "size-3.5",
      )}
    >
      <span
        className="grid size-full place-items-center"
        style={
          cuts.length > 0
            ? { maskComposite: "intersect", maskImage: cuts.join(", ") }
            : undefined
        }
      >
        {children}
      </span>
      {badge && <StateBadge badge={badge} />}
      {isUnread && (
        <span
          aria-hidden
          className="absolute -top-0.5 -right-1 size-2 rounded-full bg-brand-500"
          data-chat-mark="unread"
          ref={dotRef}
        />
      )}
    </span>
  );
}

/**
 * The app's spinner in a mark's place while a chat or a task works, thin and
 * in the ink the mark sits in. It turns by a transform on its own layer, so
 * nothing repaints for it. Hidden from screen readers, as the dot and the
 * badge are: the row's words say it.
 */
export function WorkingMark() {
  return (
    <span aria-hidden className="flex shrink-0" data-chat-working="">
      <Spinner className="size-3.5" delay={0} thickness={1.5} />
    </span>
  );
}

/** The badge's mark, drawn in white in its 10px disc. */
function StateBadge({ badge }: { badge: ChatBadge }) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute -right-1.25 -bottom-1 size-2.5 rounded-full",
        badge === "asking" ? "bg-warning-500" : "bg-destructive",
      )}
      data-chat-badge={badge}
    >
      <svg
        fill="none"
        stroke="white"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.35"
        // Sized here since a row can size every icon in it.
        style={{ height: 10, width: 10 }}
        viewBox="0 0 10 10"
      >
        {badge === "asking" ? (
          <>
            <path d="M3.6 3.9a1.45 1.45 0 1 1 2.05 1.35c-.45.2-.65.45-.65.9" />
            <path d="M5 7.75v.01" strokeWidth="1.5" />
          </>
        ) : (
          <>
            <path d="M5 2.5v3" />
            <path d="M5 7.5v.01" strokeWidth="1.6" />
          </>
        )}
      </svg>
    </span>
  );
}
