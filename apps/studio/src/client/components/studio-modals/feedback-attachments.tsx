import {
  CancelButton,
  DefaultButton,
} from "@/client/components/ui/answer-buttons";
import { fieldSurface } from "@/client/components/ui/field-surface";
import { useCaptures } from "@/client/components/captures/capture-store";
import { CapturesGrid } from "@/client/components/captures/captures-grid";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogTitle,
} from "@/client/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { cn, osConventions } from "@/client/lib/utils";
import {
  buildDescription,
  type Capture,
  type CaptureBuild,
  isSameBuild,
} from "@/shared/captures";
import { CameraIcon } from "@phosphor-icons/react/Camera";
import { ImageIcon } from "@phosphor-icons/react/Image";
import { MonitorIcon } from "@phosphor-icons/react/Monitor";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";

import { type ReactNode, useRef, useState } from "react";

/** The least the note's field shrinks to: its `min-h-24`. */
const NOTE_FLOOR = "6rem";
/** The row with the plus: `size-7` and `pb-1.5`. */
const ROW_HEIGHT = "2.125rem";
/** One line of chips: `h-7`, `pt-2.5` and `pb-0.5`. */
const CHIPS_HEIGHT = "2.5rem";

/** An image in the note, and the capture it came from when it is one. */
export type NoteImage = {
  capture?: Capture;
  id: string;
  name: string;
  src: string;
};

/** A part taken out of what goes, which the plus offers to put back. */
export type RemovedPart = {
  icon: ReactNode;
  id: string;
  label: string;
  onAdd: () => void;
};

/**
 * The note's field with what goes with it inside, as the chat's box has
 * them: the chips at its top, the words, then a row with the plus and
 * `trailing` at its right. The plus offers the parts taken out, a screenshot
 * of the app and images, and in developer mode the captures; a capture from
 * another build than the one sending is named under the field. The field
 * takes the room left to it and scrolls inside, while the chips and the row
 * below it stay in view.
 */
export function NoteWithAttachments({
  build,
  canAdd,
  children,
  chips,
  images,
  onAddCaptures,
  onAddImages,
  onScreenshot,
  problems,
  removed,
  status,
  trailing,
}: {
  /** The build running, when developer mode shows captures' builds. */
  build?: CaptureBuild;
  /** Whether there is room for another image. */
  canAdd: boolean;
  /** The note's own text field. */
  children: ReactNode;
  /** What goes with the note, a chip each, over the words. */
  chips: ReactNode;
  images: readonly NoteImage[];
  /** Opens the captures to pick from, in developer mode only. */
  onAddCaptures?: () => void;
  onAddImages: () => void;
  /** Takes a screenshot of the app, once the menu is gone. */
  onScreenshot: () => void;
  problems: readonly string[];
  removed: readonly RemovedPart[];
  /** Shown in the row in place of the line about adding images. */
  status?: ReactNode;
  /** At the right of the row below the field. */
  trailing?: ReactNode;
}) {
  const others = build
    ? images.filter(
        (image) =>
          image.capture?.meta && !isSameBuild(image.capture.meta.build, build),
      )
    : [];
  const otherBuilds = [
    ...new Set(
      others.flatMap((image) =>
        image.capture?.meta ? [buildDescription(image.capture.meta.build)] : [],
      ),
    ),
  ];
  // What a row opens, held until the menu is gone: a screenshot taken while
  // the menu is still leaving would have it in the picture.
  const afterMenu = useRef<(() => void) | null>(null);

  return (
    // The field grows with its words and gives them back when the dialog runs
    // out of room, while the rows around it keep their height. The floor is
    // spelled out because a column's item can shrink no further than its
    // laid-out height, which here is all of the words.
    <div
      // A short window's floor is the field's two lines.
      className="flex flex-col gap-2 short:[--note-floor:3rem]"
      style={{
        minHeight: `calc(var(--note-floor, ${NOTE_FLOOR}) + ${ROW_HEIGHT}${chips ? ` + ${CHIPS_HEIGHT}` : ""})`,
      }}
    >
      <div
        className={cn(
          fieldSurface,
          "flex min-h-0 flex-col rounded-xl",
          // The note inside has the keyboard, so the field's focus is drawn
          // here, as `fieldSurface` draws it for a field that has it itself.
          "focus-within:outline-[3px] focus-within:outline-offset-0 focus-within:outline-ring/50 focus-within:[outline-style:solid] dark:focus-within:border-ring dark:focus-within:outline-ring/25",
        )}
      >
        {chips && (
          // A row of chips at least, and as many as fit up to the cap,
          // scrolling once the note is down to its floor. `pb-0.5`: the
          // scroller would clip the ring under the last line of chips.
          <div
            className="flex max-h-32 min-h-10 flex-wrap items-start gap-2 overflow-y-auto scroll-fade-y px-2.5 pt-2.5 pb-0.5"
            data-slot="feedback-chips"
          >
            {chips}
          </div>
        )}
        {children}
        <div className="flex shrink-0 items-center gap-1 px-1.5 pb-1.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                aria-label="Add to your feedback"
                // The chat box's plus, at the size of this row.
                className="size-7 rounded-full bg-muted p-0 text-foreground/60 not-disabled:hover:bg-black/10 dark:not-disabled:hover:bg-white/15"
                size="icon"
                variant="ghost"
              >
                {/* oxlint-disable-next-line studio/bold-icons -- the chat box's plus, regular as it draws it */}
                <PlusIcon className="size-4" weight="regular" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              // The chat box's menu: its width, and its corner, a row's that
              // corner less the 4px it sits in by.
              className="w-72 rounded-[20px] [&_[role=menuitem]]:rounded-2xl"
              onCloseAutoFocus={(event) => {
                const next = afterMenu.current;
                afterMenu.current = null;
                if (next) {
                  event.preventDefault();
                  next();
                }
              }}
            >
              {removed.map((part) => (
                <DropdownMenuItem key={part.id} onSelect={part.onAdd}>
                  {part.icon}
                  <span className="min-w-0 flex-1 truncate">{part.label}</span>
                </DropdownMenuItem>
              ))}
              {removed.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem
                disabled={!canAdd}
                onSelect={() => {
                  afterMenu.current = onScreenshot;
                }}
              >
                <MonitorIcon />
                Screenshot of the App
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!canAdd} onSelect={onAddImages}>
                <ImageIcon />
                Images from{" "}
                {osConventions().thisComputer.replace(/^this /, "your ")}…
              </DropdownMenuItem>
              {onAddCaptures && (
                <DropdownMenuItem disabled={!canAdd} onSelect={onAddCaptures}>
                  <CameraIcon />
                  Captures…
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {status ??
            (images.length === 0 && (
              <span className="truncate text-xs text-muted-foreground">
                Add images, or paste or drop them here
              </span>
            ))}
          {trailing}
        </div>
      </div>
      {otherBuilds.length > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-warning-700">
          <WarningCircleIcon className="mt-px size-3.5 shrink-0" />
          {others.length === 1
            ? `This capture is from ${otherBuilds.join(", ")}, not the build sending it.`
            : `These captures are from ${otherBuilds.join(", ")}, not the build sending them.`}
        </p>
      )}
      {problems.map((line) => (
        <p
          className="flex items-start gap-1.5 text-xs text-destructive"
          key={line}
        >
          <WarningCircleIcon className="mt-px size-3.5 shrink-0" />
          {line}
        </p>
      ))}
    </div>
  );
}

/** The developer's captures to pick from, newest first, at most `room` of them. */
export function CapturePicker({
  onClose,
  onPick,
  room,
}: {
  onClose: () => void;
  onPick: (captures: Capture[]) => void;
  room: number;
}) {
  const captures = useCaptures();
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
    >
      <DialogContent
        className="flex flex-col gap-0 p-0"
        maxHeight="40rem"
        maxWidth="38rem"
      >
        <div className="px-6 pt-6 pb-4">
          <DialogTitle>Add captures</DialogTitle>
        </div>
        <DialogBody className="mx-0 px-6">
          {captures.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              You don’t have any captures yet.
            </p>
          ) : (
            <CapturesGrid
              captures={captures}
              onPick={(capture) => {
                setPicked((current) =>
                  current.includes(capture.name)
                    ? current.filter((name) => name !== capture.name)
                    : current.length < room
                      ? [...current, capture.name]
                      : current,
                );
              }}
              selected={new Set(picked)}
            />
          )}
        </DialogBody>
        <div className="flex items-center gap-2 px-6 pt-4 pb-6">
          <span className="flex-1 text-xs text-muted-foreground">
            {picked.length > 0 ? `${picked.length} of ${room} picked` : ""}
          </span>
          <CancelButton onClick={onClose}>Cancel</CancelButton>
          <DefaultButton
            disabled={picked.length === 0}
            onClick={() => {
              onPick(
                picked.flatMap(
                  (name) =>
                    captures.find((capture) => capture.name === name) ?? [],
                ),
              );
              onClose();
            }}
          >
            Add
          </DefaultButton>
        </div>
      </DialogContent>
    </Dialog>
  );
}
