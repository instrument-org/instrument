import { Button } from "@/client/components/ui/button";
import { useScreenLink } from "@/client/hooks/use-screen-link";
import { cn } from "@/client/lib/utils";
import { chatHref } from "@/shared/window/window-href";
import { type ReactNode } from "react";

import { ChatMark } from "./chat-mark";
import { type Chat } from "./chats";

/** The card a list on the Scheduled chats page is in, a hairline between its rows. */
export const SCHEDULED_CARD =
  "divide-y divide-border overflow-hidden rounded-xl bg-card shadow-xs";

/** One of the Scheduled chats page's lists, under its heading. */
export function ScheduledSection({
  action,
  children,
  title,
}: {
  /** What can be done to the whole list, at the heading's end. */
  action?: ReactNode;
  children: ReactNode;
  title: string;
}) {
  return (
    <section aria-label={title} className="mt-6">
      <div className="mb-2 flex min-h-5 items-center justify-between gap-3 px-1">
        <h2 className="text-[13px] font-medium text-muted-foreground">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** What holds a row's own controls, over the link the rest of the row is. */
export const ROW_CONTROLS = "relative z-1";

/**
 * The part of a row on the Scheduled chats page that opens its chat: the
 * chat's mark, and its title over a line about it, cut to one line unless it
 * `wraps` and in the warning's color where it `isWarning`. It takes a press anywhere on its row, which is `relative`, but on
 * the row's own controls (`ROW_CONTROLS`).
 */
export function ScheduledRowLink({
  chat,
  isWarning = false,
  line,
  wraps = false,
}: {
  chat: Chat;
  isWarning?: boolean;
  line: string;
  wraps?: boolean;
}) {
  const link = useScreenLink(chatHref(chat.id), { title: chat.title });
  return (
    <button
      className="flex min-w-0 flex-1 items-center gap-3.5 self-stretch rounded-lg py-2.5 text-left outline-hidden after:absolute after:inset-0 focus-visible:ring-2 focus-visible:ring-ring/50"
      type="button"
      {...link}
    >
      <span className="grid size-5 shrink-0 place-items-center text-foreground/65">
        <ChatMark chat={chat} size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{chat.title}</span>
        <span
          className={cn(
            "block text-xs leading-5",
            isWarning
              ? "text-warning-700 dark:text-warning-300"
              : "text-muted-foreground",
            wraps ? "text-pretty" : "truncate",
          )}
        >
          {line}
        </span>
      </span>
    </button>
  );
}

/**
 * A button at a row's end, whose accessible name says which chat it is for.
 * In a narrow pane one that `shrinks` shows its icon alone.
 */
export function RowButton({
  chat,
  disabled,
  icon,
  label,
  onClick,
  shrinks = false,
}: {
  chat: Pick<Chat, "title">;
  disabled?: boolean;
  icon?: ReactNode;
  label: string;
  onClick: () => void;
  shrinks?: boolean;
}) {
  return (
    <Button
      aria-label={`${label}: ${chat.title}`}
      disabled={disabled}
      onClick={onClick}
      size="compact"
      variant="secondary"
    >
      {icon}
      <span className={cn(shrinks && "hidden @md/app-content:inline")}>
        {label}
      </span>
    </Button>
  );
}
