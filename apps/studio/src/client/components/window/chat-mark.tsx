import {
  DOT_CLEARING,
  IconDot,
  IconWithDot,
} from "@/client/components/icons/icon-with-dot";
import { Spinner } from "@/client/components/ui/spinner";
import { type Chat } from "@/client/components/window/chats";
import { chatNeedOf } from "@/shared/chat-need";

import { chatTypeOf } from "./chat-glyph";

/** Whether a chat is at work, here or on another computer it asked, with no question waiting on the person. */
export function isAtWork(chat: Pick<Chat, "status"> | undefined): boolean {
  return chat?.status === "working";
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
