import { Button } from "@/client/components/ui/button";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { type Icon } from "@phosphor-icons/react";
import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react/ArrowCounterClockwise";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { type ReactNode, useState } from "react";

import { ChatBox, ChatBoxHead } from "./chat-box";
import { ScreenLinkButton } from "./screen-link-button";

/** How many rows a card shows before the rest wait behind Show more. */
export const SHOWN_ROWS = 5;

/**
 * A card's Undo: whether it is undone (here, or already, on this device or
 * another), whether one is running, and the click. `said` is the toast after
 * it: `title`, over `kept` where what changed since was left as it is.
 */
export function useChangeCardUndo({
  call,
  said,
  undoneBefore,
}: {
  call: () => Promise<{ skipped: number; undone: number }>;
  said: { kept: string; title: string };
  undoneBefore: boolean;
}) {
  const [undoing, setUndoing] = useState(false);
  const [undoneHere, setUndone] = useState(false);
  const undo = () => {
    setUndoing(true);
    return call()
      .then(({ skipped, undone: count }) => {
        if (count === 0) {
          toast.info("There was nothing left to undo");
          return;
        }
        setUndone(true);
        toast.success(said.title, {
          description: skipped === 0 ? undefined : said.kept,
        });
      })
      .catch((error: unknown) => {
        toast.error("Couldn’t undo that", { cause: error });
      })
      .finally(() => {
        setUndoing(false);
      });
  };
  return { undo, undone: undoneBefore || undoneHere, undoing };
}

/**
 * What a turn changed of one kind, as a box under the reply: an icon and a
 * heading drawn from the changes, Undo where they can be taken back, then a
 * row per thing, the rest past a few behind Show more.
 */
export function ChangeCard({
  children,
  heading,
  hidden = 0,
  icon: HeadIcon,
  onShowMore,
  slot,
  undo,
  undone = false,
}: {
  children: ReactNode;
  heading: string;
  /** How many rows wait behind Show more. */
  hidden?: number;
  icon: Icon;
  onShowMore?: () => void;
  slot: string;
  /** Absent where the changes cannot be taken back, or none still stands. */
  undo?: { busy: boolean; onUndo: () => void };
  undone?: boolean;
}) {
  return (
    <ChatBox className="max-w-115" data-slot={slot}>
      <ChatBoxHead
        end={
          undone ? (
            <>
              <CheckIcon className="size-3" />
              Undone
            </>
          ) : (
            undo && (
              <Button
                className="-my-0.5 -mr-1.5"
                disabled={undo.busy}
                onClick={undo.onUndo}
                size="xs"
                variant="ghost-muted"
              >
                <ArrowCounterClockwiseIcon />
                Undo
              </Button>
            )
          )
        }
        icon={<HeadIcon />}
        title={
          <span className={cn(undone && "text-muted-foreground")}>
            {heading}
          </span>
        }
      />
      <ul className="mt-2 flex flex-col gap-2">{children}</ul>
      {hidden > 0 && onShowMore && (
        <button
          className="mt-1 -mb-1 w-full py-1 pl-7.5 text-left text-xs text-muted-foreground hover:text-foreground"
          onClick={onShowMore}
          type="button"
        >
          Show {hidden.toString()} more
        </button>
      )}
    </ChatBox>
  );
}

/**
 * One thing a card names: its name (opening it while it is still there),
 * and a line for each change, from the edge the heading's words start at.
 * `lead` is a mark of the thing's own, which stands under the heading's icon.
 * `quiet` is for a thing gone or put back, and `struck` strikes its lines
 * through once the card is undone.
 */
export function ChangeRow({
  lead,
  lines,
  name,
  onOpen,
  opens,
  quiet = false,
  struck = false,
}: {
  /** Absent for a thing with no mark of its own. */
  lead?: ReactNode;
  lines: readonly { key: string; words: ReactNode }[];
  name: ReactNode;
  /** What a click on the name opens, where that has no address of its own (a dialog); `opens` for a page. */
  onOpen?: () => void;
  /** The page the name links to, and what a plain click on it does. */
  opens?: { href: string; open: () => void; title: string };
  quiet?: boolean;
  struck?: boolean;
}) {
  const nameClassName = cn(
    "block max-w-full min-w-0 truncate text-[13px] leading-5",
    quiet ? "text-muted-foreground" : "text-foreground",
  );
  return (
    <li className="flex min-w-0 items-start gap-2.5">
      <span
        className={cn(
          "flex size-5 shrink-0 items-center justify-center",
          quiet && "opacity-50",
        )}
      >
        {lead}
      </span>
      <div className="min-w-0 flex-1">
        {opens ? (
          <ScreenLinkButton
            className={cn(nameClassName, "text-left hover:underline")}
            {...opens}
          >
            {name}
          </ScreenLinkButton>
        ) : onOpen ? (
          <button
            className={cn(nameClassName, "text-left hover:underline")}
            onClick={onOpen}
            type="button"
          >
            {name}
          </button>
        ) : (
          <span className={nameClassName}>{name}</span>
        )}
        {lines.map((line) => (
          <span
            className={cn(
              "block truncate text-xs leading-4 text-faint-foreground",
              struck && "line-through",
            )}
            key={line.key}
          >
            {line.words}
          </span>
        ))}
      </div>
    </li>
  );
}
