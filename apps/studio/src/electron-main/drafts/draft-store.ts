import { ackBatch } from "@/shared/op-batch";
import {
  applyDraftOps,
  type Draft,
  type DraftCarried,
  type DraftOpBatch,
  type DraftsSnapshot,
  type DraftStageRequest,
  type DraftTrashRequest,
  type DraftUnstageRequest,
  claimTook,
  isOnItsWay,
  withoutCopies,
} from "@/shared/drafts";
import {
  DRAFT_FILE_NAME,
  type DraftFile,
  type DraftOnDisk,
  draftsFolderDir,
  draftFolderItemAt,
  isDraftFileName,
  isEmptyDraft,
  isSystemClutter,
  makeDraftFolder,
  namedByOtherDrafts,
  parseDraftFile,
  pastedFileOf,
  readDrafts,
  removeDraft,
  removeSentFromDraft,
  removeUnfinished,
  renameWhenAllowed,
  trashLeftInDraft,
  renderDraftFile,
  unfinishedPath,
  writeDraftFile,
} from "@instrument-org/workspace/drafts";
import { isStorageFullError } from "@instrument-org/workspace/disk-space";
import { watchFolder } from "@instrument-org/workspace/files";
import { isWorkspaceThereSync } from "@instrument-org/workspace/workspace-files";
import ms from "ms";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

import { logger } from "../lib/electron-logger";
import { draftFileOf, draftOf, withFolderOf } from "./draft-record";
import { freeNameIn } from "./free-name";
import { IdSchema, StagedFileSchema, writeStagedFile } from "./staged-file";

/**
 * How often a workspace a phone has used reads its drafts folder whatever
 * the watchers said, window in front or not: a phone's Send waits at most
 * this long on a sync event the system dropped, for four walks a minute of
 * the drafts folder alone.
 */
export const PHONE_DRAFTS_RECHECK_MS = ms("15 seconds");

/** How long after a draft could not be written it is written again. */
export const UNSAVED_RETRY_MS = ms("5 seconds");

/** Bytes pasted into a draft, or a file to copy into it. */
const StageRequestSchema = StagedFileSchema.extend({
  draftId: IdSchema,
}) satisfies z.ZodType<DraftStageRequest>;

/** A file the app wrote into one draft's folder, by its name there and the hash of its bytes as written. */
const UnstageRequestSchema = z.object({
  draftId: IdSchema,
  name: z
    .string()
    .min(1)
    .refine(
      (name) => name === path.basename(name) && name !== "." && name !== "..",
    ),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
}) satisfies z.ZodType<DraftUnstageRequest>;

/** A file or folder in one draft's folder, to move to the Trash. */
const TrashRequestSchema = z.object({
  draftId: IdSchema,
  path: z.string().min(1),
}) satisfies z.ZodType<DraftTrashRequest>;

/** Where a draft's file is, and what this store last wrote there or read from it. */
interface OnDisk {
  dir: string;
  file: string;
  /** What the draft's folder had beside the file when last read, as {@link folderKeyOf} writes it. */
  folder: string;
  /** The file as {@link textOf} renders it, which is how a change made elsewhere is told from this store's own. */
  text: string;
}

/**
 * The workspace's drafts, owned by the main process:
 * `.instrument/drafts/<date>/DRAFT.md` per draft (the format and folder are `@instrument-org/workspace/drafts`).
 *
 * The one writer of that folder while the app runs. A window changes a draft
 * by sending ops, which this applies, writes through at once, and answers by
 * telling every window what the drafts are now. A change made in the folder
 * by anything else (a file manager, a sync engine bringing another device's
 * edit) is read back in and told the same way, and so is a file put into a
 * draft's folder or taken out of it, since the folder is what goes with the
 * message.
 *
 * Each draft's file is written only when what it says changed, and a file is
 * made for a draft only once there is something in it, so a box opened and
 * left alone leaves nothing behind.
 *
 * What it remembers of each file is what tells a change made elsewhere from
 * its own: a file reading as it was last written is this store's, and
 * anything else came from outside. A draft it was told to finish stays gone
 * for as long as it runs, so a copy a sync engine brings back is taken away
 * rather than offered to be sent again.
 */
export function createDraftStore({
  deviceId,
  onChange,
  onDiskFull,
  rootDir,
  timeZone,
  moveToTrash,
}: {
  /** This computer's device id, written as the `sender` of each draft it sends. */
  deviceId: string;
  /** Called with the drafts each time they change, from a window or from disk, or one is saved late. */
  onChange: (snapshot: DraftsSnapshot) => void;
  /** Called when a draft or a paste finds no room on the disk. */
  onDiskFull: () => void;
  /** The workspace's own folder, whose `.instrument/drafts/` the drafts are in. */
  rootDir: string;
  /** The zone a new draft's folder is named in: this computer's own. */
  timeZone: string;
  /**
   * Moves a file or folder to the system's Trash: how something the person
   * may have only the one copy of leaves a draft's folder. `mayPrompt` says
   * the person asked for it, so macOS may ask them to allow it.
   */
  moveToTrash: (
    target: string,
    options: { mayPrompt: boolean },
  ) => Promise<void>;
}) {
  let drafts: Draft[] = [];
  const onDisk = new Map<string, OnDisk>();
  /** The drafts finished while the store runs, by id: each stays gone. */
  const finished = new Set<string>();
  /**
   * The drafts thrown away while the workspace was away, by id: their files
   * are taken away once it is back.
   */
  const thrownAway = new Set<string>();
  /** What each draft taken away said, by id, which tells a copy of it that says something else. */
  const lastWords = new Map<string, string>();
  /** The copies of drafts on their way to the Trash, by file, which a look passes over. */
  const leaving = new Set<string>();
  /**
   * The drafts this app has on its way, by id: a file read while one is in
   * flight does not take it off its way, since the file is only as far
   * along as the store's last write.
   */
  const sending = new Set<string>();
  /** What the message of each draft sent from here carried out of its folder, taken out as the draft finishes. */
  const carried = new Map<string, DraftCarried>();
  const acks: Record<string, number> = {};
  /** By draft and pasted item: where its bytes were written, so a second stage of one item writes over the first. */
  const staged = new Map<string, string>();
  /** The staged items being written, by draft and item. */
  const writing = new Map<string, Promise<{ path: string; size: number }>>();
  /** When the last copy into each draft's folder was whole, by the draft's id. */
  const copiedAt = new Map<string, number>();
  /** Files moved into drafts so far, which numbers each one's key in `staged`. */
  let movedCount = 0;
  /** Every file holding each draft, as the latest look at the folder found them. */
  let seen = new Map<string, DraftOnDisk[]>();
  /**
   * How many times this store has changed the folder: a look one landed
   * during may have read a file as it was before, so it looks again.
   */
  let changes = 0;
  /** The look at the folder under way, and whether another was asked for while it ran. */
  let looking: Promise<void> | undefined;
  let lookAgain = false;

  /**
   * The drafts another device asked this one to send that were let go of
   * unsent, and those claimed from such an ask while their send is under
   * way, so one that fails is let go of unsent too.
   */
  const unsentAsks = new Set<string>();
  const sendingAsked = new Set<string>();
  /** The drafts whose last write failed, by id: only this store has their latest words. */
  const unsaved = new Set<string>();
  let retry: NodeJS.Timeout | undefined;

  const snapshot = (): DraftsSnapshot => {
    const unsent = drafts.flatMap((draft) =>
      unsentAsks.has(draft.id) && draft.send === undefined ? [draft.id] : [],
    );
    return {
      acks: { ...acks },
      drafts,
      ...(unsent.length > 0 ? { unsentAsks: unsent } : {}),
    };
  };

  /**
   * Of the files holding one draft, the one that is the draft: the one this
   * store has been writing, else the one named as a draft is named, else the
   * oldest. The others are a sync engine's conflict copies, left for the
   * person to look at.
   */
  const pick = (id: string, entries: DraftOnDisk[]): DraftOnDisk => {
    const known = onDisk.get(id)?.file;
    return (
      entries.find((entry) => entry.file === known) ??
      entries.find((entry) => path.basename(entry.file) === DRAFT_FILE_NAME) ??
      entries[0] ??
      unreachable(id)
    );
  };

  /**
   * A draft taken in from its file and its folder, still on its way where a
   * window here has it on its way. Where only the folder changed, or this
   * store has words that are not saved yet, the draft is the one this store
   * has, with what the folder has now.
   */
  const takeIn = (entry: DraftOnDisk, read = draftOf(entry, rootDir)) => {
    const id = entry.draft.id;
    const text = textOf(entry.draft);
    const known = onDisk.get(id);
    const unsavedDraft = unsaved.has(id)
      ? drafts.find((draft) => draft.id === id)
      : undefined;
    if (
      unsavedDraft !== undefined &&
      (known?.file !== entry.file || known.text !== text)
    ) {
      writeOver(entry, withFolderOf(unsavedDraft, read, entry.dir), {
        keepFile: known?.text !== text,
      });
      return;
    }
    onDisk.set(id, {
      dir: entry.dir,
      file: entry.file,
      folder: folderKeyOf(read),
      text,
    });
    const current = drafts.find((draft) => draft.id === id);
    if (current === undefined) {
      drafts = [...drafts, read];
      return;
    }
    const taken =
      known?.file === entry.file && known.text === text
        ? withFolderOf(current, read, entry.dir)
        : {
            ...read,
            // Only this store knows of these, which no file says.
            ...(current.copying && { copying: current.copying }),
          };
    const next =
      sending.has(id) && current.send !== undefined && isOnItsWay(current)
        ? { ...taken, send: current.send }
        : taken;
    drafts = drafts.map((draft) => (draft.id === id ? next : draft));
  };

  /**
   * A draft with words only this store has, written where its file is. With
   * `keepFile`, for a file with words of its own, that one first gets a
   * conflict copy's name beside it, as a sync engine would leave it, and its
   * own name back where the draft could not be written.
   */
  const writeOver = (
    { dir, file }: DraftOnDisk,
    draft: Draft,
    { keepFile }: { keepFile: boolean },
  ) => {
    const { id } = draft;
    const known = onDisk.get(id);
    const copy = path.join(dir, freeNameIn(dir, path.basename(file)));
    try {
      if (keepFile) {
        fs.renameSync(file, copy);
        changes += 1;
      }
      // No text, so the write is made whatever the file said.
      onDisk.set(id, { dir, file, folder: folderKeyOf(draft), text: "" });
      drafts = drafts.map((entry) => (entry.id === id ? draft : entry));
      write(draft, { force: false });
      if (unsaved.has(id)) {
        if (known === undefined) {
          onDisk.delete(id);
        } else {
          onDisk.set(id, known);
        }
        if (keepFile) {
          fs.renameSync(copy, file);
        }
      }
    } catch (error) {
      logger.error(`Could not keep both copies of draft ${id}`, error);
    }
  };

  /**
   * Whatever the files of these drafts say that this store has not read
   * yet, taken in before ops change them: an edit made elsewhere that the
   * watcher has not brought in would otherwise be written over by the next
   * change, and then read back as the store's own.
   */
  const refresh = (ids: Iterable<string>) => {
    for (const id of ids) {
      const known = onDisk.get(id);
      if (known === undefined) {
        continue;
      }
      const found = readFile(known.file);
      if (found !== undefined && textOf(found) !== known.text) {
        takeIn({ dir: known.dir, draft: found, file: known.file });
      }
    }
  };

  /** Writes what changed between `before` and `drafts`, and takes away what went. */
  const persist = (before: Draft[]) => {
    const now = new Map(drafts.map((draft) => [draft.id, draft]));
    for (const draft of before) {
      if (!now.has(draft.id)) {
        forget(draft);
      }
    }
    const was = new Map(before.map((draft) => [draft.id, draft]));
    for (const draft of drafts) {
      if (was.get(draft.id) !== draft) {
        write(draft, { force: false });
      }
    }
  };

  /**
   * A draft's file brought up to date, made where there is something to keep
   * or `force` asks for one. Nothing is written while the workspace is away
   * (a disk unplugged, its folder moved): the file would be in a folder the
   * app made at the old path, and the draft read as it was before once the
   * workspace is back.
   */
  const write = (draft: Draft, { force }: { force: boolean }) => {
    try {
      if (!onDisk.has(draft.id)) {
        const file = draftFileOf(draft, { dir: undefined, rootDir });
        if (!force && isEmptyDraft(file)) {
          unsaved.delete(draft.id);
          return undefined;
        }
        refuseWhileAway(draftsFolderDir(rootDir));
        // A draft no look or write of this store has put on disk is in no
        // folder yet.
        const made = makeDraftFolder({ draft: file, rootDir, timeZone });
        changes += 1;
        onDisk.set(draft.id, {
          dir: made.dir,
          file: made.file,
          folder: folderKeyOf({}),
          text: textOf(file),
        });
        drafts = drafts.map((entry) =>
          entry.id === draft.id ? { ...entry, folder: made.dir } : entry,
        );
      }
      const saved = save(draft);
      unsaved.delete(draft.id);
      return saved;
    } catch (error) {
      if (!unsaved.has(draft.id)) {
        logger.error(`Could not write draft ${draft.id}`, error);
        if (isStorageFullError(error)) {
          onDiskFull();
        }
      }
      unsaved.add(draft.id);
      retry ??= setTimeout(saveUnsaved, UNSAVED_RETRY_MS).unref();
      return undefined;
    }
  };

  /** Throws where writing in `dir` would make it in a workspace that is away. */
  const refuseWhileAway = (dir: string) => {
    if (!fs.existsSync(dir) && !isWorkspaceThereSync(rootDir)) {
      throw new Error(`The workspace is not at ${rootDir}`);
    }
  };

  /** Writes each draft whose last write failed, and again later those that fail again. */
  const saveUnsaved = () => {
    clearTimeout(retry);
    retry = undefined;
    const before = drafts;
    const waiting = unsaved.size;
    refresh(unsaved);
    for (const id of unsaved) {
      const draft = drafts.find((entry) => entry.id === id);
      if (draft === undefined) {
        unsaved.delete(id);
      } else {
        write(draft, { force: false });
      }
    }
    if (drafts !== before || unsaved.size < waiting) {
      onChange(snapshot());
    }
  };

  const save = (draft: Draft) => {
    const known = onDisk.get(draft.id);
    if (known === undefined) {
      return undefined;
    }
    const file = draftFileOf(draft, { dir: known.dir, rootDir });
    const text = textOf(file);
    if (known.text !== text) {
      refuseWhileAway(known.dir);
      writeDraftFile(known.file, file);
      changes += 1;
    }
    const kept = { ...known, text };
    onDisk.set(draft.id, kept);
    return kept;
  };

  /**
   * A draft taken away: every file holding it, conflict copies too, and its
   * folder once that leaves it empty. A copy with other words goes to the
   * Trash ({@link throwAway}). What a finished draft's message carried is
   * taken out of the folder first, since the chat has its own copy; whatever
   * is left there, of a finished draft or a thrown-away one, goes to the
   * Trash, since it may be the only copy of something the person put there.
   *
   * The files are the one this store wrote, as it wrote it, and the others
   * the latest look found holding the draft: synchronous, since a quit runs
   * no promise to its end.
   */
  const forget = (draft: Draft) => {
    const id = draft.id;
    const known = onDisk.get(id);
    lastWords.set(id, draft.words);
    if (
      known !== undefined &&
      isGone(known.file) &&
      !isWorkspaceThereSync(rootDir)
    ) {
      thrownAway.add(id);
    }
    onDisk.delete(id);
    sending.delete(id);
    copiedAt.delete(id);
    const sent = finished.has(id) ? carried.get(id) : undefined;
    carried.delete(id);
    if (sent !== undefined) {
      const stuck = removeSentFromDraft(sent);
      if (stuck.length > 0) {
        logger.error(`Could not take ${stuck.join(", ")} out of draft ${id}`);
      }
    }
    for (const key of staged.keys()) {
      if (key.startsWith(`${id}/`)) {
        staged.delete(key);
      }
    }
    try {
      const entries = (seen.get(id) ?? []).filter(
        (entry) => entry.file !== known?.file,
      );
      if (known !== undefined) {
        entries.push({
          dir: known.dir,
          draft: draftFileOf(draft, { dir: known.dir, rootDir }),
          file: known.file,
        });
      }
      for (const entry of entries) {
        throwAway(entry);
      }
    } catch (error) {
      logger.error(`Could not take away draft ${id}`, error);
    }
  };

  /**
   * Moves what a draft that is gone left to the Trash. The person threw the
   * draft away, unless it finished, which it does on its own.
   */
  const trashLeftBy = (id: string, target: string) =>
    moveToTrash(target, { mayPrompt: !finished.has(id) });

  /**
   * A draft's file taken away, and what its folder still had to the Trash. A
   * sync engine's copy with words the draft did not have when it went goes to
   * the Trash too: another computer's edit may be nowhere else.
   */
  const throwAway = (entry: DraftOnDisk) => {
    const words = entry.draft.words.trim();
    const isOther =
      words !== "" && words !== (lastWords.get(entry.draft.id) ?? "").trim();
    const left = removeDraft(entry, { keepFile: isOther });
    changes += 1;
    if (isOther) {
      leaving.add(entry.file);
    }
    void trashLeftInDraft({
      dir: entry.dir,
      left,
      moveToTrash: (target) => trashLeftBy(entry.draft.id, target),
    }).then((kept) => {
      leaving.delete(entry.file);
      for (const { error, path: where } of kept) {
        logger.error(`Could not move ${where} to the Trash`, error);
      }
    });
  };

  /**
   * Every draft on disk by id. A look this store changed the folder during
   * is taken again, so what it reads is never older than the store's own
   * last write.
   */
  const look = async (): Promise<Map<string, DraftOnDisk[]>> => {
    for (;;) {
      const at = changes;
      const found = byDraft(
        (await readDrafts(rootDir)).filter(({ file }) => !leaving.has(file)),
      );
      if (at === changes) {
        seen = found;
        return found;
      }
    }
  };

  /** One look at the folder, taken in. */
  const takeInFolder = async () => {
    const found = await look();
    const before = drafts;
    for (const [id, entries] of found) {
      if (finished.has(id) || thrownAway.has(id)) {
        for (const entry of entries) {
          try {
            throwAway(entry);
            thrownAway.delete(id);
          } catch (error) {
            logger.error(`Could not take away draft ${id}`, error);
          }
        }
        continue;
      }
      const known = onDisk.get(id);
      if (
        known !== undefined &&
        !entries.some((entry) => entry.file === known.file) &&
        !isGone(known.file)
      ) {
        continue;
      }
      const entry = pick(id, entries);
      const read = draftOf(entry, rootDir);
      if (
        known?.file === entry.file &&
        known.text === textOf(entry.draft) &&
        known.folder === folderKeyOf(read)
      ) {
        continue;
      }
      takeIn(entry, read);
    }
    const missing = [...onDisk].filter(
      ([id]) => !found.has(id) && !unsaved.has(id),
    );
    // Asked before each file is, so a workspace back in between has its
    // drafts found.
    if (missing.length > 0 && isWorkspaceThereSync(rootDir)) {
      for (const [id, known] of missing) {
        if (isGone(known.file)) {
          onDisk.delete(id);
          sending.delete(id);
          carried.delete(id);
          drafts = drafts.filter((draft) => draft.id !== id);
        }
      }
    }
    if (drafts !== before) {
      onChange(snapshot());
    }
  };

  /**
   * Takes in what changed in the folder since this store last wrote or read
   * it: a draft whose file reads differently is taken from the file, one
   * whose file went is gone, and a file for a draft this store has not seen
   * is a draft of its own. A file still there that cannot be read for the
   * moment (an editor partway through a save, a placeholder a sync engine
   * has yet to fill) leaves its draft as it was. So does one missing with the
   * whole workspace (`isWorkspaceThere`), and one whose draft has words that
   * are not saved yet, which only this store has.
   *
   * One look at a time, and one more for every change heard while it ran, so
   * an older read is never taken in over a newer one.
   */
  const reconcile = (): Promise<void> => {
    if (looking !== undefined) {
      lookAgain = true;
      return looking;
    }
    looking = (async () => {
      do {
        lookAgain = false;
        await takeInFolder();
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by another call while the folder was taken in
      } while (lookAgain);
    })().finally(() => {
      looking = undefined;
    });
    return looking;
  };

  /** Changes one draft from here, written through and told as a window's ops are. */
  const change = (id: string, update: (draft: Draft) => Draft) => {
    const was = drafts;
    refresh([id]);
    const before = drafts;
    const next = drafts.map((draft) =>
      draft.id === id ? update(draft) : draft,
    );
    if (next.some((draft, at) => draft !== before[at])) {
      drafts = next;
      persist(before);
    }
    if (drafts !== was) {
      onChange(snapshot());
    }
  };

  /**
   * A copy that is whole, from what its draft is copying to what it was
   * given, in one change, so the draft always has it. One the person took
   * out meanwhile is not the draft's: whoever took it out moves the file to
   * the Trash.
   */
  const landCopy = (draftId: string, itemId: string, file: string) => {
    copiedAt.set(draftId, Date.now());
    change(draftId, (draft) => {
      const landed = withoutCopies(draft, [itemId]);
      const [given] =
        landed === draft
          ? [draft]
          : applyDraftOps(
              [landed],
              [
                {
                  at: Date.now(),
                  id: draftId,
                  items: [{ kind: "file", ...pastedFileOf(file) }],
                  type: "attach",
                },
              ],
            );
      return given ?? draft;
    });
  };

  /**
   * Writes one staged item into its draft's own folder, under its own name,
   * so the draft keeps it past a relaunch as a path. The folder is made for
   * it if the draft has none yet, since a paste can arrive before any words
   * have.
   */
  const placeInDraft = async (
    request: DraftStageRequest,
    item: string,
  ): Promise<{ path: string; size: number }> => {
    const draft = drafts.find((entry) => entry.id === request.draftId);
    if (draft === undefined) {
      throw new Error(`No draft ${request.draftId} to paste into`);
    }
    const where = write(draft, { force: true });
    if (where === undefined) {
      throw new Error(`Could not make a folder for draft ${draft.id}`);
    }
    // The one already written, where it is still in the folder the draft is
    // in now: a draft's folder can be taken away and made again.
    const was = staged.get(item);
    // Names already pasted into this folder, one still being written too.
    const pasted = new Set(
      [...staged.values()]
        .filter((other) => path.dirname(other) === where.dir)
        .map((other) => path.basename(other)),
    );
    const isAgain = was !== undefined && path.dirname(was) === where.dir;
    // Copied once: the file it was copied from may be gone by now.
    if (isAgain && "path" in request.content) {
      const kept = await fs.promises.stat(was).catch(() => undefined);
      if (kept !== undefined) {
        return { path: was, size: kept.size };
      }
    }
    // A file named as a draft is would be read as one in a draft's folder.
    const name = isDraftFileName(request.name)
      ? request.name.replace("DRAFT", "Draft")
      : request.name;
    const nameIn = () =>
      path.join(where.dir, freeNameIn(where.dir, name, pasted));
    let file = isAgain ? was : nameIn();
    staged.set(item, file);
    // Under its own name only once whole: a write a full disk or a crash
    // cut short would go with the message as the person's picture.
    const unfinished = unfinishedPath(file);
    if ("path" in request.content) {
      const from = request.content.path;
      const { mediaType, size } = pastedFileOf(from);
      const copy = { from, id: request.itemId, mediaType, name, size };
      change(request.draftId, (entry) => ({
        ...entry,
        copying: [...(entry.copying ?? []), copy],
      }));
    }
    try {
      await writeStagedFile(request.content, unfinished);
      if (!isAgain && fs.existsSync(file)) {
        // Something else took the name meanwhile.
        file = nameIn();
        if (staged.has(item)) {
          staged.set(item, file);
        }
      }
      await renameWhenAllowed(unfinished, file);
    } catch (error) {
      if (!isAgain) {
        staged.delete(item);
      }
      await fs.promises.rm(unfinished, { force: true });
      if (isStorageFullError(error)) {
        onDiskFull();
      }
      throw error;
    }
    // The draft was thrown away while its bytes were written: they go to
    // the Trash with the rest of what it had.
    if (!staged.has(item)) {
      await trashLeftInDraft({
        dir: where.dir,
        left: [{ kind: "file", path: file }],
        moveToTrash: (target) => trashLeftBy(request.draftId, target),
      });
      throw new Error(`Draft ${request.draftId} was thrown away`);
    }
    const { size } = await fs.promises.stat(file);
    landCopy(request.draftId, request.itemId, file);
    return { path: file, size };
  };

  return {
    /**
     * Applies a window's ops, writes them through, and tells every window.
     * Synchronous, so by the time a window hears back the files say what the
     * ops did: a send marks its draft on its way before it writes anything in
     * the chat.
     */
    apply(batch: DraftOpBatch) {
      refresh(
        batch.ops.map((op) => (op.type === "create" ? op.draft.id : op.id)),
      );
      const before = drafts;
      const stageBefore = new Map(
        before.map((draft) => [draft.id, draft.send?.stage]),
      );
      drafts = applyDraftOps(
        drafts,
        batch.ops.map((op) =>
          op.type === "claim" ? { ...op, device: deviceId } : op,
        ),
      );
      for (const op of batch.ops) {
        switch (op.type) {
          case "claim": {
            // A claim of a draft already on its way elsewhere took nothing.
            const claimed = drafts.find((draft) => draft.id === op.id);
            if (claimTook(claimed, op)) {
              sending.add(op.id);
              // Let go of unsent just before, as a send made again has it.
              const wasUnsentAsk = unsentAsks.delete(op.id);
              if (wasUnsentAsk || stageBefore.get(op.id) === "asked") {
                sendingAsked.add(op.id);
              }
            }
            break;
          }
          case "sent": {
            if (op.carried !== undefined) {
              carried.set(op.id, op.carried);
            }
            break;
          }
          case "finish": {
            finished.add(op.id);
            sendingAsked.delete(op.id);
            break;
          }
          case "release":
          case "remove": {
            if (
              op.type === "release" &&
              (stageBefore.get(op.id) === "asked" || sendingAsked.has(op.id))
            ) {
              unsentAsks.add(op.id);
            }
            sending.delete(op.id);
            sendingAsked.delete(op.id);
            carried.delete(op.id);
            break;
          }
          case "create": {
            thrownAway.delete(op.draft.id);
            break;
          }
          case "attach":
          case "detach":
          case "keep":
          case "update": {
            break;
          }
        }
      }
      persist(before);
      ackBatch(acks, batch);
      onChange(snapshot());
    },

    /**
     * Moves drafts the app lets go of on its own to the Trash, each as its
     * whole folder, words included, since nobody asked for them to go. Only
     * a folder with nothing in it but the one draft's file and the system's
     * clutter goes, and only where the file still reads as the store has it.
     */
    async discard(ids: string[]): Promise<void> {
      for (const id of ids) {
        const known = onDisk.get(id);
        const entries = seen.get(id) ?? [];
        const found = known && readFile(known.file);
        if (
          known === undefined ||
          found === undefined ||
          textOf(found) !== known.text ||
          entries.length !== 1 ||
          entries[0]?.file !== known.file
        ) {
          continue;
        }
        try {
          const isAlone = fs
            .readdirSync(known.dir)
            .every(
              (name) =>
                name === path.basename(known.file) || isSystemClutter(name),
            );
          if (isAlone) {
            await moveToTrash(known.dir, { mayPrompt: false });
            changes += 1;
          }
        } catch (error) {
          logger.error(`Could not move draft ${id} to the Trash`, error);
        }
      }
      await reconcile();
    },

    /** Every draft in the folder, read once as the store opens. */
    async load(): Promise<void> {
      drafts = [];
      onDisk.clear();
      await removeUnfinished(rootDir);
      await reconcile();
    },

    /** Whether a draft has words that are not in its file yet, which quitting now would lose. */
    hasUnsaved: () => drafts.some((draft) => unsaved.has(draft.id)),

    /**
     * When the last copy into a draft's folder was whole, which for one
     * still being copied is no earlier than now; nothing where none was made
     * since the store opened. Its message waits for them.
     */
    lastCopyAt: (id: string): number | undefined =>
      drafts.some((draft) => draft.id === id && draft.copying !== undefined)
        ? Date.now()
        : copiedAt.get(id),

    reconcile,

    saveUnsaved,

    snapshot,

    /** The drafts whose last write failed, which only this store has as they are. */
    unsaved: () => drafts.filter((draft) => unsaved.has(draft.id)),

    /**
     * Writes bytes pasted into a draft with no file behind them, or a copy of
     * a file that is only lent, into the draft's own folder (`placeInDraft`).
     * An item asked for again while it is written, as a box drawn again asks,
     * is answered by the write under way.
     */
    async stage(asked: unknown): Promise<{ path: string; size: number }> {
      const request = StageRequestSchema.parse(asked);
      const item = `${request.draftId}/${request.itemId}`;
      const underWay = writing.get(item);
      if (underWay !== undefined) {
        return underWay;
      }
      const landed = placeInDraft(request, item);
      writing.set(item, landed);
      try {
        return await landed;
      } finally {
        writing.delete(item);
        // One that failed is not the draft's.
        change(request.draftId, (draft) =>
          withoutCopies(draft, [request.itemId]),
        );
      }
    },

    /**
     * Moves files main wrote elsewhere (the Photos picker's copies) into a
     * draft's own folder, each under its own name, numbered where the folder
     * has one already, as a paste is. Answers where each went, in order.
     */
    async stageFiles(
      draftId: string,
      files: readonly string[],
    ): Promise<{ path: string; size: number }[]> {
      const draft = drafts.find((entry) => entry.id === draftId);
      if (draft === undefined) {
        throw new Error(`No draft ${draftId} to add files to`);
      }
      const where = write(draft, { force: true });
      if (where === undefined) {
        throw new Error(`Could not make a folder for draft ${draft.id}`);
      }
      const moved: { path: string; size: number }[] = [];
      for (const from of files) {
        const item = `${draft.id}/file-${(movedCount++).toString()}`;
        const pasted = new Set(
          [...staged.values()]
            .filter((other) => path.dirname(other) === where.dir)
            .map((other) => path.basename(other)),
        );
        const file = path.join(
          where.dir,
          freeNameIn(where.dir, path.basename(from), pasted),
        );
        staged.set(item, file);
        await moveFile(from, file);
        if (!staged.has(item)) {
          await trashLeftBy(draftId, file);
          throw new Error(`Draft ${draftId} was thrown away`);
        }
        moved.push({ path: file, size: (await fs.promises.stat(file)).size });
      }
      return moved;
    },

    /**
     * Takes back a file the app itself wrote into a draft's folder (a
     * guide's file, through `stage`), where it is still the bytes written.
     * It is deleted, where a chip the person takes off goes to the Trash:
     * the Trash is for what may be the person's only copy, and these bytes
     * are the app's to write again. A file changed since, a folder or
     * another file under the name, and one another draft in a shared folder
     * names are the person's, and stay. Answers whether the file went.
     */
    async unstage(asked: unknown): Promise<boolean> {
      const request = UnstageRequestSchema.parse(asked);
      const known = onDisk.get(request.draftId);
      const at =
        known === undefined
          ? undefined
          : draftFolderItemAt(known.dir, path.join(known.dir, request.name));
      if (
        known === undefined ||
        at === undefined ||
        namedByOtherDrafts(known.dir, request.draftId).has(at)
      ) {
        return false;
      }
      let written: string;
      try {
        written = createHash("sha256")
          .update(await fs.promises.readFile(at))
          .digest("hex");
      } catch {
        return false;
      }
      if (written !== request.sha256) {
        return false;
      }
      await fs.promises.rm(at);
      for (const [item, file] of staged) {
        if (
          item.startsWith(`${request.draftId}/`) &&
          path.basename(file) === request.name
        ) {
          staged.delete(item);
        }
      }
      await reconcile();
      return true;
    },

    /**
     * Moves a file or folder in a draft's folder to the Trash, for a chip the
     * person took off: it may be their only copy of something they dragged
     * in. Anything else, a file the draft names where it lies above all, is
     * left alone, and so is one another draft in a folder they share still
     * names: taking the chip off takes only this draft's line. What is moved
     * is the entry as it was checked, never the path as the window sent it.
     * The folder's watch brings the change back in.
     */
    async trash(asked: unknown): Promise<void> {
      const request = TrashRequestSchema.parse(asked);
      const known = onDisk.get(request.draftId);
      const at =
        known === undefined
          ? undefined
          : draftFolderItemAt(known.dir, request.path);
      if (
        known === undefined ||
        at === undefined ||
        namedByOtherDrafts(known.dir, request.draftId).has(at)
      ) {
        return;
      }
      await moveToTrash(at, { mayPrompt: true });
    },

    /**
     * Calls back when what the drafts folder holds changes. This store's own
     * writes call back too; {@link reconcile} is what tells them apart. A
     * workspace with no drafts has no folder, and the first draft's making
     * it is a change.
     *
     * Once `hasPhone` answers true, the folder is also read every
     * {@link PHONE_DRAFTS_RECHECK_MS} with no window in front: a phone's
     * Send is sent from here while the person is away
     * (`send-asked-drafts.ts`), so a sync the watchers missed can't wait
     * for a window.
     */
    watch(
      changed: () => void,
      {
        hasPhone,
      }: { hasPhone?: (signal: AbortSignal) => Promise<boolean> } = {},
    ): () => void {
      const dir = draftsFolderDir(rootDir);
      // Stopping the watch stops the wait for a phone too.
      const asking = new AbortController();
      let stop = watchFolder(dir, { depth: 1, onChange: changed });
      void hasPhone?.(asking.signal).then((found) => {
        if (!found || asking.signal.aborted) {
          return;
        }
        const before = stop;
        stop = watchFolder(dir, {
          depth: 1,
          onChange: changed,
          recheckAlwaysMs: PHONE_DRAFTS_RECHECK_MS,
        });
        before();
        // What changed between the two watches' first reads.
        changed();
      });
      return () => {
        asking.abort();
        stop();
      };
    },
  };
}

/** Drafts on disk by id, each with every file holding it. */
function byDraft(entries: DraftOnDisk[]): Map<string, DraftOnDisk[]> {
  const found = new Map<string, DraftOnDisk[]>();
  for (const entry of entries) {
    found.set(entry.draft.id, [...(found.get(entry.draft.id) ?? []), entry]);
  }
  return found;
}

/** What a draft's folder has beside its file, as one string that changes when that does. */
function folderKeyOf({ inFolder }: Pick<Draft, "inFolder">): string {
  return JSON.stringify(inFolder ?? []);
}

/** Whether nothing is at a path. One the system can't say of, for any other error, is not gone. */
function isGone(file: string): boolean {
  try {
    return fs.statSync(file, { throwIfNoEntry: false }) === undefined;
  } catch {
    return false;
  }
}

/** A draft's file read on its own, or nothing where it is gone or names no draft. */
function readFile(file: string): DraftFile | undefined {
  try {
    // oxlint-disable-next-line studio/no-sync-content-read -- synchronous on purpose: refresh runs in apply, which a quit runs no promise to the end of, and has to read what the file says now.
    return parseDraftFile(fs.readFileSync(file, "utf8"), {
      at: fs.statSync(file).mtime,
    });
  } catch {
    return undefined;
  }
}

function unreachable(id: string): never {
  throw new Error(`No file holds draft ${id}`);
}

/**
 * A draft's file as this store compares it: rendered without the front
 * matter other programs left, which the folder layer keeps on every write
 * and which is nothing to this build.
 */
function textOf(file: DraftFile): string {
  const { others: _others, ...own } = file;
  return renderDraftFile(own);
}

/** Moves a file, by a copy and a removal where the two are on different volumes. */
async function moveFile(from: string, to: string): Promise<void> {
  try {
    await fs.promises.rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") {
      throw error;
    }
    const unfinished = unfinishedPath(to);
    try {
      await fs.promises.copyFile(from, unfinished);
      await renameWhenAllowed(unfinished, to);
    } catch (copyError) {
      await fs.promises.rm(unfinished, { force: true });
      throw copyError;
    }
    await fs.promises.rm(from, { force: true });
  }
}
