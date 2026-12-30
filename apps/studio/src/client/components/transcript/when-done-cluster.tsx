import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { CancelButton } from "@/client/components/ui/answer-buttons";
import { MESSAGE_FOOTER_ICON_SIZE, SHARED } from "@/client/lib/styles";
import { cn } from "@/client/lib/utils";
import { ArrowUpIcon } from "@phosphor-icons/react/ArrowUp";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { StopCircleIcon } from "@phosphor-icons/react/StopCircle";
import { XIcon } from "@phosphor-icons/react/X";
import { WINDOW_KEPT_FILE } from "@/shared/kept-state";
import { keptByIdAtom, useKeptById, withKept } from "@/client/lib/kept-by-id";
import { useAtomValue, useStore } from "jotai";
import { selectAtom } from "jotai/utils";
import { isEqual } from "radashi";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { z } from "zod";

import { ClippedText } from "../clipped-text";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Textarea } from "../ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

/** A message waiting for the agent to be done, as the chat's activity lists it. */
export interface WhenDoneMessage {
  id: string;
  prompt: string;
}

/** What can be done to the messages waiting for the agent to be done. */
export interface WhenDoneActions {
  onEdit: (id: string, prompt: string) => void;
  onRemove: (id: string) => void;
  /** Sends that one at once, for the agent to read at its next step. */
  onSendNow: (id: string) => void;
  /** Stops the step in flight and sends every one waiting, together. */
  onStopAndSend: () => void;
}

// The outline's color, the tint a sent message is filled with, a step darker
// so it reads as a line.
const OUTLINE =
  "border-[oklch(from_var(--color-brand-500)_0.75_0.07_h)] dark:border-[oklch(from_var(--color-brand-500)_0.45_0.07_h)]";

/**
 * The words typed into each waiting message open in place, by its id, kept
 * with the window so the box opens again with them when the chat is drawn
 * again, after a switch of tabs or a reload. Removed on Save and Cancel.
 */
const editsAtom = keptByIdAtom(
  WINDOW_KEPT_FILE,
  "when-done-edits.v1",
  z.string(),
);

/** The ids of the waiting messages with words kept, drawn again only as the list changes. */
const keptEditIdsAtom = selectAtom(
  editsAtom,
  (all) => Object.keys(all),
  isEqual,
);

/**
 * The messages the person sent to go once the agent is done, at the chat's
 * end: outlined and unfilled, their words in the outline's teal, since
 * nothing has read them, packed together
 * under one Sends when done, since they go to the agent together. A long one
 * is cut, so the work it waits on stays in view.
 */
export function WhenDoneCluster({
  actions,
  messages,
}: {
  actions: WhenDoneActions;
  messages: readonly WhenDoneMessage[];
}) {
  const [editing, setEditing] = useState<string>();
  const keptEditIds = useAtomValue(keptEditIdsAtom);
  const open =
    editing ?? messages.find((message) => keptEditIds.includes(message.id))?.id;
  const store = useStore();
  const close = (id: string) => {
    store.set(editsAtom, (all) => withKept(all, id, undefined));
    setEditing(undefined);
  };
  return (
    <div className="flex flex-col gap-1" data-slot="when-done">
      {messages.map((message, index) =>
        open === message.id ? (
          <EditWhenDone
            id={message.id}
            key={message.id}
            onCancel={() => {
              close(message.id);
            }}
            onSave={(prompt) => {
              close(message.id);
              if (prompt.trim() !== "" && prompt !== message.prompt) {
                actions.onEdit(message.id, prompt.trim());
              }
            }}
            prompt={message.prompt}
            takesCaret={editing === message.id}
          />
        ) : (
          <WhenDoneBubble
            actions={actions}
            isOverMessage={index < messages.length - 1}
            key={message.id}
            message={message}
            onEdit={() => {
              setEditing(message.id);
            }}
          />
        ),
      )}
      <p className="flex items-center justify-end gap-1.5 pt-1 pr-1 text-xs text-faint-foreground select-none">
        <ClockIcon className="size-3.5" />
        Sends when done
      </p>
    </div>
  );
}

function WhenDoneBubble({
  actions,
  isOverMessage,
  message,
  onEdit,
}: {
  actions: WhenDoneActions;
  /** Another one waiting stands right under it, so its last corner is round. */
  isOverMessage: boolean;
  message: WhenDoneMessage;
  onEdit: () => void;
}) {
  const [isMenuOpen, setMenuOpen] = useState(false);
  return (
    <div className="group/bubble-row flex w-full items-end justify-end gap-1">
      <div
        className={cn(
          "flex shrink-0 items-center pb-2 opacity-0 group-hover/bubble-row:opacity-100 focus-within:opacity-100",
          isMenuOpen && "opacity-100",
        )}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              aria-label="Edit"
              className={SHARED.messageFooterButton}
              onClick={onEdit}
              type="button"
            >
              <PencilSimpleIcon size={MESSAGE_FOOTER_ICON_SIZE} />
            </button>
          </TooltipTrigger>
          <TooltipContent>Edit</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              aria-label="Remove"
              className={SHARED.messageFooterButton}
              onClick={() => {
                actions.onRemove(message.id);
              }}
              type="button"
            >
              <XIcon size={MESSAGE_FOOTER_ICON_SIZE} />
            </button>
          </TooltipTrigger>
          <TooltipContent>Remove</TooltipContent>
        </Tooltip>
        <DropdownMenu onOpenChange={setMenuOpen} open={isMenuOpen}>
          <DropdownMenuTrigger asChild>
            <button
              aria-label="More"
              className={SHARED.messageFooterButton}
              onContextMenu={(event) => {
                event.preventDefault();
                setMenuOpen(true);
              }}
              type="button"
            >
              <DotsThreeIcon size={MESSAGE_FOOTER_ICON_SIZE} weight="bold" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onSelect={() => {
                actions.onSendNow(message.id);
              }}
            >
              <ArrowUpIcon />
              Send Now
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={actions.onStopAndSend}>
              <StopCircleIcon />
              Stop and Send
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onEdit}>
              <PencilSimpleIcon />
              Edit
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                actions.onRemove(message.id);
              }}
            >
              <XIcon />
              Remove
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div
        className={cn(
          "max-w-[80%] rounded-2xl border-[1.5px] border-dashed bg-background px-[12.5px] py-[6.5px] text-[15px] leading-5.5 text-brand-500 dark:text-brand-300",
          !isOverMessage && "rounded-br-md",
          OUTLINE,
        )}
        // The bubble's own menu, as its ⋯ opens it, unless words in it are
        // selected, which keep the menu that copies them.
        onContextMenu={(event) => {
          const selection = window.getSelection();
          if (
            selection &&
            !selection.isCollapsed &&
            event.currentTarget.contains(selection.anchorNode)
          ) {
            return;
          }
          event.preventDefault();
          setMenuOpen(true);
        }}
      >
        <ClippedText
          isCentered
          keptAs={`when-done:${message.id}`}
          linePx={22}
          lines={4}
          text={message.prompt}
        />
      </div>
    </div>
  );
}

/** One waiting message open in place, as Edit message opens a sent one. */
function EditWhenDone({
  id,
  onCancel,
  onSave,
  prompt,
  takesCaret,
}: {
  id: string;
  onCancel: () => void;
  onSave: (prompt: string) => void;
  prompt: string;
  /** Whether the person just opened it, rather than the chat being drawn again with it open. */
  takesCaret: boolean;
}) {
  const [kept, keep] = useKeptById(editsAtom, id);
  const [words, setWords] = useState(kept ?? prompt);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  // Opens with the caret after the words, to add to them.
  const placeCaret = useEffectEvent(() => {
    const box = boxRef.current;
    if (box && takesCaret) {
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    }
  });
  useEffect(() => {
    placeCaret();
  }, []);
  return (
    <div className="flex w-full flex-col items-end gap-2 pb-2">
      <Textarea
        className="max-w-[80%] px-3.5 text-[15px] leading-5.5 md:text-[15px]"
        onChange={(event) => {
          setWords(event.target.value);
          keep(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) {
            return;
          }
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          } else if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            onSave(words);
          }
        }}
        ref={boxRef}
        value={words}
      />
      <div className="flex gap-2">
        <CancelButton onClick={onCancel} size="sm" variant="ghost">
          Cancel
        </CancelButton>
        <Button
          onClick={() => {
            onSave(words);
          }}
          size="sm"
          variant="brand"
        >
          Save
          <ShortcutKeys accelerator="Enter" aria-hidden />
        </Button>
      </div>
    </div>
  );
}
