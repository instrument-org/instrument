import { nameOnDisk } from "@instrument-org/shared";
import { displayLocale } from "@/client/lib/display-locale";
import { undoOnShow } from "@/client/lib/undo-toast";
import { useLatest } from "@/client/hooks/use-latest";
import { renameListed, unlist } from "@/client/lib/live-computer-folder";
import { filesCutAtom } from "@/client/atoms/window";
import {
  type FileSystemHandle,
  type FileSystemItem,
  type FileSystemView,
} from "@/client/components/extend/file-system-types";
import { outermostOf } from "@/client/components/extend/file-system-selection";
import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { isTypingTarget } from "@/client/lib/is-typing-target";
import { commandKeyHeld, osConventions } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { useQueryClient } from "@tanstack/react-query";
import { useStore } from "jotai";
import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useEffect,
  useEffectEvent,
  useRef,
} from "react";

import { siblingPath } from "./computer-folder-paths";
import {
  fileActionFailed,
  hostPathOfItem,
  keptInPlaceToast,
  undoFailed,
  undoInTurn,
  type useKeptInPlace,
} from "./finder-actions";
import { relativeHostPath } from "@/shared/window/host-path";
import { aboutFiles, troubledFiles } from "@/client/components/toast-leads";
import { useGroupTab } from "./group-tab";
import { usePlaceInto } from "./place-into";
import { toastWithUndo, withdrawUndoOffer } from "./undo-offers";
import { type GoFiles } from "./use-files-step";

/**
 * The Finder's own actions on the user's own files, as the Computer page
 * does them: new folder, rename, duplicate, copy, cut, the Trash, placing
 * things in a folder, and taking them back.
 */
export function useFinderFileActions({
  current,
  fileSystemRef,
  focusBrowser,
  frameRef,
  go,
  isRecents,
  isSearching,
  items,
  keptInPlace,
  onScreen,
  reread,
  rootHostPath,
  selectedPath,
  setLeaving,
  setSelectedPath,
  view,
}: {
  current: string;
  fileSystemRef: RefObject<FileSystemHandle | null>;
  focusBrowser: () => void;
  frameRef: RefObject<HTMLDivElement | null>;
  go: GoFiles;
  isRecents: boolean;
  isSearching: boolean;
  items: readonly FileSystemItem[];
  keptInPlace: ReturnType<typeof useKeptInPlace>;
  onScreen: string;
  reread: () => void;
  rootHostPath: string | undefined;
  selectedPath: null | string;
  /** Says which host paths are on their way to the Trash and so are not listed. */
  setLeaving: Dispatch<SetStateAction<ReadonlySet<string>>>;
  setSelectedPath: (next: null | string) => void;
  view: FileSystemView;
}) {
  const isActiveTab = useIsActiveTab();
  const tab = useGroupTab()?.id;
  const queryClient = useQueryClient();
  // The Finder's own actions on the user's own files. Nothing here is the
  // agent's: these run because the person browsing asked for them, from the
  // folder they are looking at.
  const newFolderIn = async (parent: { hostPath: string; prefix: string }) => {
    let made: { path: string };
    try {
      made = await rpcClient.files.newFolder.call({
        parent: parent.hostPath,
      });
    } catch (error) {
      fileActionFailed("Couldn’t make a new folder", error);
      return;
    }
    reread();
    // Made and named in one move, the way the Finder does it: the field
    // opens on the row as soon as the re-read puts the folder there.
    fileSystemRef.current?.startRename(
      `${parent.prefix}${nameOnDisk(made.path)}/`,
    );
  };
  /** Says why the first of the picked items that has to stay does; whether one did. */
  const saysKept = (
    picked: readonly FileSystemItem[],
    couldNot: (what: string) => string,
  ) => {
    for (const item of picked) {
      const reason = keptInPlace(item);
      if (reason !== undefined) {
        const { line, what } = troubledFiles([subjectOf(item)]);
        keptInPlaceToast(couldNot(what), reason, line);
        return true;
      }
    }
    return false;
  };
  // A failure is said and thrown on, so the browser opens the name field
  // again with what was typed.
  const rename = async (item: FileSystemItem, name: string) => {
    const hostPath = hostPathOfItem(item);
    if (!hostPath) {
      throw new Error("Nothing on this computer to rename");
    }
    let renamed: string;
    try {
      ({ path: renamed } = await rpcClient.files.rename.call({
        name,
        path: hostPath,
        tab,
      }));
    } catch (error) {
      const { line, what } = troubledFiles([subjectOf(item)]);
      fileActionFailed(`Couldn’t rename ${what}`, error, line);
      throw error;
    }
    renameListed(queryClient, { from: hostPath, to: renamed });
    // The thing renamed stays selected under its new name, so the column it
    // sits in stays open rather than closing under a selection that has gone;
    // a press elsewhere that put the name field away chose something else,
    // which the step has by the time the rename is written.
    go({
      from: item.path,
      host: { from: hostPath, to: renamed },
      to: siblingPath(item.path, name),
      type: "rename",
    });
    reread();
  };
  const duplicate = async (selected: FileSystemItem[]) => {
    const picked = outermostOf(selected);
    if (saysKept(picked, (what) => `Couldn’t copy ${what}`)) {
      return;
    }
    const copyEach = async () => {
      for (const item of picked) {
        const hostPath = hostPathOfItem(item);
        if (!hostPath) {
          continue;
        }
        const copy = await rpcClient.files.duplicate.call({ path: hostPath });
        // The copy is what the Finder leaves selected, and where the keyboard
        // carries on from. Several copied leave the several selected.
        if (picked.length === 1) {
          setSelectedPath(siblingPath(item.path, nameOnDisk(copy.path)));
        }
      }
    };
    try {
      await copyEach();
      focusBrowser();
    } catch (error) {
      const { line, what } = troubledFiles(picked.map(subjectOf));
      fileActionFailed(`Couldn’t copy ${what}`, error, line);
    }
    reread();
  };
  // Where each thing sits on the Mac, as a terminal, a Finder window or
  // another app takes it, one to a line. The browser's own path names a place
  // inside the browser and is no use anywhere else.
  // The things themselves, as the file manager's Copy puts them on the
  // clipboard, so a paste here or in any other app copies them. What is
  // inside a selected folder goes with the folder (`outermostOf`).
  const store = useStore();
  const copyFiles = async (selected: FileSystemItem[]) => {
    const picked = outermostOf(selected);
    const hostPaths = picked.map(hostPathOfItem).filter(Boolean);
    if (hostPaths.length === 0) {
      return;
    }
    try {
      await rpcClient.files.copyToClipboard.call({ paths: hostPaths });
      store.set(filesCutAtom, []);
      focusBrowser();
    } catch (error) {
      const { line, what } = troubledFiles(picked.map(subjectOf));
      fileActionFailed(`Couldn’t copy ${what}`, error, line);
    }
  };
  const cutFiles = async (selected: FileSystemItem[]) => {
    const picked = outermostOf(selected);
    const hostPaths = picked.map(hostPathOfItem).filter(Boolean);
    if (hostPaths.length === 0) {
      return;
    }
    if (saysKept(picked, (what) => `Couldn’t move ${what}`)) {
      return;
    }
    try {
      await rpcClient.files.copyToClipboard.call({
        isCut: true,
        paths: hostPaths,
      });
      store.set(filesCutAtom, hostPaths);
      focusBrowser();
    } catch (error) {
      const { line, what } = troubledFiles(picked.map(subjectOf));
      fileActionFailed(`Couldn’t cut ${what}`, error, line);
    }
  };
  const copyPaths = async (picked: FileSystemItem[]) => {
    const hostPaths = picked.map(hostPathOfItem).filter(Boolean);
    if (hostPaths.length === 0) {
      return;
    }
    try {
      await navigator.clipboard.writeText(hostPaths.join("\n"));
      focusBrowser();
    } catch (error) {
      fileActionFailed("Couldn’t copy the path", error);
    }
  };
  const standing = useLatest({ current, rootHostPath, selectedPath });
  const trash = async (selected: FileSystemItem[]) => {
    const picked = outermostOf(selected).filter(
      (item) => hostPathOfItem(item) !== "",
    );
    const hostPaths = picked.map(hostPathOfItem);
    if (hostPaths.length === 0) {
      return;
    }
    const couldNot = (what: string) =>
      `Couldn’t move ${what} to the ${osConventions().trash}`;
    if (saysKept(picked, couldNot)) {
      return;
    }
    // Read before they go, while their rows still say what follows them.
    const next =
      fileSystemRef.current?.rowAfter(picked.map((item) => item.path)) ?? null;
    // The row after what goes is selected, the way the Finder leaves it,
    // so another press of the key trashes that one too. With nothing
    // after it, the columns open as far as the selection reaches, so they
    // stay in the folder that held what went, with that folder selected.
    const first = picked[0]?.path;
    const holder =
      first === undefined
        ? current
        : first.slice(0, first.lastIndexOf("/", first.length - 2) + 1);
    const holderSelected =
      view === "columns" && holder !== current ? holder : null;
    const selectNext = () => {
      if (next !== null) {
        fileSystemRef.current?.select([next]);
      } else {
        setSelectedPath(holderSelected);
      }
      focusBrowser();
    };
    // They leave the list at the press and come back in their places if the
    // move fails. A search's matches are the ones it found as it started, so
    // they stay listed whatever happens to them.
    if (!isSearching) {
      setLeaving((previous) => new Set([...previous, ...hostPaths]));
      selectNext();
    }
    const toTrash = picked.map(subjectOf);
    // What went, by the journal entries that bring each back: the toast's
    // Undo is about these whatever is done after them.
    const undoable: string[] = [];
    let moved = 0;
    try {
      await trashInTurn(hostPaths, (journalId) => {
        moved += 1;
        if (journalId !== null) {
          undoable.push(journalId);
        }
      });
      if (isSearching) {
        selectNext();
      }
    } catch (error) {
      // The one it stopped at.
      const { line, what } = troubledFiles(toTrash.slice(moved, moved + 1));
      fileActionFailed(couldNot(what), error, line);
      // What stayed is selected again, unless the person has gone on to
      // something else.
      const now = standing.current;
      if (
        !isSearching &&
        now.current === current &&
        now.rootHostPath === rootHostPath &&
        now.selectedPath === (next ?? holderSelected)
      ) {
        selectWhenListed(picked.slice(moved).map((item) => item.path));
      }
    }
    for (const gone of hostPaths.slice(0, moved)) {
      unlist(queryClient, gone);
    }
    setLeaving(
      (previous) =>
        new Set([...previous].filter((each) => !hostPaths.includes(each))),
    );
    reread();
    if (moved > 0) {
      // Offered only when the app found every one of them in the Trash
      // and so can put them all back.
      toastWithUndo(
        moved === 1
          ? `Moved to ${osConventions().trash}`
          : `Moved ${moved.toLocaleString(displayLocale)} items to ${osConventions().trash}`,
        undoable.length === moved
          ? {
              journalIds: undoable,
              undo: () => {
                void undoJournaled(undoable);
              },
            }
          : null,
        aboutFiles(toTrash.slice(0, moved)),
      );
    }
  };
  // Copies things into a folder of this computer, as a drop from outside or
  // a paste does, or moves the Finder's own rows there, as a drop of them
  // does (`usePlaceInto`). What lands in the folder on screen, or in the
  // columns in any column on screen, is selected once the re-read lists it,
  // as the Finder selects it.
  const placing = usePlaceInto({
    focus: focusBrowser,
    onPlaced: ({ folders, into: { prefix }, placed }) => {
      if (
        prefix !== undefined &&
        (view === "columns"
          ? prefix.startsWith(current) && onScreen.startsWith(prefix)
          : prefix === onScreen)
      ) {
        selectWhenListed(
          placed.map(
            (each) =>
              `${prefix}${nameOnDisk(each.path)}${folders.has(each.from) ? "/" : ""}`,
          ),
        );
      }
    },
    tab,
    undo: (journalIds) => {
      void undoJournaled(journalIds);
    },
  });
  const { placeInto } = placing;
  const copyInto = (
    sources: { hostPath: string; isFolder: boolean }[],
    into: { hostPath: string; prefix?: string },
    how?: { numbersInPlace?: boolean },
  ) => placeInto("copy", sources, into, how);
  const moveInto = (
    sources: { hostPath: string; isFolder: boolean }[],
    into: { hostPath: string; prefix?: string },
  ) => placeInto("move", sources, into);
  // What a drop just put in the folder on screen, selected once the re-read
  // lists it: until then there is no row to select.
  const selectingWhenListed = useRef<null | readonly string[]>(null);
  const selectWhenListed = (paths: readonly string[]) => {
    selectingWhenListed.current = paths;
  };
  useEffect(() => {
    const paths = selectingWhenListed.current;
    const listed = new Set(items.map((item) => item.path));
    if (paths === null || !paths.every((each) => listed.has(each))) {
      return;
    }
    selectingWhenListed.current = null;
    fileSystemRef.current?.select(paths);
  }, [fileSystemRef, items]);
  // The toast's Undo: each of them back, the last first, stopping at the
  // first that cannot come back and saying why. One already put back another
  // way, by ⌘Z say, is passed over quietly.
  const undoJournaled = async (journalIds: string[]) => {
    let first: null | RPCOutput["files"]["undo"] = null;
    try {
      await undoInTurn(journalIds, (undone) => {
        withdrawUndoOffer(undone.journalId);
        first = undone;
      });
    } catch (error) {
      fileActionFailed("Couldn’t restore that", error);
    }
    reread();
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- set inside the callback above
    if (first) {
      selectUndone(first);
    }
  };

  // What was put back is selected, when it is under the root on screen now:
  // a toast's Undo can come after a move to another root.
  const rootHostPathRef = useLatest(rootHostPath);
  const selectUndone = (undone: { isFolder: boolean; path: null | string }) => {
    const onScreenRoot = rootHostPathRef.current;
    if (undone.path === null || !onScreenRoot) {
      return;
    }
    const relative = relativeHostPath(onScreenRoot, undone.path);
    if (relative !== null) {
      setSelectedPath(`${relative}${undone.isFolder ? "/" : ""}`);
    }
  };
  // ⌘Z takes back the newest thing the Finder did to the computer's files (a
  // rename, a duplicate, a new folder, a move to the Trash), the way the
  // Finder's own Edit > Undo does. What was put back is selected; what cannot
  // be taken back safely says why. Only while the keyboard is in the folder,
  // or nowhere.
  const undoPress = useEffectEvent((event: KeyboardEvent) => {
    const inFolder =
      event.target instanceof Node &&
      frameRef.current?.contains(event.target) === true;
    const nowhere = event.target === document.body;
    if (
      event.key.toLowerCase() !== "z" ||
      event.shiftKey ||
      event.altKey ||
      !commandKeyHeld(event) ||
      event.defaultPrevented ||
      isTypingTarget(event.target) ||
      !(inFolder || nowhere) ||
      // A toast showing the key is what the key undoes.
      undoOnShow() !== null
    ) {
      return;
    }
    event.preventDefault();
    void rpcClient.files.undo
      .call()
      .then((undone) => {
        withdrawUndoOffer(undone.journalId);
        reread();
        selectUndone(undone);
      })
      .catch(undoFailed);
  });
  useEffect(() => {
    if (!isActiveTab || isRecents) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      undoPress(event);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isActiveTab, isRecents]);
  return {
    copyFiles,
    copyInto,
    copyPaths,
    cutFiles,
    duplicate,
    moveInto,
    newFolderIn,
    placing,
    rename,
    trash,
  };
}

/**
 * Moves each path to the Trash in turn, so a failure stops short of the rest
 * rather than leaving which of them went to chance. Told of each as it goes,
 * with the journal entry that can put it back.
 */
async function trashInTurn(
  paths: readonly string[],
  onTrashed: (journalId: null | string) => void,
) {
  for (const path of paths) {
    const { journalId } = await rpcClient.files.trash.call({ path });
    onTrashed(journalId);
  }
}

/** An item as a toast names one. */
function subjectOf(item: FileSystemItem) {
  return {
    isFolder: item.kind === "folder",
    path: hostPathOfItem(item),
  };
}
