import { chatOfHeld } from "@/client/components/window/drag/held-chat";
import { attachedOfHeldTab } from "@/client/components/window/drag/held-tabs";
import {
  dragAtom,
  useDropTarget,
} from "@/client/components/window/drag/session";
import {
  carriesFiles,
  whenUnheard,
} from "@/client/components/window/drag/native-drag";
import { DROP_LOOK } from "@/client/components/window/drag/tone";
import { type Held, placeOf } from "@/client/components/window/drag/types";
import { windowTabsAtom } from "@/client/components/window/window-tabs";
import { type DropHandlers } from "@/client/hooks/use-file-drop-region";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import {
  isSelfFileDrag,
  releaseSelfFileDrag,
} from "@/client/lib/self-file-drag";
import { captureException } from "@/client/lib/capture-exception";
import { splitTransferItems } from "@/client/lib/transfer-items";
import { cn } from "@/client/lib/utils";
import { PaperclipIcon } from "@phosphor-icons/react/Paperclip";
import { type ChatId } from "@instrument-org/workspace/client";
import { getDefaultStore, useAtomValue } from "jotai";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

/**
 * A box that takes a dropped file, the composer's, and the only thing that
 * says so: its own outline, a little outside it, so the rest of the page
 * around it still takes what is held as the page does (a side, a split).
 * A place of Files' sidebar or Files menu held by the window's own drag goes
 * in as the folder it names, the way that folder dragged from Files' listing
 * does, under the same outline. A chat held, by the pointer or the
 * system's drag, goes with the message as its chip (`onChatDropped`), all
 * but the chat the box is for. A tab of a file, a folder or a web page held
 * the same way goes with it as that file by its path (`onFilePathDropped`),
 * that folder, or the page's link (`onLinkDropped`), and the tab stays
 * where it was.
 */
export function FileDropRegion({
  children,
  className,
  enabled = true,
  note,
  onChatDropped,
  onFilePathDropped,
  onFilesDropped,
  onFoldersDropped,
  onLinkDropped,
  ownChat,
}: DropHandlers & {
  children: ReactNode;
  className?: string;
  /** Puts a chat let go on the box on the message. */
  onChatDropped?: (chat: ChatId) => void;
  /** Attaches a file on the computer, by its path, where it lies: a file's tab let go on the box. */
  onFilePathDropped?: (path: string) => void;
  /** Puts a web page's link in the message: its tab let go on the box. */
  onLinkDropped?: (url: string) => void;
  /** The chat the box writes in, which never goes with its own message. */
  ownChat?: ChatId;
  // Off where the box is not in front: every open tab stays mounted in one
  // web contents, so without this a single drop fans out to every tab's
  // composer.
  enabled?: boolean;
  note: string;
}) {
  const [isDragging, setIsDragging] = useState(false);
  const box = useId();
  const landing = useAtomValue(dragAtom)?.landing;
  // A place or a chat the window's drag holds, over this box.
  const isHeldHere = landing?.kind === "attach" && landing.box === box;
  // Where the window's drag has a landing of its own (a split target drawn
  // over the box), letting go goes there, so the box says nothing.
  const isTakenElsewhere = landing !== undefined && !isHeldHere;
  const regionRef = useRef<HTMLDivElement>(null);
  const dragDepthRef = useRef(0);

  // The handlers are rebuilt every render (one closes over the attachment
  // list), so they are held steady: binding them would rebind the region's
  // listeners mid-drag.
  const handlers = useSteadyCallbacks({
    onChatDropped,
    onFilePathDropped,
    onFilesDropped,
    onFoldersDropped,
    onLinkDropped,
  });

  /** What of something held the box takes: a place, a chat other than its own, or what a tab of a file, folder or web page shows. */
  const takenOf = (
    held: Held,
  ):
    | undefined
    | { chat: ChatId }
    | { place: string }
    | {
        shows: NonNullable<ReturnType<typeof attachedOfHeldTab>>;
        tab: string;
      } => {
    const place = onFoldersDropped ? placeOf(held) : undefined;
    if (place) {
      return { place: place.path };
    }
    const { tabs } = getDefaultStore().get(windowTabsAtom);
    const chat = onChatDropped ? chatOfHeld(held, tabs) : undefined;
    if (chat !== undefined) {
      return chat === ownChat ? undefined : { chat };
    }
    if (held.kind !== "tab") {
      return undefined;
    }
    const shows = attachedOfHeldTab(held, tabs);
    const isTaken =
      (shows?.kind === "file" && onFilePathDropped) ||
      (shows?.kind === "folder" && onFoldersDropped) ||
      (shows?.kind === "link" && onLinkDropped);
    return shows && isTaken ? { shows, tab: held.id } : undefined;
  };

  useDropTarget(
    enabled &&
      (onFoldersDropped || onChatDropped || onFilePathDropped || onLinkDropped)
      ? {
          land: (held) => {
            const taken = takenOf(held);
            if (!taken) {
              return;
            }
            if ("chat" in taken) {
              handlers.onChatDropped?.(taken.chat);
              return;
            }
            if ("place" in taken) {
              handlers.onFoldersDropped?.([
                { path: taken.place, type: "folder" },
              ]);
              return;
            }
            const { shows } = taken;
            if (shows.kind === "link") {
              handlers.onLinkDropped?.(shows.url);
            } else if (shows.kind === "file") {
              handlers.onFilePathDropped?.(shows.path);
            } else {
              handlers.onFoldersDropped?.([
                { path: shows.path, type: "folder" },
              ]);
            }
          },
          landingAt: (_, { held }) => {
            const taken = takenOf(held);
            if (!taken) {
              return undefined;
            }
            if ("chat" in taken) {
              return { box, chat: taken.chat, kind: "attach" };
            }
            return "tab" in taken
              ? { box, kind: "attach", tab: taken.tab }
              : { box, kind: "attach" };
          },
          rect: ({ held }) => {
            const region = regionRef.current;
            if (!takenOf(held) || !region?.checkVisibility()) {
              return undefined;
            }
            const { height, left, top, width } = region.getBoundingClientRect();
            return width > 0 && height > 0
              ? { height, left, top, width }
              : undefined;
          },
        }
      : undefined,
  );

  useEffect(() => {
    const region = regionRef.current;
    if (!region || !enabled) {
      return;
    }

    const endDrag = () => {
      unheard.stop();
      dragDepthRef.current = 0;
      setIsDragging(false);
      // Every way a drag ends passes through here, including leaving the
      // window, which is what makes coming back afterwards count as deliberate.
      releaseSelfFileDrag();
    };

    // `dragover` keeps firing while a drag is over the element, on a timer of
    // its own rather than on movement, so silence means the drag is gone. Only
    // the overlay rides on this -- a drop is handled whether or not the
    // overlay is up -- so clearing a beat early costs nothing, while leaving
    // it up leaves an overlay nobody can dismiss.
    const unheard = whenUnheard(endDrag);

    const handleDragEnter = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current++;
      // Counted but not drawn: the depth has to stay balanced against the
      // leave that follows, while a ring would be offering to take a file this
      // app is in the middle of handing out.
      if (carriesFiles(e) && !isSelfFileDrag(region)) {
        setIsDragging(true);
        unheard.heard();
      }
    };

    const handleDragLeave = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      // A `dragleave` whose `dragenter` went to nobody is not this drag ending,
      // and there are two ways to receive one: listeners that bound while a
      // drag was already in flight, and the moment this app hands the OS a
      // drag of its own. Both are read the same way -- the count is clamped
      // rather than passing below zero, where it would never return and strand
      // the overlay, and a leave that was never entered ends nothing.
      const wasInside = dragDepthRef.current > 0;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (wasInside && dragDepthRef.current === 0) {
        endDrag();
      }
    };

    const handleDragOver = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      unheard.heard();
    };

    const handleDrop = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      // Read before `endDrag`, which is what clears it.
      const isOwnDrag = isSelfFileDrag(region);
      endDrag();

      // A file this app put in the air, let go again without ever leaving the
      // window. Attaching a chat's own file to that same chat is not what
      // anyone was reaching for; a click that moved far enough to drag is.
      if (isOwnDrag || !e.dataTransfer) {
        return;
      }

      // Split by what each item is rather than passing the whole file list on:
      // a folder rides in `dataTransfer.files` as well, so a drop mixing the two
      // would otherwise hand the folder to the file handler as a file with no
      // bytes behind it.
      const { files, folders, unresolvedFolders } = splitTransferItems({
        getFilePath: window.api.getFilePath,
        items: e.dataTransfer.items,
      });

      if (folders.length > 0) {
        handlers.onFoldersDropped?.(folders);
      } else if (unresolvedFolders > 0) {
        captureException(
          new Error("Could not get folder paths from dropped items"),
        );
      }

      if (files.length > 0) {
        const fileList = new DataTransfer();
        for (const file of files) {
          fileList.items.add(file);
        }
        handlers.onFilesDropped(fileList.files);
      }
    };

    region.addEventListener("dragenter", handleDragEnter);
    region.addEventListener("dragleave", handleDragLeave);
    region.addEventListener("dragover", handleDragOver);
    region.addEventListener("drop", handleDrop);

    return () => {
      endDrag();
      region.removeEventListener("dragenter", handleDragEnter);
      region.removeEventListener("dragleave", handleDragLeave);
      region.removeEventListener("dragover", handleDragOver);
      region.removeEventListener("drop", handleDrop);
    };
  }, [enabled, handlers]);

  return (
    // `isolate` so the overlay stacks against this region's own contents and
    // nothing else; see docs/findings/leaking-z-index-stacks.md.
    <div
      className={cn("relative isolate", className)}
      // Where a side's page leaves files to this region rather than opening
      // them as tabs (`useSidePagesTarget`).
      {...(enabled ? { "data-file-drop-region": "" } : {})}
      ref={regionRef}
    >
      {children}
      {((isDragging && !isTakenElsewhere) || isHeldHere) && (
        <div
          className={cn(
            "pointer-events-none absolute -inset-1.5 z-10 flex items-center justify-center rounded-[26px]",
            DROP_LOOK.attach,
          )}
        >
          <span className="flex items-center gap-2 rounded-full bg-popover px-4 py-2 text-sm font-medium shadow-float-lg">
            <PaperclipIcon className="size-4 text-brand-600" />
            {note}
          </span>
        </div>
      )}
    </div>
  );
}
