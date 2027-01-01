import { shownName } from "@instrument-org/shared";
import { aboutFiles, troubledFiles } from "@/client/components/toast-leads";
import { toast } from "@/client/lib/toast";
import { isMacOS } from "@/client/lib/utils";
import { type RPCOutput, rpcClient } from "@/client/rpc/client";
import { useQueryClient } from "@tanstack/react-query";

import { useClashQuestions } from "./clash-dialog";
import {
  fileActionFailed,
  keptInPlaceToast,
  placedWords,
  protectionBlocked,
  undoInTurn,
  useKeptInPlace,
} from "./finder-actions";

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
  tab,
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
  /** The Files tab that asks, which a move made in it leaves where it is. */
  tab?: string | undefined;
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
      fileActionFailed("Couldn’t restore that", error);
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
        ? sources
            .map((source) => ({
              reason: keptInPlace(source.hostPath),
              source: { isFolder: source.isFolder, path: source.hostPath },
            }))
            .find(isKept)
        : undefined;
    if (kept) {
      const { line, what } = troubledFiles([kept.source]);
      keptInPlaceToast(`Couldn’t move ${what}`, kept.reason, line);
      return;
    }
    const paths = sources.map((source) => source.hostPath);
    const folderName = shownName(into.hostPath);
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
        ...(tab === undefined ? {} : { tab }),
      });
    };
    let outcome: Awaited<ReturnType<typeof askAndPlace>>;
    try {
      outcome = await askAndPlace();
    } catch (error) {
      const { line, what } = troubledFiles(
        sources.map((source) => ({
          isFolder: source.isFolder,
          path: source.hostPath,
        })),
      );
      fileActionFailed(
        mode === "move" ? `Couldn’t move ${what}` : `Couldn’t copy ${what}`,
        error,
        line,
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
    const folders = new Set(
      sources.flatMap((source) => (source.isFolder ? [source.hostPath] : [])),
    );
    if (placed.length > 0) {
      onPlaced?.({
        folders,
        into,
        placed,
      });
    }
    focus?.();
    const skippedFor = (why: (typeof skipped)[number]["why"]) =>
      skipped.flatMap((each) => (each.why === why ? [each.source] : []));
    const there = skippedFor("already-there");
    const words = placedWords({
      changed: skippedFor("changed"),
      folderName,
      mode,
      placed,
      skipped: skippedFor("answered").length,
      there,
    });
    if (words) {
      const { description, named, title } = words;
      const { lead, line } = aboutFiles(
        named === "placed"
          ? placed.map((each) => ({
              isFolder: folders.has(each.from),
              isThere: true,
              path: each.path,
            }))
          : there.map((path) => ({ isFolder: folders.has(path), path })),
      );
      // The sentence says the rest where there is one, and a lone file's
      // name stays unless the title has it.
      const isNamed =
        description === undefined ||
        (placed.length === 1 && placed[0]?.replaced === false);
      const about = {
        description,
        lead,
        ...(isNamed && { line }),
      };
      // What a Replace put in the Trash cannot be put back from here, so
      // that toast shows where it went instead of offering Undo. Showing it
      // is the Mac's: the Finder reveals it, or opens the Trash.
      const [firstTrashed] = trashed;
      if (named === "nothing") {
        toast.info(title, { description });
      } else if (firstTrashed) {
        toast(title, {
          ...about,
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
      } else {
        toastWithUndo(
          title,
          journalId === null || named === "there"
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
          about,
        );
      }
    }
    // Said apart from what was done: it is a trouble, and may need a fix.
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

function isKept<T extends { reason: string | undefined }>(
  each: T,
): each is T & { reason: string } {
  return each.reason !== undefined;
}
