import { createScopedLogger } from "@/electron-main/lib/electron-logger";
import {
  fileJournal,
  findInTrash,
  identityOf,
  trashedNotBack,
  undoEntry,
  UndoRefusedError,
} from "@/electron-main/lib/file-journal";
import { trashWithFinder } from "@/electron-main/lib/finder-trash";
import { type InTrash } from "@/electron-main/lib/finder-placing/execute";
import {
  trashItem as nativeTrashItem,
  recycleItem,
  TrashNoPermissionError,
} from "@/electron-main/lib/mac-native";
import { shell } from "electron";

const log = createScopedLogger("trash");

/**
 * Moves a thing to the Trash, and where it landed when the system says: the
 * Mac's own call answers that, which reading the Trash could not without
 * Full Disk Access. Where that call refuses for want of permission, as it
 * does for a file iCloud Drive keeps, NSWorkspace's recycle moves it with no
 * prompt; where that refuses too, as reported for Dropbox's and Google
 * Drive's folders, Finder moves it, which macOS asks about once. Each says
 * where it landed. Should each one tried fail, the first refusal is what
 * throws, and the log has why each of the others failed.
 *
 * Without `mayPrompt`, for what no one pressed a button for, Finder is left
 * out, so macOS never asks about it.
 */
export async function trashAndLocate(
  at: string,
  { mayPrompt = true }: { mayPrompt?: boolean } = {},
): Promise<InTrash> {
  const landed = await nativeTrashItem(at).catch(async (error: unknown) => {
    if (!(error instanceof TrashNoPermissionError)) {
      throw error;
    }
    return recycleItem(at)
      .catch((recycleError: unknown) => {
        log.warn("NSWorkspace could not recycle it:", recycleError);
        if (!mayPrompt) {
          throw recycleError;
        }
        return trashWithFinder(at).catch((finderError: unknown) => {
          log.warn("Finder could not delete it:", finderError);
          throw finderError;
        });
      })
      .catch((fallbackError: unknown) => {
        throw new Error(error.message, { cause: fallbackError });
      });
  });
  if (landed !== undefined) {
    return { inTrash: landed };
  }
  // oxlint-disable-next-line no-restricted-properties -- where the Mac's own call is not there to refuse
  await shell.trashItem(at);
  return { inTrash: null };
}

/**
 * Moves a thing to the Trash as Files does, writing it to the journal so
 * Undo or ⌘Z can put it back. Answers the journal entry that does, or null
 * when there is none: nothing was at the path, or it was not found in the
 * Trash. One not found is still journaled, so undoing from the keyboard says
 * once where to look rather than quietly taking back something older. Throws
 * where the Trash refused it.
 *
 * With `onlyById`, for what the app or the agent trashes rather than the
 * person in Files, the entry stays off Files' ⌘Z stack and only the Undo
 * holding its id puts it back.
 */
export async function trashJournaled(
  at: string,
  { onlyById = false }: { onlyById?: boolean } = {},
): Promise<null | string> {
  const identity = await identityOf(at);
  const landed = await trashAndLocate(at);
  if (!identity) {
    return null;
  }
  // Where it landed, as the Mac answers it, or else found by its identity
  // now, while it is still the newest thing there.
  const trashed = landed.inTrash ?? (await findInTrash(identity, { from: at }));
  const entry = fileJournal.record(
    { from: at, identity, kind: "trash", trashed },
    { onlyById },
  );
  return trashed === null ? null : entry.id;
}

/**
 * Puts back what `trashJournaled` moved to the Trash, by the entry it
 * answered, or throws with why it can't: the entry is gone (undone already),
 * the thing has left the Trash, or something has taken its place.
 */
export async function putBackJournaled(journalId: string): Promise<void> {
  const entry = fileJournal.byId(journalId);
  if (entry?.kind !== "trash") {
    throw new Error("That was already restored.");
  }
  try {
    await undoEntry(entry, {
      // oxlint-disable-next-line no-restricted-properties -- never called: undoing a move to the Trash trashes nothing
      trash: (at) => shell.trashItem(at),
    });
    fileJournal.remove(entry.id);
  } catch (error) {
    if (error instanceof UndoRefusedError) {
      if (error.permanent) {
        fileJournal.remove(entry.id);
      }
      throw error;
    }
    throw new Error(trashedNotBack(entry), { cause: error });
  }
}
