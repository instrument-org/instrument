import { filesCutAtom } from "@/client/atoms/window";
import { isTypingTarget } from "@/client/lib/is-typing-target";
import { rpcClient } from "@/client/rpc/client";
import { useAtomValue, useStore } from "jotai";
import { type RefObject, useEffect, useEffectEvent, useState } from "react";

import { isSamePathSet, movableInto } from "./computer-folder-paths";
import { filesToPaste } from "./finder-actions";
import { createPasteTarget } from "./paste-target";
import { type useFolderDrop } from "./use-folder-drop";

/** Pasting into the Computer page's folder, and what is cut. */
export function useFolderPaste({
  browserRef,
  current,
  dropHandlers,
  isDropOpen,
}: {
  browserRef: RefObject<HTMLDivElement | null>;
  current: string;
  dropHandlers: ReturnType<typeof useFolderDrop>["dropHandlers"];
  isDropOpen: boolean;
}) {
  const store = useStore();
  // A paste lands in the folder the keyboard is in: the column it is in, in
  // the columns, and the folder on screen otherwise, or the folder a menu's
  // Paste named. It is heard only while the keyboard is in this Finder and
  // out of any field, since that is the only place the window sends it.
  const [pasteTarget] = useState(() => createPasteTarget());
  const pasteDestination = (
    target: EventTarget | null,
    named?: null | string,
  ) => {
    const prefix =
      named ??
      (target instanceof Element
        ? target
            .closest("[data-file-system-folder]")
            ?.getAttribute("data-file-system-folder")
        : undefined) ??
      current;
    return {
      hostPath: dropHandlers.dropHostPathOf(prefix || current),
      prefix: prefix || current,
    };
  };
  // What the clipboard has, moved rather than copied: ⌥⌘V, or the menu's row.
  const moveClipboardInto = (into: { hostPath: string; prefix: string }) => {
    void rpcClient.files.clipboardFiles
      .call()
      .catch(() => ({ files: [] }))
      .then(({ files }) => {
        store.set(filesCutAtom, []);
        return dropHandlers.moveInto(
          movableInto(filesToPaste(files, []), into.hostPath),
          into,
        );
      });
  };
  // Esc puts a cut down, and the rows go back to how they were.
  const cutPaths = useAtomValue(filesCutAtom);
  const isAnythingCut = cutPaths.length > 0;
  useEffect(() => {
    if (!isAnythingCut) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) {
        store.set(filesCutAtom, []);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isAnythingCut, store]);
  const paste = useEffectEvent((event: ClipboardEvent) => {
    const named = pasteTarget.take();
    if (!event.clipboardData || isTypingTarget(event.target)) {
      return;
    }
    // Read while the paste is being dispatched: the items empty after.
    const pasted = [...event.clipboardData.items].flatMap((item) => {
      const file = item.kind === "file" ? item.getAsFile() : null;
      const hostPath = file ? window.api.getFilePath(file) : "";
      return hostPath
        ? [
            {
              hostPath,
              isFolder: item.webkitGetAsEntry()?.isDirectory ?? false,
            },
          ]
        : [];
    });
    event.preventDefault();
    const into = pasteDestination(event.target, named);
    // The page sees only the first of several files the Finder copied, so
    // the computer's own list comes first where there is one.
    void rpcClient.files.clipboardFiles
      .call()
      .catch(() => ({ files: [], isCut: false }))
      .then(({ files, isCut }) => {
        const sources = filesToPaste(files, pasted);
        const cut = store.get(filesCutAtom);
        store.set(filesCutAtom, []);
        // The clipboard is asked too: the same files copied since, here or in
        // another app, are copied.
        return isCut &&
          isSamePathSet(
            cut,
            sources.map((source) => source.hostPath),
          )
          ? dropHandlers.moveInto(movableInto(sources, into.hostPath), into)
          : dropHandlers.copyInto(sources, into);
      });
  });
  useEffect(() => {
    const browser = browserRef.current;
    if (!browser || !isDropOpen) {
      return;
    }
    const onPaste = (event: ClipboardEvent) => {
      paste(event);
    };
    browser.addEventListener("paste", onPaste);
    return () => {
      browser.removeEventListener("paste", onPaste);
    };
  }, [browserRef, isDropOpen]);
  return {
    cutPaths,
    isAnythingCut,
    moveClipboardInto,
    pasteDestination,
    pasteTarget,
  };
}
