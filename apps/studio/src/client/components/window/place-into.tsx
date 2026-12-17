import { displayLocale } from "@/client/lib/display-locale";
import { toast } from "@/client/lib/toast";
import { isMacOS } from "@/client/lib/utils";
import { type RPCOutput, rpcClient } from "@/client/rpc/client";
import { useQueryClient } from "@tanstack/react-query";

import { useClashQuestions } from "./clash-dialog";
import {
  fileActionFailed,
  keptInPlaceToast,
  placedMessage,
  protectionBlocked,
  undoInTurn,
  useKeptInPlace,
} from "./finder-actions";
import { nameOf } from "@/shared/window/host-path";
import { toastWithUndo, withdrawUndoOffer } from "./undo-offers";

/** A file or folder to put somewhere, by where it is on the computer. */
interface Source {
  hostPath: string;
  isFolder: boolean;
}

/** The folder things go into, and its prefix under the root of the Files view asking, where it is under it. */
interface Into {
  hostPath: string;
  prefix?: string;
}

/**
 * Copies things into a folder of this computer, as a drop from outside or
 * a paste does, or moves them there, as a drop of Files' own rows does. Any
 * name already taken there is asked about first, every one before anything
 * is touched, so stopping leaves everything as it was; then it happens in
 * one go, with one Undo for all of it. `dialog` is where it asks, drawn by
 * whoever places.
 */
export function usePlaceInto({
  focus,
  onPlaced,
  undo,
}: {
  /** Puts the keyboard back once the asking and placing are over. */
  focus?: () => void;
  /** Told what was put in the folder, and which of the sources are folders. */
  onPlaced?: (done: {
    folders: ReadonlySet<string>;
    into: Into;
    placed: RPCOutput["files"]["moveInto"]["placed"];
  }) => void;
  /** The toast's Undo, for a caller that shows what came back; without one each is put back and the listings read again. */
  undo?: (journalIds: string[]) => void;
} = {}) {
  const queryClient = useQueryClient();
  const keptInPlace = useKeptInPlace();
  const clashQuestions = useClashQuestions();
  // The listings follow their folders, but a folder just changed should not
  // wait for its change to be heard.
  const reread = () => {
    void queryClient.invalidateQueries({
      queryKey: rpcClient.workspace.computer.list.key(),
    });
    void queryClient.invalidateQueries({
      queryKey: rpcClient.workspace.computer.describe.key(),
    });
  };
  const undoPlaced = async (journalIds: string[]) => {
    try {
      await undoInTurn(journalIds, (undone) => {
        withdrawUndoOffer(undone.journalId);
      });
    } catch (error) {
      fileActionFailed("Couldn’t put that back", error);
    }
    reread();
  };
  const placeInto = async (
    mode: "copy" | "move",
    sources: Source[],
    into: Into,
    how: { numbersInPlace?: boolean } = {},
  ) => {
    if (sources.length === 0) {
      return;
    }
    const kept =
      mode === "move"
        ? sources.map((source) => keptInPlace(source.hostPath)).find(Boolean)
        : undefined;
    if (kept) {
      keptInPlaceToast("Couldn’t move that", kept);
      return;
    }
    const paths = sources.map((source) => source.hostPath);
    const folderName = nameOf(into.hostPath);
    // What was there already is asked about before anything is put there.
    const askAndPlace = async () => {
      const { clashes } = await rpcClient.files.clashes.call({
        folder: into.hostPath,
        op: mode,
        paths,
      });
      const resolutions =
        clashes.length === 0
          ? {}
          : await clashQuestions.ask(clashes, {
              folder: folderName,
              verb: mode === "move" ? "moving" : "copying",
            });
      if (resolutions === null) {
        return null;
      }
      const route = mode === "move" ? "moveInto" : "copyInto";
      return rpcClient.files[route].call({
        ...how,
        folder: into.hostPath,
        paths,
        // What each Replace was shown in its way, so it replaces only that.
        replacing: Object.fromEntries(
          clashes.flatMap((clash) =>
            resolutions[clash.path] === "replace"
              ? [[clash.path, clash.with.identity]]
              : [],
          ),
        ),
        resolutions,
      });
    };
    let outcome: Awaited<ReturnType<typeof askAndPlace>>;
    try {
      outcome = await askAndPlace();
    } catch (error) {
      fileActionFailed(
        mode === "move" ? "Couldn’t move that" : "Couldn’t copy that",
        error,
      );
      reread();
      return;
    }
    if (outcome === null) {
      focus?.();
      reread();
      return;
    }
    const { failure, journalId, placed, protection, skipped, trashed } =
      outcome;
    if (placed.length > 0) {
      onPlaced?.({
        folders: new Set(
          sources.flatMap((source) =>
            source.isFolder ? [source.hostPath] : [],
          ),
        ),
        into,
        placed,
      });
    }
    focus?.();
    const message = placedMessage({
      folderName,
      placed,
      skipped: skipped.filter((each) => each.why === "answered").length,
    });
    // What a Replace put in the Trash cannot be put back from here, so
    // that toast shows where it went instead of offering Undo. Showing it
    // is the Mac's: the Finder reveals it, or opens the Trash.
    const [firstTrashed] = trashed;
    if (message && firstTrashed) {
      toast(message, {
        action: isMacOS()
          ? {
              label: "Show in Trash",
              onClick: () => {
                void rpcClient.files.showInTrash
                  .call({
                    inTrash: firstTrashed.inTrash,
                  })
                  .catch((error: unknown) => {
                    toast.error("Couldn’t show the Trash", { cause: error });
                  });
              },
            }
          : undefined,
      });
    } else if (message) {
      toastWithUndo(
        message,
        journalId === null
          ? null
          : {
              journalIds: [journalId],
              undo: () => {
                if (undo) {
                  undo([journalId]);
                } else {
                  void undoPlaced([journalId]);
                }
              },
            },
      );
    }
    // Said apart from what was done, so nothing that stopped short or was
    // passed over goes unmentioned.
    const changed = skipped.filter((each) => each.why === "changed");
    const [first] = changed;
    if (first) {
      toast(
        changed.length === 1
          ? `“${nameOf(first.source)}” changed before it could be put there, so it was left where it was.`
          : `${changed.length.toLocaleString(displayLocale)} items changed before they could be put there, so they were left where they were.`,
      );
    }
    const there = skipped.filter((each) => each.why === "already-there");
    const [firstThere] = there;
    if (firstThere) {
      toast(
        there.length === 1
          ? `“${nameOf(firstThere.source)}” is already in “${folderName}”.`
          : `${there.length.toString()} of these are already in “${folderName}”.`,
      );
    }
    if (protection) {
      protectionBlocked(protection);
    } else if (failure) {
      toast.error(
        mode === "move" ? "Couldn’t finish moving" : "Couldn’t finish copying",
        { description: failure },
      );
    }
    reread();
  };
  return { dialog: clashQuestions.dialog, placeInto };
}
