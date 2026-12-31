import { Button } from "@/client/components/ui/button";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { type Icon } from "@phosphor-icons/react";
import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react/ArrowCounterClockwise";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { type ReactNode, useState } from "react";

import { ChatBox, ChatBoxHead, ChatBoxLine } from "./chat-box";
import { ScreenLinkButton } from "./screen-link-button";

/** How many rows a card shows before the rest wait behind Show more. */
export const SHOWN_ROWS = 5;

/**
 * A card's Undo: whether it is undone (here, or already, on this device or
 * another), whether one is running, and the click. `said` is the toast after
 * it: `title`, over `kept` where what changed since was left as it is, or
 * `none` where nothing went back. `left` is what an Undo couldn't take back,
 * by id: the card then shows which rows went back, with no toast, and
 * another Undo is handed them to try again.
 */
export function useChangeCardUndo({
  call,
  leftBefore = [],
  said,
  undoneBefore,
}: {
  call: (left?: readonly string[]) => Promise<{
    left?: readonly string[];
    skipped: number;
    undone: number;
  }>;
  leftBefore?: readonly string[];
  said: { kept: string; none?: string; title: string };
  undoneBefore: boolean;
}) {
  const [undoing, setUndoing] = useState(false);
  const [undoneHere, setUndone] = useState(false);
  const [leftHere, setLeft] = useState<readonly string[]>();
  const undone = undoneBefore || undoneHere;
  const left = leftHere ?? leftBefore;
  const undo = () => {
    setUndoing(true);
    return call(undone ? left : undefined)
      .then(({ left: stayed = [], skipped, undone: count }) => {
        if (count === 0) {
          toast.info(said.none ?? "There was nothing left to undo");
          return;
        }
        setUndone(true);
        setLeft(stayed);
        if (stayed.length > 0) {
          return;
        }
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
  return { left, undo, undone, undoing };
}

/** A card's right edge: Undo while its changes can be taken back, or that they were. */
export function UndoEnd({
  undo,
  undone,
}: {
  undo?: CardUndo;
  undone: boolean;
}) {
  if (undone) {
    return (
      <>
        <CheckIcon className="size-3" />
        Undone
      </>
    );
  }
  return (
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
  );
}

export interface CardUndo {
  busy: boolean;
  onUndo: () => void;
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
  undo?: CardUndo;
  undone?: boolean;
}) {
  return (
    <ChatBox className="max-w-115" data-slot={slot}>
      <ChatBoxHead
        end={<UndoEnd undone={undone} {...(undo && { undo })} />}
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
 * A card for the one thing that changed, which heads its box: its own icon,
 * its name and a line for each change, as one app to connect heads its box.
 */
export function OneChangeCard({
  icon,
  lines,
  name,
  onOpen,
  quiet = false,
  slot,
  undo,
  undone = false,
}: {
  icon: ReactNode;
  lines: readonly { key: string; words: ReactNode }[];
  name: string;
  /** What a click on the name opens. */
  onOpen?: () => void;
  /** For a thing gone or put back. */
  quiet?: boolean;
  slot: string;
  /** Absent where the changes cannot be taken back. */
  undo?: CardUndo;
  undone?: boolean;
}) {
  const nameClassName = cn(
    "block max-w-full min-w-0 truncate",
    quiet && "text-muted-foreground",
  );
  return (
    <ChatBox className="max-w-115" data-slot={slot}>
      <ChatBoxHead
        end={<UndoEnd undone={undone} {...(undo && { undo })} />}
        icon={<span className={cn("flex", quiet && "opacity-50")}>{icon}</span>}
        title={
          onOpen ? (
            <button
              className={cn(nameClassName, "text-left hover:underline")}
              onClick={onOpen}
              type="button"
            >
              {name}
            </button>
          ) : (
            <span className={nameClassName}>{name}</span>
          )
        }
      >
        {lines.map((line) => (
          <ChatBoxLine className={cn(undone && "line-through")} key={line.key}>
            {line.words}
          </ChatBoxLine>
        ))}
      </ChatBoxHead>
    </ChatBox>
  );
}

/**
 * One thing a card names: its name (opening it while it is still there),
 * and a line for each change, from the edge the heading's words start at.
 * `lead` is a mark of the thing's own, right before the name: the heading's
 * icon is the only one at the box's left edge.
 * `quiet` is for a thing gone or put back, and `struck` strikes its lines
 * through once the card is undone. A line is one row high, or up to three
 * where it `wraps`.
 */
export function ChangeRow({
  children,
  lead,
  lines,
  name,
  onOpen,
  opens,
  quiet = false,
  struck = false,
}: {
  /** What stands under the lines, for a change words of its own can't say. */
  children?: ReactNode;
  /** Absent for a thing with no mark of its own. */
  lead?: ReactNode;
  lines: readonly { key: string; words: ReactNode; wraps?: boolean }[];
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
    <li className="min-w-0 pl-7.5">
      <div className="flex min-w-0 items-center gap-1.5">
        {lead !== undefined && (
          <span className={cn("flex shrink-0", quiet && "opacity-50")}>
            {lead}
          </span>
        )}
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
      </div>
      {lines.map((line) => (
        <span
          className={cn(
            "text-xs leading-4 text-faint-foreground",
            line.wraps ? "line-clamp-3" : "block truncate",
            struck && "line-through",
          )}
          key={line.key}
        >
          {line.words}
        </span>
      ))}
      {children}
    </li>
  );
}
