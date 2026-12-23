import { cn } from "@/client/lib/utils";
import { type Icon } from "@phosphor-icons/react";
import { XIcon } from "@phosphor-icons/react/X";

import { ChatBox, ChatBoxActions, ChatBoxHead, ChatBoxLine } from "./chat-box";
import { Button } from "./ui/button";

/**
 * A box docked over the reply box, saying something about the chat the person
 * may want to act on: a plan out of usage, a model that has gone, a trial
 * nearly spent.
 *
 * A warning's icon is amber, for something in the way of the next reply, and
 * anything else's is gray. The words come first, with `line` under them, and
 * the buttons sit in a row under both; the dismiss stays at the top right.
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
  /** `ReplyNoteButton`s, the filled one last. */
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
    <ChatBox
      className={cn("relative isolate", className)}
      data-slot="reply-note"
      data-tone={tone}
      isWide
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
      <ChatBoxHead
        end={
          onDismiss && (
            <button
              aria-label="Dismiss"
              className="-my-1 -mr-1.5 grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/6 hover:text-foreground"
              onClick={onDismiss}
              type="button"
            >
              <XIcon className="size-3.5" />
            </button>
          )
        }
        icon={
          <NoteIcon
            className={cn(
              isWarn && "text-warning-700 dark:text-warning-300",
              iconClassName,
            )}
          />
        }
        title={children}
      >
        {line && <ChatBoxLine>{line}</ChatBoxLine>}
      </ChatBoxHead>
      {action && (
        // A note whose buttons have all gone keeps no room for them.
        <ChatBoxActions className="has-[>:empty]:hidden">
          {action}
        </ChatBoxActions>
      )}
    </ChatBox>
  );
}

/**
 * One of the note's actions: outlined, `filled` for the one way forward that
 * leads, or `quiet` for the least of three.
 */
export function ReplyNoteButton({
  kind = "outlined",
  ...props
}: Omit<React.ComponentProps<typeof Button>, "size" | "variant"> & {
  kind?: "filled" | "outlined" | "quiet";
}) {
  return (
    <Button
      size="compact"
      type="button"
      variant={
        kind === "filled"
          ? "brand"
          : kind === "quiet"
            ? "ghost-muted"
            : "secondary"
      }
      {...props}
    />
  );
}
