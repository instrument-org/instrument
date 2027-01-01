import { type ReactNode, useState } from "react";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { QuestionIcon } from "@phosphor-icons/react/Question";
import { StopIcon } from "@phosphor-icons/react/Stop";

import { Spinner } from "@/client/components/ui/spinner";
import { cn } from "@/client/lib/utils";

/** How far along what a press asked for is; `idle` is a press with nothing to show for it. */
export type PressStanding = "done" | "idle" | "stopped" | "waiting" | "working";

/**
 * A button the person pressed on something in a reply, on their side of the
 * chat where a message of theirs would be: what they pressed and what it was
 * on. Its first words begin as the button's and become what came of it. For a
 * press that says nothing in the person's own words; one that does (a
 * suggested reply) is a message.
 */
export function PressChip({
  buttons,
  end,
  icon,
  isQueued = false,
  name,
  onOpen,
  says,
  standing,
  words,
}: {
  /** What can be done about it, shown beside it while the pointer is on its row. */
  buttons?: ReactNode;
  /** Set off at its end: how many are done, or what it waits for. */
  end?: string | undefined;
  /** What it was pressed on, drawn while there is no standing to show. */
  icon: ReactNode;
  /** Faded until the agent reads it. */
  isQueued?: boolean;
  /** Who or what the thing it was pressed on is for. */
  name?: string | undefined;
  /** Goes to what it was pressed on. */
  onOpen?: (() => void) | undefined;
  /** The button's words, then what came of it. */
  says: string;
  standing: PressStanding;
  /** The first of the thing's own words. */
  words?: string | undefined;
}) {
  // What it opened with is drawn as it stands, and only a change fades in.
  const [opened] = useState(says);
  const [hasChanged, setHasChanged] = useState(false);
  if (says !== opened && !hasChanged) {
    setHasChanged(true);
  }
  const Frame = onOpen ? "button" : "div";
  return (
    <div className="group/press-row flex w-full items-center justify-end gap-1">
      {buttons && (
        <div
          className="flex shrink-0 items-center opacity-0 group-hover/press-row:opacity-100 focus-within:opacity-100"
          data-message-actions=""
        >
          {buttons}
        </div>
      )}
      <Frame
        className={cn(
          // Opaque, for the card it passes over on its way from the button.
          "flex h-9 max-w-[min(100%,41rem)] min-w-0 items-center gap-2 rounded-2xl bg-[color-mix(in_oklab,var(--color-foreground)_4%,var(--color-background))] pr-3.5 pl-3 text-left text-sm text-foreground ring-1 ring-border transition-opacity select-none",
          onOpen &&
            "hover:bg-[color-mix(in_oklab,var(--color-foreground)_7%,var(--color-background))]",
          isQueued && "opacity-60",
        )}
        data-press={standing}
        data-sent-bubble=""
        {...(onOpen && { onClick: onOpen, type: "button" as const })}
      >
        <span aria-hidden className="grid size-4 shrink-0 place-items-center">
          {standing === "working" ? (
            <Spinner
              className="size-3.5 text-brand-600 dark:text-brand-400"
              delay={0}
            />
          ) : standing === "done" ? (
            <CheckIcon className="size-4 text-brand-600 dark:text-brand-400" />
          ) : standing === "waiting" ? (
            <QuestionIcon className="size-4 text-muted-foreground" />
          ) : standing === "stopped" ? (
            <StopIcon className="size-4 text-muted-foreground" />
          ) : (
            <span className="text-muted-foreground [&_svg]:size-4">{icon}</span>
          )}
        </span>
        <span
          className={cn(
            "max-w-3/5 shrink-0 truncate font-medium tabular-nums",
            hasChanged && "press-chip-said",
          )}
          data-slot="user-message-content"
          key={says}
        >
          {says}
        </span>{" "}
        {/* The words give way first. */}
        {name && (
          <span
            className="max-w-1/2 min-w-0 shrink-[0.01] truncate text-foreground/80"
            dir="auto"
          >
            {name}
          </span>
        )}{" "}
        {words && (
          <span
            className="min-w-0 shrink truncate text-muted-foreground"
            dir="auto"
          >
            {words}
          </span>
        )}{" "}
        {end && (
          <span className="shrink-0 border-l border-border pl-2 text-muted-foreground tabular-nums">
            {end}
          </span>
        )}
      </Frame>
    </div>
  );
}
