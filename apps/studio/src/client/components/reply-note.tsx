import { cn } from "@/client/lib/utils";
import { type Icon } from "@phosphor-icons/react";
import { XIcon } from "@phosphor-icons/react/X";

/**
 * A card that sits over the reply box, as wide as the box and with its
 * corners, saying something about the chat the person may want to act on: a
 * plan out of usage, a model that has gone, a trial nearly spent.
 *
 * A warning is the app's yellow, for something in the way of the next reply.
 * Anything else is neutral: white like the box, with its icon held back. The
 * words come first, with `line` under them, and the buttons sit in a row
 * under both, so the words keep the card's width at any size of chat; the
 * dismiss stays at the top right.
 *
 * `nudge` counts the sends the note held back: each new count flashes it, so
 * a blocked send points at the reason already on screen.
 */
export function ReplyNote({
  action,
  children,
  className,
  icon: NoteIcon,
  iconClassName,
  line,
  nudge = 0,
  onDismiss,
  tone,
  ...props
}: Omit<React.ComponentProps<"div">, "children"> & {
  /** Compact buttons (`ReplyNoteButton`), or a menu opened from one. */
  action?: React.ReactNode;
  children: React.ReactNode;
  icon: Icon;
  /** The icon's color, where the note's tone is not the right one for it. */
  iconClassName?: string;
  /** A second, quieter line under the words. */
  line?: React.ReactNode;
  nudge?: number;
  /** Shows the dismiss button; a note the person cannot set aside has none. */
  onDismiss?: () => void;
  tone: "neutral" | "warn";
}) {
  const isWarn = tone === "warn";
  return (
    <div
      className={cn(
        "relative isolate min-w-0 rounded-[18px] py-3 pr-2 pl-3.5 text-[13px] leading-5 shadow-xs ring-1 ring-inset",
        isWarn
          ? "bg-yellow-50 text-yellow-900 ring-yellow-300 dark:bg-yellow-500/15 dark:text-yellow-100 dark:ring-yellow-500/30"
          : "bg-white text-foreground/70 ring-black/[0.06] dark:bg-gray-800 dark:ring-white/10",
        className,
      )}
      data-slot="reply-note"
      data-tone={tone}
      role={isWarn ? "alert" : "status"}
      {...props}
    >
      {nudge > 0 && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10 animate-notice-nudge rounded-[inherit]"
          key={nudge}
        />
      )}
      <div className="flex items-start gap-2.5">
        <NoteIcon
          className={cn(
            "mt-0.5 size-4 shrink-0",
            isWarn
              ? "text-yellow-700 dark:text-yellow-300"
              : "text-foreground/45",
            iconClassName,
          )}
        />
        <div className="min-w-0 flex-1 pr-1.5">
          <p className="text-pretty">{children}</p>
          {line && <p className="text-pretty opacity-75">{line}</p>}
          {action && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {action}
            </div>
          )}
        </div>
        {onDismiss && (
          <button
            aria-label="Dismiss"
            className="-my-1 grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
            onClick={onDismiss}
            type="button"
          >
            <XIcon className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * One of the note's actions: a 28px light button, or the brand's when it is the
 * way back into the chat. Takes a ref and every button prop, so it can open a
 * menu.
 */
export function ReplyNoteButton({
  className,
  emphasis = false,
  ...props
}: React.ComponentProps<"button"> & { emphasis?: boolean }) {
  return (
    <button
      className={cn(
        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-3 font-medium shadow-xs disabled:opacity-50",
        emphasis
          ? "bg-brand-600 text-brand-foreground hover:bg-brand-700"
          : "bg-white text-foreground ring-1 ring-black/10 hover:bg-gray-50 dark:bg-gray-700 dark:ring-white/10 dark:hover:bg-gray-600",
        className,
      )}
      type="button"
      {...props}
    />
  );
}
