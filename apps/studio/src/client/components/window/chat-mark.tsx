import { Spinner } from "@/client/components/ui/spinner";
import { type Chat } from "@/client/components/window/chats";
import { useDotArrival } from "@/client/hooks/use-dot-arrival";
import { cn } from "@/client/lib/utils";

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

/** The badge a chat's mark has: a question mark while it waits on the person, an exclamation mark once its last turn stopped short. */
export function chatBadgeOf(
  chat: Pick<Chat, "status"> | undefined,
): "asking" | "stopped" | undefined {
  if (isAsking(chat)) {
    return "asking";
  }
  return isStopped(chat) ? "stopped" : undefined;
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
 * background; both reach past the icon's box, so what holds a mark leaves 5px
 * at its right and must not clip it. `className` is for the type icon alone,
 * to fade it and leave the badge and the dot at full strength.
 */
export function ChatMark({
  chat,
  className,
  isWorking = isAtWork(chat),
  size = 14,
}: {
  chat:
    | Pick<Chat, "branched" | "schedule" | "status" | "unread" | "working">
    | undefined;
  className?: string;
  /** Whether the spinner is up, where a chat's work is not said by its own mark (`GroupRowLines`). */
  isWorking?: boolean;
  /** The icon's size, in px. */
  size?: 14 | 16;
}) {
  const isUnread = chat?.unread === true;
  const { dotRef } = useDotArrival(isUnread);
  const badge = isWorking ? undefined : chatBadgeOf(chat);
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
        {isWorking ? (
          <WorkingMark />
        ) : (
          <ChatTypeIcon chat={chat} className={cn("size-full", className)} />
        )}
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
function StateBadge({ badge }: { badge: "asking" | "stopped" }) {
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
