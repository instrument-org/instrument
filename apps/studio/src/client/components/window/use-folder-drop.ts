import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import { type FileSystemItem } from "@/client/components/extend/file-system-types";
import {
  endOwnFileDrag,
  isOwnFileDragOf,
  isSelfFileDrag,
  ownFileDragInAir,
  sawOwnFileDrag,
  releaseSelfFileDrag,
} from "@/client/lib/self-file-drag";
import { isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { WINDOW_ID } from "@instrument-org/workspace/client";
import { useQueryClient } from "@tanstack/react-query";
import { getDefaultStore } from "jotai";
import { type RefObject, useEffect, useState } from "react";

import {
  macosAsksFirst,
  movableInto,
  parentPrefixOf,
} from "./computer-folder-paths";
import { carriesFiles, whenUnheard } from "./drag/native-drag";
import { filesOfDrop } from "./drag/held-tabs";
import { dragAtom } from "./drag/session";
import { dropEffectOf } from "./finder-actions";
import { folderOf } from "@/shared/window/host-path";
import { maySpring, SPRING_FLASH_MS, springTimer } from "./spring-loading";
import { type useFinderFileActions } from "./use-finder-file-actions";
import { type useFolderListings } from "./use-folder-listings";
import { type GoFiles } from "./use-files-step";

type FileActions = ReturnType<typeof useFinderFileActions>;

/**
 * Files dragged over the Computer page's folder: the folder that would take
 * them, a folder a drag rests on opening, and the drop.
 */
export function useFolderDrop({
  browserRef,
  copyInto,
  current,
  dropHostPathOf,
  go,
  hostPathOf,
  isDropOpen,
  itemsByPath,
  moveInto,
  path,
  readAhead,
  refusalOf,
  root,
  rootHostPath,
}: {
  browserRef: RefObject<HTMLDivElement | null>;
  copyInto: FileActions["copyInto"];
  current: string;
  dropHostPathOf: (prefix: string) => string;
  go: GoFiles;
  hostPathOf: (prefix: string, base?: string) => string;
  isDropOpen: boolean;
  itemsByPath: ReadonlyMap<string, FileSystemItem>;
  moveInto: FileActions["moveInto"];
  path: string;
  readAhead: (prefix: string) => void;
  refusalOf: ReturnType<typeof useFolderListings>["refusalOf"];
  root: string;
  rootHostPath: string | undefined;
}) {
  const queryClient = useQueryClient();
  // Files dropped on the folder are copied into it: onto a folder's row, into
  // that folder; onto a file's row, into the folder that lists it; anywhere
  // else, into the folder the pointer is over (a column's own, in the
  // columns). The folder taking it is outlined while the drag is over it:
  // its row when the drag is on that, and otherwise, in the columns, its
  // column. The Finder takes the drop before anything around it can.
  const [dropInto, setDropInto] = useState<null | {
    folder: string;
    isOnItsRow: boolean;
  }>(null);
  const dropIntoOf = (target: EventTarget | null) => {
    if (!(target instanceof Element)) {
      return current;
    }
    const row = target
      .closest("[data-file-system-item]")
      ?.getAttribute("data-file-system-item");
    if (row !== undefined && row !== null) {
      return itemsByPath.get(row)?.kind === "folder"
        ? row
        : row.slice(0, row.lastIndexOf("/", row.length - 2) + 1);
    }
    return (
      target
        .closest("[data-file-system-folder]")
        ?.getAttribute("data-file-system-folder") || current
    );
  };
  // The folder whose own row or tile a drag is over, if it opens under a
  // drag that rests there (`maySpring`). macOS asks about a guarded folder
  // once, at its top, so one listed inside another it guards, or one read
  // before, opens without a question.
  const springFolderOf = (target: EventTarget | null) => {
    const row =
      target instanceof Element
        ? target
            .closest("[data-file-system-item]")
            ?.getAttribute("data-file-system-item")
        : null;
    if (!row || itemsByPath.get(row)?.kind !== "folder") {
      return null;
    }
    const read = hostPathOf(row);
    const asksFirst =
      macosAsksFirst(read) &&
      !macosAsksFirst(folderOf(read)) &&
      queryClient.getQueryData(
        rpcClient.workspace.computer.list.queryKey({
          input: { id: WINDOW_ID, path: read },
        }),
      ) === undefined;
    return maySpring({
      asksFirst,
      carried: ownFileDragInAir(),
      folder: row,
      hostPath: hostPathOf(row, rootHostPath ?? root),
      onScreen: path,
      refused: refusalOf(row) !== undefined,
    })
      ? row
      : null;
  };
  const dropHandlers = useSteadyCallbacks({
    copyInto,
    dropHostPathOf,
    dropIntoOf,
    go,
    moveInto,
    readAhead,
    springFolderOf,
  });
  useEffect(() => {
    const browser = browserRef.current;
    if (!browser || !isDropOpen) {
      return;
    }
    const clear = () => {
      unheard.stop();
      setDropInto(null);
    };
    // `dragover` repeats while the drag is over the folder, so its silence
    // means the drag went somewhere this did not hear about.
    const unheard = whenUnheard(clear);
    // A drag resting on a folder opens it, so the drag can go on into a
    // folder inside it, and so on down. The folders it opened stand in place
    // of the step on screen until the drag ends: dropped here, the tab stays
    // where it dropped, and otherwise it goes back to where the drag began.
    let hasSprung = false;
    // The ring goes out for a moment just before the folder opens.
    let flashUntil = 0;
    const spring = springTimer(
      (folder) => {
        hasSprung = true;
        dropHandlers.go({ path: folder, type: "spring" });
      },
      {
        flash: () => {
          flashUntil = performance.now() + SPRING_FLASH_MS;
          setDropInto(null);
        },
      },
    );
    const endSpring = (dropped: boolean) => {
      spring.stop();
      if (hasSprung) {
        hasSprung = false;
        dropHandlers.go({ dropped, type: "endSpring" });
      }
    };
    // The system owns a drag, from here or from another app, and the page
    // hears no pointer events until it is over. So the first one heard with
    // folders still sprung open is a drag that ended somewhere else.
    const pointerBack = () => {
      endSpring(false);
    };
    const over = (event: DragEvent) => {
      if (!event.dataTransfer || !carriesFiles(event)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const prefix = dropHandlers.dropIntoOf(event.target);
      const into = dropHandlers.dropHostPathOf(prefix);
      const carried = ownFileDragInAir();
      // Files this app is dragging, over the folder they are in already or
      // inside themselves, go nowhere there (the drop below keeps none of
      // them), so the folder offers nothing, unless Option asks for copies.
      const goesNowhere =
        !event.altKey &&
        carried.length > 0 &&
        movableInto(
          carried.map((hostPath) => ({ hostPath })),
          into,
        ).length === 0;
      event.dataTransfer.dropEffect = goesNowhere
        ? "none"
        : dropEffectOf({ altKey: event.altKey, carried, into });
      setDropInto(
        goesNowhere || performance.now() < flashUntil
          ? null
          : {
              folder: prefix,
              isOnItsRow:
                event.target instanceof Element &&
                event.target
                  .closest("[data-file-system-item]")
                  ?.getAttribute("data-file-system-item") === prefix,
            },
      );
      sawOwnFileDrag();
      const resting = dropHandlers.springFolderOf(event.target);
      if (resting !== null && event.type === "dragenter") {
        dropHandlers.readAhead(resting);
      }
      spring.rest(resting);
      unheard.heard();
    };
    const leave = (event: DragEvent) => {
      if (
        !(event.relatedTarget instanceof Node) ||
        !browser.contains(event.relatedTarget)
      ) {
        clear();
      }
      // A folder opening takes the row under the drag away, which is a leave
      // to nowhere with the drag still over the listing.
      const box = browser.getBoundingClientRect();
      const isOver =
        event.clientX > box.left &&
        event.clientX < box.right &&
        event.clientY > box.top &&
        event.clientY < box.bottom;
      if (
        event.relatedTarget instanceof Node
          ? !browser.contains(event.relatedTarget)
          : !isOver
      ) {
        endSpring(false);
      }
    };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer || !carriesFiles(event)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      clear();
      spring.stop();
      hasSprung = false;
      // Dropped in a folder a rest opened, here or on a place of the
      // sidebar, the tab stays there.
      dropHandlers.go({ dropped: true, type: "endSpring" });
      const wasSelfDrag = isSelfFileDrag();
      releaseSelfFileDrag();
      const prefix = dropHandlers.dropIntoOf(event.target);
      const dropped = { hostPath: dropHandlers.dropHostPathOf(prefix), prefix };
      // Read while the drop is being dispatched: the items empty after.
      const sources = filesOfDrop(event.dataTransfer);
      const isRowDrag = isOwnFileDragOf(
        sources.map((source) => source.hostPath),
      );
      endOwnFileDrag();
      const copies = isRowDrag && event.altKey;
      // A folder Option-dragged onto itself is copied beside itself.
      const into =
        copies && sources.some((each) => each.hostPath === dropped.hostPath)
          ? {
              hostPath: folderOf(dropped.hostPath),
              prefix: parentPrefixOf(prefix),
            }
          : dropped;
      // A row of this Finder let go of where it already is, or inside
      // itself, is a drag that went nowhere, as in the Finder, unless Option
      // asks for a copy of it there.
      const kept =
        !copies && (isRowDrag || wasSelfDrag)
          ? movableInto(sources, into.hostPath)
          : sources;
      // The Finder's own rows move, as its own drag does, unless Option is
      // held; everything from outside the app is copied in.
      void (isRowDrag && !event.altKey
        ? dropHandlers.moveInto(kept, into)
        : dropHandlers.copyInto(kept, into, {
            numbersInPlace: copies && isMacOS(),
          }));
    };
    // Where the window takes the drag itself (a page's edge), it never
    // reaches the listing, which would otherwise keep its ring and its rest.
    const drags = getDefaultStore();
    const stopWatching = drags.sub(dragAtom, () => {
      if (drags.get(dragAtom)?.landing) {
        clear();
        spring.rest(null);
      }
    });
    browser.addEventListener("dragenter", over);
    browser.addEventListener("dragover", over);
    browser.addEventListener("dragleave", leave);
    browser.addEventListener("drop", drop);
    window.addEventListener("pointermove", pointerBack, { capture: true });
    window.addEventListener("pointerdown", pointerBack, { capture: true });
    return () => {
      clear();
      spring.stop();
      stopWatching();
      window.removeEventListener("pointermove", pointerBack, {
        capture: true,
      });
      window.removeEventListener("pointerdown", pointerBack, {
        capture: true,
      });
      browser.removeEventListener("dragenter", over);
      browser.removeEventListener("dragover", over);
      browser.removeEventListener("dragleave", leave);
      browser.removeEventListener("drop", drop);
    };
  }, [browserRef, dropHandlers, isDropOpen]);
  return { dropHandlers, dropInto };
}
