import {
  fileJournal,
  type Identity,
  identityOf,
  type JournalEntry,
  type NewJournalEntry,
  trashedNotBack,
  undoEntry,
  undoneActions,
  UndoRefusedError,
} from "@/electron-main/lib/file-journal";
import { logger } from "@/electron-main/lib/electron-logger";
import { recordPersonAction } from "@/electron-main/lib/actions";
import { copyFinderDetails } from "@/electron-main/lib/finder-details";
import { withHostWatchesClosed } from "@/electron-main/lib/host-watches-closed";
import { renameExclusive } from "@/electron-main/lib/exclusive-rename";
import { followMove } from "@/electron-main/lib/follow-move";
import { followInPermissions } from "@/electron-main/lib/permission-moves";
import { captureServerException } from "@/electron-main/lib/capture-server-exception";
import { isFromInternet } from "@/electron-main/lib/download-mark";
import {
  trashAndLocate,
  trashJournaled,
} from "@/electron-main/lib/trash-journaled";
import { getWorkspaceFolder } from "@/electron-main/lib/get-workspace-folder";
import { pathKey, type PathMove } from "@instrument-org/workspace/launch";
import { judgeProjectFolder } from "@/electron-main/lib/project-folder-trash";
import {
  executePlacing,
  fileSystemOps,
} from "@/electron-main/lib/finder-placing/execute";
import { gatherPlaceRequest } from "@/electron-main/lib/finder-placing/gather";
import {
  clashesOf,
  planPlacing,
} from "@/electron-main/lib/finder-placing/plan";
import {
  createLeftovers,
  finishLeftovers,
} from "@/electron-main/lib/finder-placing/leftovers";
import {
  copyFilesToClipboard,
  isCutOnClipboard,
} from "@/electron-main/lib/copy-files";
import {
  dragFiles,
  pasteboardFiles,
  resolveAlias,
} from "@/electron-main/lib/mac-native";
import {
  isRefusedByName,
  isRefusedFile,
} from "@/electron-main/lib/refused-files";
import { openPathOnComputer } from "@/electron-main/lib/open-path";
import { isTooLargeToReadWhole } from "@/electron-main/lib/whole-read-limit";
import {
  cancelExtraction,
  onExtractionsChange,
  runningExtractions,
  startExtraction,
} from "@/electron-main/lib/extract-archive";
import {
  decodeFileText,
  encodeFileText,
  isSaveableEncoding,
  textToShow,
} from "@/shared/text-encoding";
import {
  videoStoryboard,
  videoStoryboardDeps,
} from "@/electron-main/lib/video-storyboard";
import {
  drawingPictureDeps,
  keepDrawingPicture,
  keptDrawingPicture,
} from "@/electron-main/lib/drawing-pictures";
import { folderItemCount, folderSize } from "@/electron-main/lib/folder-size";
import {
  folderWalkSkips,
  PACKAGE_EXTENSIONS,
} from "@/electron-main/lib/folder-walk";
import { matchWalked, walkForSearch } from "@/electron-main/lib/folder-search";
import { spotlightMatches } from "@/electron-main/lib/spotlight-matches";
import {
  askFolder,
  folderAnswers,
  folderAsks,
  noteFolderRead,
} from "@/electron-main/lib/folder-asks";
import { keepOpenedPicture } from "@/electron-main/lib/listed-thumbnail";
import { probeMedia } from "@/electron-main/lib/media-probe";
import { pictureSize } from "@/electron-main/lib/picture-size";
import {
  cloudDownloads,
  downloadFromCloud,
  downloadOpened,
  downloadToRead,
  onCloudDownloadsChange,
} from "@/electron-main/lib/cloud-download";
import { CloudServiceSchema } from "@instrument-org/workspace/cloud-service";
import { isDatalessAsync, presenceOf } from "@/electron-main/lib/dataless";
import { iCloudFileState } from "@/electron-main/lib/icloud-file";
import { findImage, findLinked } from "@/electron-main/lib/vault-images";
import { getRuntimeDir } from "@/electron-main/lib/runtime-dir";
import {
  fileIdAt,
  rememberReplaced,
  whereFileMoved,
} from "@/electron-main/lib/open-file-moves";
import {
  readUnsavedEdits,
  removeUnsavedEdits,
  writeUnsavedEdits,
} from "@/electron-main/lib/unsaved-edits";
import { watchHostFile } from "@/electron-main/lib/watch-host-file";
import { base } from "@/electron-main/rpc/base";
import {
  getMimeType,
  resolveThroughAliases,
} from "@instrument-org/workspace/files";
import {
  allowThroughProtection as allowProgramsThroughProtection,
  confirmedBlock,
  isOurProgram,
} from "@instrument-org/workspace/permissions";
import { getMachineState } from "@/electron-main/stores/machine/state";
import { COPIED_VERSION_PREFIX } from "@/shared/copied-versions";
import { copyName, newFolderName, osOf } from "@/shared/os-conventions";
import {
  instrumentFolderOf,
  keptInPlaceReason,
  SYSTEM_FOLDER_REASON,
} from "@/shared/instrument-folders";
import { StoryboardSchema } from "@/shared/video-storyboard";
import {
  againOnNextRun,
  hostClient,
} from "@/electron-main/lib/workspace-host-client";
import { eventIterator, ORPCError } from "@orpc/server";
import { app, clipboard, shell, webContents } from "electron";
import { isBinaryFile } from "isbinaryfile";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

/**
 * What the person browsing their own computer can do to it, as the Finder
 * would: make a folder, rename one thing, duplicate it, put it in the trash.
 * These are the user's own actions on their own files, taken from the folder
 * they are looking at, so nothing here is gated by what the agent may reach.
 * Deleting is a move to the Trash, which is undoable in the Finder; no route
 * here unlinks anything. Each action is written to the file journal before it
 * answers, so `undo` can take it back.
 */

/** The system this runs on, whose file manager names new folders and copies. */
const OS = osOf(process.platform);

/** How long a copy made for the clipboard is there to be pasted or read. */
const COPIED_VERSION_KEPT_MS = 24 * 60 * 60 * 1000;

/** Whether anything is at a path, without caring why not. */
function exists(at: string) {
  return fs.access(at).then(
    () => true,
    () => false,
  );
}

/**
 * The first free path in `parent` among the names `nameFor` counts out, the
 * way the system's file manager counts them (`os-conventions.ts`), up to a
 * bound so a wedged loop cannot run forever.
 */
async function freePath(
  parent: string,
  nameFor: (n: number) => string,
  extension = "",
) {
  for (let n = 1; n < 1000; n += 1) {
    const candidate = path.join(parent, `${nameFor(n)}${extension}`);
    if (!(await exists(candidate))) {
      return candidate;
    }
  }
  throw new Error(`No free name for ${nameFor(1)} in ${parent}`);
}

/**
 * A place on this computer, spelled the way the filesystem spells one. Nothing
 * here expands `~` or resolves against a working directory, so a path that
 * arrives as either names somewhere nobody meant and is refused at the door.
 */
const HostPathSchema = z.string().refine((value) => path.isAbsolute(value), {
  message: "Not a path on this computer",
});

/**
 * Refused to every action here but making a folder: the folders the system
 * keeps, and the folders Instrument runs on (`keptInPlaceReason`). Checked
 * here as well as in the menus, so a press that reaches a route the person
 * did not mean to still changes nothing. A link is only a link, and goes
 * wherever it points.
 */
const PROTECTED_ERRORS = {
  PROTECTED: { message: SYSTEM_FOLDER_REASON },
} as const;

/**
 * Why a path is left alone, as the person reads it, or undefined when it may
 * change. It is judged as spelled and as reached, the folders above it (and
 * the home folder and the workspace) followed through their links
 * (`/Volumes/Macintosh HD` is the boot disk's top) and spelled the way their
 * volume compares names (`pathKey`), while the last name stays itself: a
 * link is only a link.
 */
async function keptInPlace(asked: string): Promise<string | undefined> {
  const at = path.resolve(asked);
  const reached = path.join(pathKey(path.dirname(at)), path.basename(at));
  const home = os.homedir();
  const reachedHome = await fs.realpath(home).catch(() => home);
  return (
    keptInPlaceReason(at, { home, os: OS }) ??
    keptInPlaceReason(reached, {
      home: reachedHome,
      os: OS,
      workspace: pathKey(getWorkspaceFolder()),
    })
  );
}

/** The paths taking `entry` back would move or remove. */
function takenAwayByUndo(entry: JournalEntry): string[] {
  switch (entry.kind) {
    case "copy": {
      return entry.made.map((each) => each.path);
    }
    case "duplicate":
    case "new-folder": {
      return [entry.made];
    }
    case "move": {
      return [
        ...entry.moved.map((each) => each.to),
        ...entry.made.map((each) => each.path),
      ];
    }
    case "rename": {
      return [entry.to];
    }
    case "trash": {
      return [];
    }
  }
}

const NAME_ERRORS = {
  NAME_IN_USE: { message: "Something with that name is already there" },
  NAME_INVALID: { message: "That name can’t be used" },
} as const;

/**
 * Windows' ransomware protection kept the app out of a folder it guards,
 * which the write itself reports as a missing file: the folder, and the
 * programs to let through for it.
 */
const PROTECTION_ERRORS = {
  WINDOWS_PROTECTION: {
    data: z.object({ folder: z.string(), programs: z.array(z.string()) }),
    message: "Windows is keeping Instrument out of that folder",
  },
} as const;

/**
 * Runs a write into `target`, and when it fails says whether Windows'
 * ransomware protection is what refused it, by the block Defender logs for
 * one of the app's programs there: `blocked` with the folder and
 * programs, or the failure as it was.
 */
async function writeOrBlock<T>(
  target: string,
  write: () => Promise<T>,
): Promise<
  | { blocked: { folder: string; programs: string[] }; ok: false }
  | { error: unknown; ok: false }
  | { ok: true; value: T }
> {
  const since = new Date();
  try {
    return { ok: true, value: await write() };
  } catch (error) {
    const blocked = await confirmedBlock(target, since, {
      runtimeDir: getRuntimeDir(),
    }).catch(() => undefined);
    return blocked ? { blocked, ok: false } : { error, ok: false };
  }
}

/** A name a file can carry: one segment, nothing hidden by a leading dot. */
function isUsableName(name: string) {
  return (
    name.length > 0 &&
    name.length <= 255 &&
    !name.startsWith(".") &&
    !name.includes("/") &&
    // A separator on Windows, where a name with one would move the item.
    !(process.platform === "win32" && name.includes("\\")) &&
    !name.includes("\0")
  );
}

const newFolder = base
  .errors({
    CANNOT_WRITE: { message: "That folder cannot be written to" },
    ...PROTECTION_ERRORS,
  })
  .input(z.object({ parent: HostPathSchema }))
  .output(z.object({ path: z.string() }))
  .handler(async ({ errors, input }) => {
    const made = await writeOrBlock(input.parent, async () => {
      const folder = await freePath(input.parent, (n) => newFolderName(OS, n));
      await fs.mkdir(folder);
      return folder;
    });
    if (!made.ok) {
      if ("blocked" in made) {
        throw errors.WINDOWS_PROTECTION({ data: made.blocked });
      }
      throw errors.CANNOT_WRITE({
        message: made.error instanceof Error ? made.error.message : undefined,
      });
    }
    await record(made.value, (identity) => ({
      identity,
      kind: "new-folder",
      made: made.value,
    }));
    return { path: made.value };
  });

/** Whether a folder is at a path, or a link that leads to one. A Mac package is a file, as Files lists it. */
async function isFolderAt(at: string) {
  if (
    process.platform === "darwin" &&
    PACKAGE_EXTENSIONS.has(path.extname(at).toLowerCase())
  ) {
    return false;
  }
  return fs.stat(at).then(
    (stats) => stats.isDirectory(),
    () => false,
  );
}

const rename = base
  .errors({ ...NAME_ERRORS, ...PROTECTED_ERRORS, ...PROTECTION_ERRORS })
  .input(
    z.object({
      name: z.string(),
      path: HostPathSchema,
      /** The Files tab it is renamed in, which follows it itself. */
      tab: z.string().optional(),
    }),
  )
  .output(z.object({ isFolder: z.boolean(), path: z.string() }))
  .handler(async ({ errors, input }) => {
    const kept = await keptInPlace(input.path);
    if (kept) {
      throw errors.PROTECTED({ message: kept });
    }
    const name = input.name.trim();
    if (!isUsableName(name)) {
      throw errors.NAME_INVALID();
    }
    const moved = path.join(path.dirname(input.path), name);
    if (moved === input.path) {
      return { isFolder: await isFolderAt(moved), path: moved };
    }
    // A name taken by something else is refused. One that differs only in
    // letter case finds the item itself there on a disk that does not tell
    // them apart, and is a rename like any other.
    const there = await identityOf(moved);
    const self = await identityOf(input.path);
    if (there && !(self && there.dev === self.dev && there.ino === self.ino)) {
      throw errors.NAME_IN_USE();
    }
    const renamed = await writeOrBlock(moved, () =>
      withHostWatchesClosed(input.path, () => fs.rename(input.path, moved)),
    );
    if (!renamed.ok) {
      if ("blocked" in renamed) {
        throw errors.WINDOWS_PROTECTION({ data: renamed.blocked });
      }
      throw renamed.error;
    }
    // In the journal while the permissions are waited for, so an undo then
    // takes this back rather than the action before it.
    await Promise.all([
      followMoves([{ from: input.path, to: moved }], input.tab),
      record(moved, (identity) => ({
        from: input.path,
        identity,
        kind: "rename",
        to: moved,
      })),
    ]);
    return { isFolder: await isFolderAt(moved), path: moved };
  });

const duplicate = base
  .errors({
    CANNOT_WRITE: { message: "That folder cannot be written to" },
    ...PROTECTED_ERRORS,
    ...PROTECTION_ERRORS,
  })
  .input(z.object({ path: HostPathSchema }))
  .output(z.object({ path: z.string() }))
  .handler(async ({ errors, input }) => {
    const kept = await keptInPlace(input.path);
    if (kept) {
      throw errors.PROTECTED({ message: kept });
    }
    // Named the way the system's file manager names a copy, with the
    // extension kept on the end where every system expects to find it.
    const extension = path.extname(input.path);
    const stem = path.basename(input.path, extension);
    const copied = await writeOrBlock(path.dirname(input.path), async () => {
      const copy = await freePath(
        path.dirname(input.path),
        (n) => copyName(OS, stem, n),
        extension,
      );
      // A link in the folder that names another file in it leads to the
      // copy's own, as in a paste.
      await fs.cp(input.path, copy, {
        recursive: true,
        verbatimSymlinks: true,
      });
      return copy;
    });
    if (!copied.ok) {
      if ("blocked" in copied) {
        throw errors.WINDOWS_PROTECTION({ data: copied.blocked });
      }
      throw errors.CANNOT_WRITE({
        message:
          copied.error instanceof Error ? copied.error.message : undefined,
      });
    }
    await record(copied.value, (identity) => ({
      identity,
      kind: "duplicate",
      made: copied.value,
    }));
    return { path: copied.value };
  });

/** What placing and its undo leave under names of their own until each is done with, kept in the machine's state. */
const placingLeftovers = createLeftovers({
  read: () => getMachineState().get("placingLeftovers") ?? [],
  write: (leftovers) => {
    getMachineState().set("placingLeftovers", [...leftovers]);
  },
});

/** Finishes what a quit or crash left mid-placing: once, at launch. */
export function finishPlacingLeftovers() {
  return finishLeftovers(placingLeftovers, {
    identity: identityOf,
    trash: (at) => trashAndLocate(at, { mayPrompt: false }),
  });
}

const ClashFactsSchema = z.object({
  /** When it was last changed, in ms. */
  modifiedAt: z.number().optional(),
  /** A file's bytes. */
  size: z.number().optional(),
});

const ClashSchema = ClashFactsSchema.extend({
  kind: z.enum(["file", "folder", "link", "package"]),
  name: z.string(),
  path: z.string(),
  replaceable: z.boolean(),
  with: ClashFactsSchema.extend({
    by: z.enum(["entry", "source"]),
    identity: z.object({ dev: z.number(), ino: z.string() }),
    kind: z.enum(["file", "folder", "link", "package"]),
    path: z.string(),
  }),
});

/**
 * Everything picked for one drop, paste, copy or cut, in one call so that one
 * undo takes all of it back: thousands, for a folder of photos.
 */
const PickedPathsSchema = z.array(HostPathSchema).min(1).max(10_000);

const PlaceInputSchema = z.object({
  folder: HostPathSchema,
  /** A copy into its own folder takes a number, as an Option-drag's does. */
  numbersInPlace: z.boolean().optional(),
  paths: PickedPathsSchema,
  /** The person's answer for each clash, by the source's path. */
  resolutions: z
    .record(z.string(), z.enum(["keepBoth", "replace", "skip"]))
    .optional(),
  /** For each source answered Replace, the identity of what the person was shown in its way. */
  replacing: z
    .record(z.string(), z.object({ dev: z.number(), ino: z.string() }))
    .optional(),
  /** The Files tab a move is made in, which stays where it is. */
  tab: z.string().optional(),
});

/**
 * Copies things into a folder (a drop from outside the app, or a paste), or
 * moves the Finder's own rows into one (a drop of them): read, planned and
 * carried out by `finder-placing`, where the rules and their invariants are.
 * What was done is one journal entry, so one ⌘Z takes all of it back.
 */
function placeRoute(op: "copy" | "move") {
  return base
    .errors({
      CANNOT_PLACE: { message: "That couldn’t be done" },
      ...PROTECTED_ERRORS,
    })
    .input(PlaceInputSchema)
    .output(
      z.object({
        /** Why it stopped short, and what that left where; null when it did all of it. */
        failure: z.string().nullable(),
        /** What kept it out when Windows' ransomware protection did: the folder and the programs to let through. */
        protection: z
          .object({ folder: z.string(), programs: z.array(z.string()) })
          .nullable(),
        /** The journal entry that takes all of it back, when anything changed. */
        journalId: z.string().nullable(),
        placed: z.array(
          z.object({
            from: z.string(),
            how: z.enum(["copied", "moved"]),
            path: z.string(),
            replaced: z.boolean(),
          }),
        ),
        skipped: z.array(
          z.object({
            source: z.string(),
            why: z.enum(["already-there", "answered", "changed"]),
          }),
        ),
        /** What a Replace moved to the Trash, and where it landed when the system said. */
        trashed: z.array(
          z.object({ from: z.string(), inTrash: z.string().nullable() }),
        ),
      }),
    )
    .handler(async ({ errors, input }) => {
      // What a move takes away, and what a Replace puts in the Trash.
      const displaced = input.paths.flatMap((source) => [
        ...(op === "move" ? [source] : []),
        ...(input.resolutions?.[source] === "replace"
          ? [path.join(input.folder, path.basename(source))]
          : []),
      ]);
      for (const at of displaced) {
        const kept = await keptInPlace(at);
        if (kept) {
          throw errors.PROTECTED({ message: kept });
        }
      }
      const plan = planPlacing(
        await gatherPlaceRequest({
          answers: input.resolutions ?? {},
          folder: input.folder,
          numbersInPlace: input.numbersInPlace,
          op,
          paths: input.paths,
          ...(input.replacing ? { replacing: input.replacing } : {}),
        }),
      );
      if ("refusal" in plan) {
        throw errors.CANNOT_PLACE({ message: plan.refusal });
      }
      const since = new Date();
      const ops = fileSystemOps({
        leftovers: placingLeftovers,
        trash: (at) => withHostWatchesClosed(at, () => trashAndLocate(at)),
      });
      const outcome = await executePlacing(op, plan.steps, {
        ...ops,
        place: (from, to) =>
          withHostWatchesClosed(from, () => ops.place(from, to)),
      });
      const protection = outcome.failure
        ? ((await confirmedBlock(input.folder, since, {
            runtimeDir: getRuntimeDir(),
          }).catch(() => undefined)) ?? null)
        : null;
      // Ahead of the wait for the permissions, as a rename's is.
      const journalId = outcome.journal
        ? fileJournal.record(outcome.journal).id
        : null;
      await followMoves(
        outcome.placed.flatMap((each) =>
          each.how === "moved" ? [{ from: each.from, to: each.path }] : [],
        ),
        input.tab,
      );
      return {
        failure: outcome.failure,
        journalId,
        placed: outcome.placed,
        protection,
        skipped: outcome.skipped,
        trashed: outcome.trashed,
      };
    });
}

/** Copies things into a folder: a drop from outside the app, or a paste. */
const copyInto = placeRoute("copy");

/** Moves the Finder's own rows into a folder they were dropped on. */
const moveInto = placeRoute("move");

/**
 * Shows something a Replace moved to the Trash: the item itself when the
 * system said where it landed, else the Trash, which the Finder opens without
 * the app reading it. The Mac only; elsewhere the toast offers nothing.
 */
const showInTrash = base
  .input(z.object({ inTrash: z.string().nullable() }))
  .handler(async ({ input }) => {
    if (input.inTrash !== null) {
      shell.showItemInFolder(input.inTrash);
      return;
    }
    if (process.platform === "darwin") {
      await openPathOnComputer(path.join(os.homedir(), ".Trash"));
    }
  });

/** What a drop or paste into a folder would land on, to ask about before anything is touched. */
const clashes = base
  .input(
    z.object({
      folder: HostPathSchema,
      op: z.enum(["copy", "move"]),
      paths: PickedPathsSchema,
    }),
  )
  .output(z.object({ clashes: z.array(ClashSchema) }))
  .handler(async ({ input }) => ({
    clashes: clashesOf(await gatherPlaceRequest(input)),
  }));

/**
 * Files and folders to the clipboard as themselves, for Copy and Cut wherever
 * the app offers them (`copy-files.ts`).
 */
const copyToClipboard = base
  .errors({ NOT_FOUND: { message: "File not found" } })
  .input(
    z.object({
      /** Files' Cut: a paste there moves them while they are what was last copied. */
      isCut: z.boolean().optional(),
      /**
       * What to call a single file the app keeps under a name of its own, such
       * as an older version. It may be a dotfile's: it is the file's own name,
       * not one a person is giving it.
       */
      name: z
        .string()
        .refine((name) => isUsableName(name.replace(/^\./, "")))
        .optional(),
      paths: PickedPathsSchema,
    }),
  )
  .handler(async ({ errors, input }) => {
    let { paths } = input;
    const [first] = paths;
    try {
      await Promise.all(paths.map((at) => fs.lstat(at)));
      if (input.name !== undefined && first !== undefined) {
        paths = [await copyUnderName(first, input.name)];
      }
    } catch (error) {
      throw errors.NOT_FOUND({ cause: error });
    }
    await copyFilesToClipboard(paths, { isCut: input.isCut === true });
  });

/**
 * A copy of a file under `name`, for the clipboard, which pastes a file by the
 * name it has on disk. Each is in a temporary folder of its own, since what an
 * earlier one was pasted into may still be reading it.
 */
async function copyUnderName(file: string, name: string) {
  const temp = app.getPath("temp");
  await removeOldCopies(temp);
  const folder = await fs.mkdtemp(path.join(temp, COPIED_VERSION_PREFIX));
  const named = path.join(folder, name);
  await fs.copyFile(file, named, fs.constants.COPYFILE_FICLONE);
  return named;
}

/**
 * Deletes the copies `copyUnderName` made more than a day ago. One that can't
 * be deleted, as one open in another app on Windows, waits for a later copy.
 */
async function removeOldCopies(temp: string) {
  // oxlint-disable-next-line studio/no-read-error-as-missing -- a cleanup: old copies it can't list stay
  const names = await fs.readdir(temp).catch(() => []);
  await Promise.allSettled(
    names
      .filter((name) => name.startsWith(COPIED_VERSION_PREFIX))
      .map(async (name) => {
        const folder = path.join(temp, name);
        const { mtimeMs } = await fs.lstat(folder);
        if (Date.now() - mtimeMs > COPIED_VERSION_KEPT_MS) {
          await fs.rm(folder, { force: true, recursive: true });
        }
      }),
  );
}

/** A text file's text to the clipboard, for Copy Text. */
const copyText = base
  .errors({
    NOT_TEXT: { message: "Not a text file" },
    TOO_LARGE: { message: "The file is too large to copy as text" },
  })
  .input(z.object({ path: HostPathSchema }))
  .handler(async ({ errors, input }) => {
    if (await isTooLargeToReadWhole(input.path)) {
      throw errors.TOO_LARGE();
    }
    await downloadToRead(input.path);
    const bytes = await fs.readFile(input.path);
    if (await isBinaryFile(bytes)) {
      throw errors.NOT_TEXT();
    }
    await clipboard.writeText(textToShow(bytes));
  });

/**
 * The files on the clipboard, every one of them, for a paste. The Mac's are
 * read through the bridge, since the Finder's Copy puts each on an item of
 * its own and Electron reads only the first; elsewhere this has none to give,
 * and the page reads the paste's own files instead. A file's size and type
 * go with it for the message box, which attaches it by its path. `isCut`
 * says they are what Files' Cut put there.
 */
const clipboardFiles = base
  .output(
    z.object({
      isCut: z.boolean(),
      files: z.array(
        z.object({
          isFolder: z.boolean(),
          mimeType: z.string(),
          path: z.string(),
          size: z.number(),
        }),
      ),
    }),
  )
  .handler(async () => {
    const paths = (await pasteboardFiles()) ?? [];
    const files = await Promise.all(
      paths.map(async (at) => {
        const stats = await fs.stat(at).catch(() => undefined);
        return {
          isFolder: stats?.isDirectory() ?? false,
          mimeType: getMimeType(at),
          path: at,
          size: stats?.size ?? 0,
        };
      }),
    );
    // The Mac has no Cut of files to look for.
    const isCut = process.platform !== "darwin" && (await isCutOnClipboard());
    return { files, isCut };
  });

/**
 * The files of the drag in the air, for a page to draw them by name while
 * they are held over it, before a drop hands it their paths. Null off the
 * Mac and in a build without the bridge, where the page has only their count.
 */
const dragged = base
  .output(
    z.object({
      files: z
        .array(z.object({ isFolder: z.boolean(), path: z.string() }))
        .nullable(),
    }),
  )
  .handler(async () => {
    const paths = await dragFiles();
    if (paths === undefined) {
      return { files: null };
    }
    const files = await Promise.all(
      paths.map(async (at) => ({
        isFolder: await fs.stat(at).then(
          (stats) => stats.isDirectory(),
          () => false,
        ),
        path: at,
      })),
    );
    return { files };
  });

/** Whether the clipboard holds files a paste would copy in, for the menu's Paste. */
const clipboardHasFiles = base
  .output(z.object({ hasFiles: z.boolean() }))
  .handler(async () => {
    const paths = await pasteboardFiles();
    if (paths !== undefined) {
      return { hasFiles: paths.length > 0 };
    }
    const [item] = await clipboard.read();
    if (!item?.types.includes("text/uri-list")) {
      return { hasFiles: false };
    }
    const uris = await (await item.getType("text/uri-list")).text();
    return {
      hasFiles: uris.split(/\r?\n/).some((uri) => uri.startsWith("file:")),
    };
  });

/**
 * Edit > Paste in the window that asked, for a menu's Paste: whatever holds
 * the keyboard there gets the paste the keys would have given it.
 */
const paste = base.handler(({ context }) => {
  webContents.fromId(context.webContentsId)?.paste();
});

/**
 * Puts a file an editor was given (a picture, a PDF) into the folder of the
 * file it is editing, so the file can name it by a relative path: a file
 * already in that folder or below it is answered as it is, one from anywhere
 * else is copied in, and bytes with no file behind them (a pasted screenshot)
 * are written. A name already taken is numbered beside it, as a second paste
 * of a screenshot is.
 */
const addFile = base
  .errors({
    CANNOT_WRITE: { message: "That folder cannot be written to" },
    ...PROTECTION_ERRORS,
  })
  .input(
    z.union([
      z.object({ folder: HostPathSchema, from: HostPathSchema }),
      z.object({
        /** The bytes, base64. */
        content: z.string(),
        folder: HostPathSchema,
        name: z.string().refine(isUsableName),
      }),
    ]),
  )
  .output(z.object({ path: z.string() }))
  .handler(async ({ errors, input }) => {
    const folder = path.resolve(input.folder);
    if ("from" in input) {
      const inside = path.relative(folder, input.from);
      if (!inside.startsWith("..") && !path.isAbsolute(inside)) {
        return { path: input.from };
      }
    }
    const name = "from" in input ? path.basename(input.from) : input.name;
    const extension = path.extname(name);
    const stem = path.basename(name, extension);
    const added = await writeOrBlock(folder, async () => {
      const made = await freePath(
        folder,
        (n) => (n === 1 ? stem : `${stem} ${n.toString()}`),
        extension,
      );
      await ("from" in input
        ? fs.copyFile(input.from, made, fs.constants.COPYFILE_EXCL)
        : fs.writeFile(made, Buffer.from(input.content, "base64"), {
            flag: "wx",
          }));
      return made;
    });
    if (!added.ok) {
      if ("blocked" in added) {
        throw errors.WINDOWS_PROTECTION({ data: added.blocked });
      }
      throw errors.CANNOT_WRITE({
        message: added.error instanceof Error ? added.error.message : undefined,
      });
    }
    return { path: added.value };
  });

/**
 * Which of `paths` name nothing on this computer. With `onItsWayIsThere`,
 * for an editor marking the links to them, a path a cloud service syncs is
 * not missing while the service may still bring its file (`presenceOf`);
 * without it, a path is missing whenever nothing is at it.
 */
const missing = base
  .input(
    z.object({
      onItsWayIsThere: z.boolean().optional(),
      paths: z.array(HostPathSchema).max(1000),
    }),
  )
  .output(z.object({ missing: z.array(z.string()) }))
  .handler(async ({ input }) => {
    const gone = await Promise.all(
      input.paths.map((at) =>
        input.onItsWayIsThere === true
          ? presenceOf(at).then(
              (presence) => presence.kind === "gone",
              () => true,
            )
          : exists(at).then((there) => !there),
      ),
    );
    return { missing: input.paths.filter((_, index) => gone[index]) };
  });

/**
 * Whether the system marks a file as downloaded from the internet
 * (`isFromInternet`), or nothing is there yet, for a page a link named while
 * nothing was there, which is drawn only once it is there unmarked.
 */
const downloadMark = base
  .input(z.object({ path: HostPathSchema }))
  .output(z.object({ mark: z.enum(["marked", "missing", "unmarked"]) }))
  .handler(async ({ input }) => ({
    mark: !(await exists(input.path))
      ? "missing"
      : (await isFromInternet(input.path))
        ? "marked"
        : "unmarked",
  }));

const trash = base
  .errors({
    CANNOT_TRASH: { message: "That could not be moved to the trash" },
    ...PROTECTED_ERRORS,
  })
  .input(z.object({ path: HostPathSchema }))
  .output(
    z.object({
      /** The journal entry that takes it back, when there is one. */
      journalId: z.string().nullable(),
    }),
  )
  .handler(async ({ errors, input }) => {
    const kept = await keptInPlace(input.path);
    if (kept) {
      throw errors.PROTECTED({ message: kept });
    }
    try {
      return {
        journalId: await withHostWatchesClosed(input.path, () =>
          trashJournaled(input.path),
        ),
      };
    } catch (error) {
      throw errors.CANNOT_TRASH({
        message: error instanceof Error ? error.message : undefined,
      });
    }
  });

/**
 * A project's primary folder as Delete Project judges it (`judgeProjectFolder`):
 * Files' rule, and `Projects/` besides, which Files lets the person change
 * but is where every new project's folder is suggested.
 */
async function judgedProjectFolder(projectId: string) {
  return judgeProjectFolder(projectId, {
    isFolder: (at) =>
      fs.stat(at).then(
        (stats) => stats.isDirectory(),
        () => false,
      ),
    keptInPlace: async (at) =>
      (await keptInPlace(at)) ??
      (instrumentFolderOf(pathKey(at), {
        os: OS,
        workspace: pathKey(getWorkspaceFolder()),
      }) === undefined
        ? undefined
        : "Instrument suggests new projects’ folders here, so it stays where it is."),
    key: pathKey,
    projects: await againOnNextRun(() =>
      hostClient().internal.chats.listProjects(),
    ),
  });
}

/** The folder Delete Project may move to the Trash with a project, or null where it offers none. */
const projectFolderToTrash = base
  .input(z.object({ projectId: z.string() }))
  .output(z.object({ folder: z.string() }).nullable())
  .handler(async ({ input }) => {
    const judged = await judgedProjectFolder(input.projectId);
    return "folder" in judged ? { folder: judged.folder } : null;
  });

/**
 * Moves a project's primary folder to the Trash for Delete Project, judged
 * again here whatever the sheet offered. The journal entry stays off Files'
 * ⌘Z, and only the toast's Undo, holding its id, puts it back.
 */
const trashProjectFolder = base
  .errors({
    CANNOT_TRASH: { message: "That could not be moved to the trash" },
    ...PROTECTED_ERRORS,
  })
  .input(z.object({ projectId: z.string() }))
  .output(z.object({ journalId: z.string().nullable() }))
  .handler(async ({ errors, input }) => {
    const judged = await judgedProjectFolder(input.projectId);
    if ("refused" in judged) {
      throw errors.PROTECTED({ message: judged.refused });
    }
    // The project's chats may have been deleted just before, with a turn or a
    // server of theirs still at work in the folder.
    await againOnNextRun(() =>
      hostClient().internal.chats.deletedChatsStopped(),
    );
    try {
      return {
        journalId: await withHostWatchesClosed(judged.folder, () =>
          trashJournaled(judged.folder, { onlyById: true }),
        ),
      };
    } catch (error) {
      throw errors.CANNOT_TRASH({
        message: error instanceof Error ? error.message : undefined,
      });
    }
  });

/**
 * Carries along everything kept by the path of what a route here just
 * renamed or moved, or put back: what main keeps and the tabs, but for the
 * Files tab it was done in (`followMove`), and the permissions, which are
 * waited for (`followInPermissions`), so no chat finds a folder its rule
 * closed open once the route has answered.
 */
async function followMoves(moves: readonly PathMove[], exceptTab?: string) {
  const permissions = followInPermissions(moves);
  followMove(moves, { exceptTab });
  await permissions;
}

/** Writes an action to the journal, by the identity of what it left at `at`. */
async function record(
  at: string,
  entry: (identity: Identity) => NewJournalEntry,
) {
  const identity = await identityOf(at);
  if (identity) {
    fileJournal.record(entry(identity));
  }
}

/**
 * Takes back the newest action in the journal: a rename, a duplicate, a
 * copy, a move, a new folder, or a move to the Trash. One that cannot be taken back safely is
 * refused with the reason. While the person can still clear the way
 * (something has taken its name, a new folder has been filled) it stays in
 * the journal, so nothing older is undone out of order behind it; one that
 * can never be taken back is dropped once it has said why, so the next undo
 * reaches the action before it. A move to the Trash already put back by hand
 * is dropped quietly, and the action before it is taken back instead.
 *
 * `journalId` takes back that one entry instead, as the Undo on the toast an
 * action raised does: it is about those items whatever was done since, and
 * the same checks keep it from touching anything that has changed.
 */
const undo = base
  .errors({
    CANNOT_UNDO: {
      /** The files and folders the action was about. */
      data: z.object({ paths: z.array(z.string()) }),
      message: "That cannot be undone",
    },
    NOTHING_TO_UNDO: { message: "There is nothing to undo" },
  })
  .input(z.object({ journalId: z.string().optional() }).optional())
  .output(
    z.object({
      kind: z.enum([
        "copy",
        "duplicate",
        "move",
        "new-folder",
        "rename",
        "trash",
      ]),
      /** Whether what was put back is a folder. */
      isFolder: z.boolean(),
      /** The entry taken back, so whatever offered to undo it can go. */
      journalId: z.string(),
      /** Where the thing is now, for whatever was put back rather than removed. */
      path: z.string().nullable(),
    }),
  )
  .handler(async ({ errors, input }) => {
    // Each pass drops an entry, so this ends when the journal does.
    for (;;) {
      const entry =
        input?.journalId === undefined
          ? fileJournal.latest()
          : fileJournal.byId(input.journalId);
      if (!entry) {
        throw errors.NOTHING_TO_UNDO();
      }
      const data = {
        paths: entry.kind === "trash" ? [entry.from] : takenAwayByUndo(entry),
      };
      // What became one of the folders kept in place since, by a move or a
      // rename into its name, stays there: the app may be using it now.
      for (const at of takenAwayByUndo(entry)) {
        const kept = await keptInPlace(at);
        if (kept) {
          fileJournal.remove(entry.id);
          throw errors.CANNOT_UNDO({ data, message: kept });
        }
      }
      try {
        const undoing = () =>
          undoEntry(entry, {
            leftovers: placingLeftovers,
            rename: (from, to) =>
              withHostWatchesClosed(from, () => renameExclusive(from, to)),
            trash: async (at) => {
              await withHostWatchesClosed(at, () => trashAndLocate(at));
            },
          });
        const undone = await (entry.kind === "rename"
          ? withHostWatchesClosed(entry.to, undoing)
          : undoing());
        fileJournal.remove(entry.id);
        if (undone.already && input?.journalId === undefined) {
          continue;
        }
        for (const action of undoneActions(entry, undone, {
          isFolder: undone.path !== null && (await isFolderAt(undone.path)),
        })) {
          recordPersonAction(action);
        }
        if (entry.kind === "rename") {
          await followMoves([{ from: entry.to, to: entry.from }]);
        } else if (entry.kind === "move") {
          await followMoves(
            entry.moved.map(({ from, to }) => ({ from: to, to: from })),
          );
        }
        const isFolder =
          undone.path !== null &&
          (await fs.lstat(undone.path).then(
            (stats) => stats.isDirectory(),
            () => false,
          ));
        return {
          isFolder,
          journalId: entry.id,
          kind: entry.kind,
          path: undone.path,
        };
      } catch (error) {
        // A refusal is the undo's answer (the file changed since, say); any
        // other failure is a fault worth seeing, though the person is told
        // the same thing either way.
        if (!(error instanceof UndoRefusedError)) {
          captureServerException(error);
        } else if (error.permanent) {
          fileJournal.remove(entry.id);
        } else if (error.cause !== undefined) {
          logger.warn("Undo stopped partway", error.cause);
        }
        throw errors.CANNOT_UNDO({
          data,
          message:
            error instanceof UndoRefusedError
              ? error.message
              : entry.kind === "trash"
                ? trashedNotBack(entry)
                : undefined,
        });
      }
    }
  });

/** A short fingerprint of a file's text, so a writer can say which version it edited. */
function versionOf(text: string) {
  return createHash("sha1").update(text).digest("hex").slice(0, 16);
}

/** A file's bytes, read once it is here: one kept in the cloud waits its turn to download (`downloadToRead`). */
async function readWhole(filePath: string) {
  await downloadToRead(filePath);
  return fs.readFile(filePath);
}

/**
 * Writes a file whole or not at all: into a new file beside it, then renamed
 * over it, so a crash or a full disk mid-write leaves the old text rather
 * than half of the new. The file keeps its permissions and what
 * {@link copyFinderDetails} copies, and a link is written through to the file
 * it points at.
 */
async function writeWhole(filePath: string, content: Uint8Array) {
  const target = await fs.realpath(filePath).catch(() => filePath);
  const mode = await fs.stat(target).then(
    (stats) => stats.mode & 0o7777,
    () => null,
  );
  const staging = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${randomUUID().slice(0, 8)}.tmp`,
  );
  try {
    await fs.writeFile(staging, content);
    if (mode !== null) {
      // Before the permissions, which may not let it be written.
      await copyFinderDetails(target, staging);
      await fs.chmod(staging, mode);
    }
    const [replaced, by] = await Promise.all([target, staging].map(fileIdAt));
    if (replaced && by) {
      rememberReplaced(replaced, by);
    }
    await fs.rename(staging, target);
    if (replaced && by) {
      fileJournal.followSave(replaced, by);
    }
  } catch (error) {
    await fs.rm(staging, { force: true });
    throw error;
  }
}

/**
 * Each file's writes in turn, keyed by the file a link resolves to, so two
 * editors holding the same version cannot both pass the check before either
 * lands: the second sees the first's text and gets it back to merge. This
 * orders the app's own writers only; anything else writing the file can
 * still slip in between.
 */
const writeChains = new Map<string, Promise<unknown>>();

async function oneWriterAt<T>(filePath: string, work: () => Promise<T>) {
  const key = await fs.realpath(filePath).catch(() => path.resolve(filePath));
  const run = (writeChains.get(key) ?? Promise.resolve()).then(work, work);
  const settled = run.catch(() => {
    // The caller hears the failure through `run`; the next write still goes.
  });
  writeChains.set(key, settled);
  void settled.then(() => {
    if (writeChains.get(key) === settled) {
      writeChains.delete(key);
    }
  });
  return run;
}

/**
 * The person's own edit to a text file they have open, written only when the
 * file on disk is still the version the editor started from. When the agent
 * (or anything else) wrote in between, nothing is written and the current text
 * comes back, so the editor can merge it and try again. A file moved since is
 * written where it is now (`pathToWrite`). The app's own data is not written
 * (`isClosed`).
 */
const write = base
  .errors({
    CANNOT_WRITE: { message: "That file cannot be written to" },
    FORBIDDEN: { message: "This file is protected" },
    UNSAVEABLE_ENCODING: {
      message: "Instrument can’t save files in this text format",
    },
  })
  .input(
    z.object({
      baseVersion: z.string().optional(),
      content: z.string(),
      path: HostPathSchema,
    }),
  )
  .output(
    z.discriminatedUnion("ok", [
      z.object({ ok: z.literal(true), version: z.string() }),
      z.object({
        content: z.string(),
        ok: z.literal(false),
        version: z.string(),
      }),
    ]),
  )
  .handler(async ({ errors, input }) => {
    const filePath =
      input.baseVersion === undefined
        ? await followAliases(input.path)
        : await pathToWrite(input.path);
    if (await isClosed(input.path, filePath)) {
      throw errors.FORBIDDEN();
    }
    try {
      return await oneWriterAt(filePath, async () => {
        await downloadToRead(filePath);
        // A write with no version to check creates the file when it is not
        // there; one with a version needs the file it edited.
        const bytes =
          input.baseVersion === undefined
            ? await fs.readFile(filePath).catch(() => null)
            : await fs.readFile(filePath);
        // The text goes back in the file's own encoding, and a file in one
        // the app only reads (`decodeFileText`) is not written at all.
        const disk = bytes ? decodeFileText(bytes) : null;
        const encoding = disk?.encoding ?? "utf-8";
        if ((disk && !disk.saveable) || !isSaveableEncoding(encoding)) {
          throw errors.UNSAVEABLE_ENCODING();
        }
        if (input.baseVersion !== undefined && disk !== null) {
          const diskVersion = versionOf(disk.text);
          if (diskVersion !== input.baseVersion) {
            return {
              content: disk.text,
              ok: false as const,
              version: diskVersion,
            };
          }
        }
        await writeWhole(filePath, encodeFileText(input.content, encoding));
        return { ok: true as const, version: versionOf(input.content) };
      });
    } catch (error) {
      if (error instanceof ORPCError && error.code === "UNSAVEABLE_ENCODING") {
        throw error;
      }
      throw errors.CANNOT_WRITE({
        message: error instanceof Error ? error.message : undefined,
      });
    }
  });

/**
 * Where an edit to a file someone has open is written: the file at its path,
 * or where it is now when it has moved since it was opened, so what was typed
 * as it moved goes with it.
 */
async function pathToWrite(asked: string): Promise<string> {
  const filePath = await followAliases(asked);
  return (await whereFileMoved(filePath)) ?? filePath;
}

/**
 * Where a file a viewer has open went, once nothing is at its path, for its
 * tab to follow it (`whereFileMoved`), or null when it can't be found. The
 * app's own data is never named (`isClosed`).
 */
const movedTo = base
  .input(z.object({ path: HostPathSchema }))
  .output(z.string().nullable())
  .handler(async ({ input }) => {
    const moved = await whereFileMoved(await followAliases(input.path));
    return moved === undefined || (await isClosed(moved, moved)) ? null : moved;
  });

/**
 * A short fingerprint of a file's bytes, for an editor of a binary file to say
 * which version it read. The window takes the same digest of the bytes it
 * fetched (`bytesVersion` in `bytes-version.ts`).
 */
function bytesVersionOf(bytes: Uint8Array) {
  return createHash("sha1").update(bytes).digest("hex").slice(0, 16);
}

/**
 * The version of a binary file on disk now, for an editor watching it to
 * tell its own saves from someone else's writes. The app's own data is not
 * read (`isClosed`).
 */
const bytesVersion = base
  .errors({
    FILE_NOT_FOUND: { message: "This file was moved or deleted." },
    FORBIDDEN: { message: "This file is protected" },
  })
  .input(z.object({ path: HostPathSchema }))
  .output(z.string())
  .handler(async ({ errors, input }) => {
    const filePath = await followAliases(input.path);
    if (await isClosed(input.path, filePath)) {
      throw errors.FORBIDDEN();
    }
    const bytes = await readWhole(filePath).catch((error: unknown) => {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        throw errors.FILE_NOT_FOUND();
      }
      throw error;
    });
    return bytesVersionOf(bytes);
  });

/**
 * The person's edit to a binary file they have open, written whole, and only
 * when the file on disk is still the version the editor read: when anything
 * wrote in between, nothing is written and the version on disk comes back.
 * A file moved since is written where it is now (`pathToWrite`). The app's
 * own data is not written (`isClosed`).
 */
const writeBytes = base
  .errors({
    CANNOT_WRITE: { message: "That file cannot be written to" },
    FORBIDDEN: { message: "This file is protected" },
  })
  .input(
    z.object({
      baseVersion: z.string(),
      data: z.instanceof(Blob),
      path: HostPathSchema,
    }),
  )
  .output(
    z.discriminatedUnion("ok", [
      z.object({ ok: z.literal(true), version: z.string() }),
      z.object({ ok: z.literal(false), version: z.string() }),
    ]),
  )
  .handler(async ({ errors, input }) => {
    const filePath = await pathToWrite(input.path);
    if (await isClosed(input.path, filePath)) {
      throw errors.FORBIDDEN();
    }
    const bytes = new Uint8Array(await input.data.arrayBuffer());
    try {
      return await oneWriterAt(filePath, async () => {
        const disk = bytesVersionOf(await readWhole(filePath));
        if (disk !== input.baseVersion) {
          return { ok: false as const, version: disk };
        }
        await writeWhole(filePath, bytes);
        return { ok: true as const, version: bytesVersionOf(bytes) };
      });
    } catch (error) {
      throw errors.CANNOT_WRITE({
        message: error instanceof Error ? error.message : undefined,
      });
    }
  });

/** What the person did to a file and has not saved, to open it with (`unsaved-edits.ts`). */
const unsavedEdits = base
  .errors({ FORBIDDEN: { message: "This file is protected" } })
  .input(z.object({ path: HostPathSchema, version: z.string() }))
  .output(
    z.object({ baseVersion: z.string(), data: z.instanceof(Blob) }).nullable(),
  )
  .handler(async ({ errors, input }) => {
    if (await isClosed(input.path, await followAliases(input.path))) {
      throw errors.FORBIDDEN();
    }
    const kept = await readUnsavedEdits(input);
    return kept && { ...kept, data: new Blob([kept.data]) };
  });

/** Keeps a file as the person has edited it, until they save or discard it. */
const keepUnsavedEdits = base
  .input(
    z.object({
      baseVersion: z.string(),
      data: z.instanceof(Blob),
      path: HostPathSchema,
    }),
  )
  .handler(async ({ input }) => {
    await writeUnsavedEdits({
      ...input,
      data: new Uint8Array(await input.data.arrayBuffer()),
    });
  });

const dropUnsavedEdits = base
  .input(z.object({ path: HostPathSchema }))
  .handler(async ({ input }) => {
    await removeUnsavedEdits(input.path);
  });

/**
 * A text file's contents and version, for an editor that will write it back.
 * A file in an encoding the app only reads (`decodeFileText`) comes back with
 * `saveable` false, so the editor opens it read only: `write` refuses it. One
 * past `MAX_WHOLE_READ_BYTES` is refused before it is read. The app's own data
 * is not read (`isClosed`).
 */
const read = base
  .errors({
    FILE_NOT_FOUND: { message: "This file was moved or deleted." },
    FORBIDDEN: { message: "This file is protected" },
    TOO_LARGE: { message: "This file is too large to open here" },
  })
  .input(z.object({ path: HostPathSchema }))
  .output(
    z.object({
      content: z.string(),
      saveable: z.boolean(),
      version: z.string(),
    }),
  )
  .handler(async ({ errors, input }) => {
    const filePath = await followAliases(input.path);
    if (await isClosed(input.path, filePath)) {
      throw errors.FORBIDDEN();
    }
    if (await isTooLargeToReadWhole(filePath)) {
      throw errors.TOO_LARGE();
    }
    const bytes = await readWhole(filePath).catch((error: unknown) => {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        throw errors.FILE_NOT_FOUND();
      }
      throw error;
    });
    const { saveable, text } = decodeFileText(bytes);
    return { content: text, saveable, version: versionOf(text) };
  });

/**
 * A video's storyboard for the player's timeline previews, made now if it
 * has none (`video-storyboard.ts`), or null where it gets none. The player
 * asks once the person points at the video or it has played a while; going
 * away cancels the ask, and the run with it once nobody else is waiting. The
 * sheet itself is read through the file channel's `?storyboard`.
 */
const storyboard = base
  .input(z.object({ path: HostPathSchema }))
  .output(StoryboardSchema.nullable())
  .handler(async ({ input, signal }) => {
    const filePath = await followAliases(input.path);
    // A video kept by name only would be downloaded whole to draw it.
    if (
      (await isClosed(input.path, filePath)) ||
      (await isDatalessAsync(filePath))
    ) {
      return null;
    }
    return videoStoryboard(filePath, videoStoryboardDeps(), signal);
  });

const DrawingPictureSchema = z.object({
  /** SHA-256 of the drawing's JSON, in hex. */
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  theme: z.enum(["dark", "light"]),
});

/**
 * An `.excalidraw` drawing's SVG as the renderer last exported it in this
 * theme (`drawing-pictures.ts`), or null where it has not been.
 */
const drawingPicture = base
  .input(DrawingPictureSchema)
  .output(z.string().nullable())
  .handler(({ input }) =>
    keptDrawingPicture(input.digest, input.theme, drawingPictureDeps()),
  );

/**
 * Keeps the SVG the renderer exported for a drawing, for {@link drawingPicture}.
 * One bigger than a quarter of the pictures' disk budget, a drawing full of
 * pasted photos, is exported again each time instead.
 */
const keepDrawingPictureRoute = base
  .input(DrawingPictureSchema.extend({ svg: z.string().max(16 * 1024 * 1024) }))
  .handler(({ input }) =>
    keepDrawingPicture(
      input.digest,
      input.theme,
      input.svg,
      drawingPictureDeps(),
    ),
  );

/**
 * Whether a file opened as a video has a picture, read before the viewer
 * picks a player for it (`media-probe.ts`), or null where it could not be
 * read, which the viewer takes as its extension says.
 */
const probeMediaRoute = base
  .input(z.object({ path: HostPathSchema }))
  .output(
    z
      .object({
        durationSeconds: z.number().optional(),
        height: z.number().optional(),
        picture: z.boolean(),
        width: z.number().optional(),
      })
      .nullable(),
  )
  .handler(async ({ input, signal }) => {
    const filePath = await followAliases(input.path);
    // A file kept by name only would be downloaded, the whole of a video,
    // to read its length and shape.
    if (
      (await isClosed(input.path, filePath)) ||
      (await isDatalessAsync(filePath))
    ) {
      return null;
    }
    return probeMedia(filePath, signal).catch(() => null);
  });

/**
 * Keeps a small picture of a picture file the viewer has just shown, where a
 * tab and a list show only kept ones (`keepOpenedPicture`), and says whether
 * there is one to show.
 */
const keepOpenedPictureRoute = base
  .input(z.object({ path: HostPathSchema }))
  .output(z.boolean())
  .handler(async ({ input }) =>
    (await isClosed(input.path, await followAliases(input.path)))
      ? false
      : keepOpenedPicture(input.path),
  );

/**
 * Where the picture a Markdown file links as `src` (a path, decoded) is on
 * this computer, looked for as Obsidian would when the file is in a vault
 * (`vault-images.ts`). Only the path: the window reads the picture through
 * the computer-file channel, as any other.
 */
const findImageRoute = base
  .input(z.object({ file: HostPathSchema, src: z.string().min(1) }))
  .output(z.object({ path: z.string() }))
  .handler(async ({ input }) => ({ path: await findImage(input) }));

/**
 * The file a link in the Markdown file at `file` names, found in its
 * Obsidian vault as Obsidian finds a note a wikilink names (`findLinked`).
 */
const findLinkedRoute = base
  .input(z.object({ file: HostPathSchema, src: z.string().min(1) }))
  .output(z.object({ path: z.string() }))
  .handler(async ({ input }) => ({ path: await findLinked(input) }));

/**
 * Downloads a file a cloud service keeps here by name only, so it is on this
 * computer by the time its tab comes up (`cloud-download.ts`). Whether it
 * downloaded.
 */
const downloadFromCloudRoute = base
  .input(
    z.object({
      /** Whether someone opened it, which downloads a file past the cap too (`downloadOpened`). */
      opened: z.boolean().optional(),
      path: HostPathSchema,
    }),
  )
  .output(z.boolean())
  .handler(async ({ input }) => {
    const filePath = await followAliases(input.path);
    if (await isClosed(input.path, filePath)) {
      return false;
    }
    return input.opened === true
      ? downloadOpened(filePath)
      : downloadFromCloud(filePath);
  });

/**
 * Where a file a named cloud service syncs that is not on this computer yet
 * stands, and the service (`icloud-file.ts`), or null for one that is here
 * or outside such a folder.
 */
const iCloudFileStateRoute = base
  .input(z.object({ path: HostPathSchema }))
  .output(
    z
      .object({
        service: CloudServiceSchema.exclude(["other"]),
        state: z.enum(["downloading", "in-cloud", "offline", "waiting"]),
      })
      .nullable(),
  )
  .handler(async ({ input }) => {
    const filePath = await followAliases(input.path);
    if (await isClosed(input.path, filePath)) {
      return null;
    }
    return (await iCloudFileState(filePath)) ?? null;
  });

/**
 * A picture's size in pixels from the head of its file (`picture-size.ts`),
 * or null for a kind not read that way, which the window measures itself.
 */
const pictureSizeRoute = base
  .input(
    z.object({
      path: HostPathSchema,
      /**
       * Unread here: the address the window reads the file at, which
       * changes when the file does, so a changed file is asked about again.
       */
      version: z.string().optional(),
    }),
  )
  .output(z.object({ height: z.number(), width: z.number() }).nullable())
  .handler(async ({ input }) => {
    const filePath = await followAliases(input.path);
    if (await isClosed(input.path, filePath)) {
      return null;
    }
    return pictureSize(filePath);
  });

/**
 * How many bytes a folder's files come to, or null where it cannot be read.
 * Runs for as long as the card asking is on the folder: the query going away
 * aborts the walk.
 */
const folderSizeRoute = base
  .input(z.object({ path: HostPathSchema }))
  .output(z.object({ bytes: z.number(), complete: z.boolean() }).nullable())
  .handler(async ({ input, signal }) => {
    const folderPath = await followAliases(input.path);
    if (await isClosed(input.path, folderPath)) {
      return null;
    }
    return folderSize(folderPath, { signal });
  });

const WalkedEntrySchema = z.object({
  createdAt: z.number(),
  folder: z.string(),
  isFolder: z.boolean(),
  modifiedAt: z.number(),
  name: z.string(),
  package: z.literal(true).optional(),
  path: z.string(),
  size: z.number().optional(),
});

/** The guarded folders the person let a Files search into, on this computer. */
const searchedFolders = () => getMachineState().get("searchedFolders") ?? [];

/**
 * Lets searches from above into the folder macOS guards that `folder` is or
 * is in, on this computer, once the app has read `folder`: macOS allowed it.
 */
function keepFolderRead(folder: string, home: string) {
  const guarded = noteFolderRead({ folder, home });
  if (guarded !== undefined && !searchedFolders().includes(guarded)) {
    getMachineState().set("searchedFolders", [...searchedFolders(), guarded]);
  }
}

/** A folder a Files tab listed, which searches from above it then go into. */
const folderListedRoute = base
  .input(z.object({ path: HostPathSchema }))
  .handler(async ({ input }) => {
    const [folder, home] = await Promise.all([
      followAliases(input.path).then((followed) =>
        fs.realpath(followed).catch(() => followed),
      ),
      fs.realpath(os.homedir()).catch(() => os.homedir()),
    ]);
    keepFolderRead(folder, home);
  });

/**
 * What a search of a folder finds by name and kind (`matchWalked`), from
 * everything under it walked once for the search `walkId` (`walkForSearch`),
 * going into the guarded folders the person let it into; null where the
 * folder cannot be read. `asks` are the folders it stepped over that the
 * person can let it into, `steppedOver` says it left out any folder, which
 * Spotlight then fills in, and `walkId` is the search's own.
 */
const searchFolderRoute = base
  .input(
    z.object({
      kinds: z
        .object({ extensions: z.array(z.string()), folders: z.boolean() })
        .optional(),
      path: HostPathSchema,
      query: z.string(),
      walkId: z.string().min(1),
    }),
  )
  .output(
    z
      .object({
        asks: z.array(
          z.object({
            name: z.string(),
            path: z.string(),
            refused: z.literal(true).optional(),
            searchIn: z.literal(true).optional(),
          }),
        ),
        matches: z.array(WalkedEntrySchema),
        steppedOver: z.boolean(),
        walkId: z.string(),
      })
      .nullable(),
  )
  .handler(async ({ input }) => {
    const folderPath = await followAliases(input.path);
    if (await isClosed(input.path, folderPath)) {
      return null;
    }
    const [root, home] = await Promise.all([
      fs.realpath(folderPath).catch(() => folderPath),
      fs.realpath(os.homedir()).catch(() => os.homedir()),
    ]);
    const known = folderAnswers(searchedFolders());
    const top = `${root.replace(/[\\/]+$/, "")}${path.sep}`;
    const walked = await walkForSearch({
      also: [...known].flatMap(([folder, answer]) =>
        answer === "allowed" && folder.startsWith(top) ? [folder] : [],
      ),
      root,
      walkId: input.walkId,
    });
    if (!walked) {
      return null;
    }
    // A walk stalled on macOS's prompt for a guarded folder listed nothing.
    if (walked.entries.length > 0) {
      keepFolderRead(root, home);
    }
    // Looking a folder up never raises macOS's prompt; listing it would.
    const asks = folderAsks({
      home,
      known,
      notSearched: walked.notSearched,
      root,
    });
    const present = await Promise.all(
      asks.map((ask) =>
        fs.stat(ask.path).then(
          (stats) => stats.isDirectory(),
          () => false,
        ),
      ),
    );
    return {
      asks: asks.filter((_, at) => present[at]),
      matches: matchWalked(walked, {
        kinds: input.kinds,
        query: input.query,
      }),
      steppedOver: walked.notSearched.length > 0,
      walkId: input.walkId,
    };
  });

/**
 * Opens a folder a search stepped over, which on a Mac is when macOS asks
 * the person about it, once. Allowed, searches from above it go into it from
 * then on, on this computer.
 */
const askFolderRoute = base
  .input(z.object({ path: HostPathSchema }))
  .output(z.enum(["allowed", "refused"]))
  .handler(async ({ input }) => {
    const answer = await askFolder(input.path);
    const kept = searchedFolders().filter((folder) => folder !== input.path);
    getMachineState().set(
      "searchedFolders",
      answer === "allowed" ? [...kept, input.path] : kept,
    );
    return answer;
  });

/**
 * What Spotlight finds by name in the folders a search of a folder stepped
 * over, shaped as `walkFolder` lists them: on a Mac, only from the folders
 * macOS lets this app read, and nothing anywhere else.
 */
const spotlightMatchesRoute = base
  .input(z.object({ path: HostPathSchema, word: z.string().min(1) }))
  .output(z.array(WalkedEntrySchema))
  .handler(async ({ input }) => {
    if (process.platform !== "darwin") {
      return [];
    }
    const folderPath = await followAliases(input.path);
    if (await isClosed(input.path, folderPath)) {
      return [];
    }
    const [root, home] = await Promise.all([
      fs.realpath(folderPath).catch(() => folderPath),
      fs.realpath(os.homedir()).catch(() => os.homedir()),
    ]);
    return spotlightMatches(root, input.word, folderWalkSkips({ home }));
  });

/**
 * How many items a folder has directly in it, without the system's clutter,
 * or null where it cannot be read: one read of the folder, cheap enough for
 * every folder card a reply draws.
 */
const folderItemCountRoute = base
  .input(z.object({ path: HostPathSchema }))
  .output(z.number().nullable())
  .handler(async ({ input }) => {
    const folderPath = await followAliases(input.path);
    if (await isClosed(input.path, folderPath)) {
      return null;
    }
    return folderItemCount(folderPath);
  });

/**
 * Whether a file is the app's own data, which the person's views keep closed:
 * the editors read and write through here what the viewers read through the
 * file channel, which refuses it by the same rule (`refused-files.ts`), by
 * the path asked for and by where its aliases lead.
 */
async function isClosed(asked: string, filePath: string): Promise<boolean> {
  return isRefusedByName(asked) || (await isRefusedFile(filePath));
}

/**
 * A text file's path with every Finder alias on it followed, so an editor
 * opened on an alias reads and writes the file it leads to, the way the
 * computer-file channel serves it.
 */
function followAliases(hostPath: string): Promise<string> {
  return resolveThroughAliases(hostPath, resolveAlias);
}

/**
 * Unpacks a zip beside itself with the app's 7-Zip, as a double-click in the
 * Finder does (`extract-archive.ts`): says where it expects to land as it
 * starts, and what it made once that is whole. Asked again while it runs, it
 * follows the same extraction. It ends as `canceled` when the person stops
 * it, and as `encrypted` for a password-protected zip, since the app asks
 * for no password.
 */
const extract = base
  .errors({
    EXTRACT_FAILED: {
      data: z.object({ detail: z.string() }),
      message: "The archive couldn’t be read.",
    },
  })
  .input(z.object({ path: HostPathSchema }))
  .output(
    eventIterator(
      z.discriminatedUnion("state", [
        z.object({
          destination: z.string(),
          isFolder: z.boolean(),
          state: z.literal("started"),
        }),
        z.object({
          isFolder: z.boolean(),
          path: z.string(),
          state: z.literal("done"),
        }),
        z.object({ state: z.literal("canceled") }),
        z.object({ state: z.literal("encrypted") }),
      ]),
    ),
  )
  .handler(async function* ({ errors, input }) {
    try {
      const job = await startExtraction(input.path);
      yield {
        destination: job.destination,
        isFolder: job.isFolder,
        state: "started" as const,
      };
      const made = await job.done;
      yield {
        isFolder: (await fs.lstat(made)).isDirectory(),
        path: made,
        state: "done" as const,
      };
    } catch (error) {
      const code =
        error instanceof Error && "code" in error ? error.code : undefined;
      // A password-protected zip, which the app asks no password for, and
      // one the person stopped, are no failures.
      if (code === "ENCRYPTED" || code === "CANCELED") {
        yield {
          state: code === "ENCRYPTED" ? "encrypted" : "canceled",
        } as const;
        return;
      }
      const said = error instanceof Error ? error.message : String(error);
      throw errors.EXTRACT_FAILED({
        data: { detail: said },
        message: extractFailureSaid(said),
      });
    }
  });

/** An extractor's own complaint, in words for the person whose zip it is. */
function extractFailureSaid(said: string) {
  if (/no space left|ENOSPC|not enough space/i.test(said)) {
    return "There isn’t enough space on the disk.";
  }
  if (
    /permission denied|operation not permitted|EACCES|EPERM|access is denied/i.test(
      said,
    )
  ) {
    return "Instrument can’t write to this folder.";
  }
  return undefined;
}

/** Stops extracting a zip, deleting what it had unpacked so far. */
const cancelExtract = base
  .input(z.object({ path: HostPathSchema }))
  .handler(({ input }) => {
    cancelExtraction(input.path);
  });

const live = {
  /** The zips being extracted now, each with where it is expected to land and how far it has got, again as each moves on. */
  extractions: base.handler(async function* ({ signal }) {
    let wake: (() => void) | undefined;
    let changed = true;
    const stop = onExtractionsChange(() => {
      changed = true;
      wake?.();
    });
    const onAbort = () => wake?.();
    signal?.addEventListener("abort", onAbort);
    try {
      while (!signal?.aborted) {
        if (changed) {
          changed = false;
          yield runningExtractions();
          continue;
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = undefined;
      }
    } finally {
      stop();
      signal?.removeEventListener("abort", onAbort);
    }
  }),
  /** The cloud downloads under way whose progress the system says, each with how much is here, again as each moves on. */
  cloudDownloads: base.handler(async function* ({ signal }) {
    let wake: (() => void) | undefined;
    let changed = true;
    const stop = onCloudDownloadsChange(() => {
      changed = true;
      wake?.();
    });
    const onAbort = () => wake?.();
    signal?.addEventListener("abort", onAbort);
    try {
      while (!signal?.aborted) {
        if (changed) {
          changed = false;
          yield cloudDownloads();
          continue;
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = undefined;
      }
    } finally {
      stop();
      signal?.removeEventListener("abort", onAbort);
    }
  }),
  /** One file on this computer, watched while something is looking at it: when it was last written, or null while it is not there. */
  info: base
    .input(
      z.object({
        /** How often to look, for a viewer that wants changes sooner than the default second; floored at 200 ms. */
        intervalMs: z.number().optional(),
        path: HostPathSchema,
      }),
    )
    .output(eventIterator(z.object({ modifiedAt: z.number() }).nullable()))
    .handler(async function* ({ input, signal }) {
      yield* watchHostFile({
        ...(input.intervalMs === undefined
          ? {}
          : { intervalMs: Math.max(200, input.intervalMs) }),
        path: await followAliases(input.path),
        signal,
      });
    }),
};

/**
 * Lets the programs Windows' ransomware protection blocked, and the app
 * itself, through it, behind Windows' own prompt for an administrator's yes.
 * Of the programs the window names, only the app's own are let through.
 */
const allowThroughProtection = base
  .input(z.object({ programs: z.array(z.string()) }))
  .output(z.object({ outcome: z.enum(["allowed", "canceled", "failed"]) }))
  .handler(async ({ input }) => ({
    outcome:
      process.platform === "win32"
        ? await allowProgramsThroughProtection([
            ...new Set([
              ...input.programs.filter((program) =>
                isOurProgram(program, { runtimeDir: getRuntimeDir() }),
              ),
              process.execPath,
            ]),
          ])
        : "failed",
  }));

export const files = {
  addFile,
  allowThroughProtection,
  cancelExtract,
  clashes,
  clipboardFiles,
  clipboardHasFiles,
  copyInto,
  copyText,
  copyToClipboard,
  downloadMark,
  dragged,
  drawingPicture,
  duplicate,
  extract,
  live,
  missing,
  moveInto,
  newFolder,
  paste,
  read,
  rename,
  showInTrash,
  downloadFromCloud: downloadFromCloudRoute,
  iCloudFileState: iCloudFileStateRoute,
  findImage: findImageRoute,
  findLinked: findLinkedRoute,
  folderItemCount: folderItemCountRoute,
  folderListed: folderListedRoute,
  folderSize: folderSizeRoute,
  keepDrawingPicture: keepDrawingPictureRoute,
  pictureSize: pictureSizeRoute,
  keepOpenedPicture: keepOpenedPictureRoute,
  probeMedia: probeMediaRoute,
  projectFolderToTrash,
  storyboard,
  trash,
  trashProjectFolder,
  undo,
  askFolder: askFolderRoute,
  searchFolder: searchFolderRoute,
  spotlightMatches: spotlightMatchesRoute,
  bytesVersion,
  dropUnsavedEdits,
  keepUnsavedEdits,
  movedTo,
  unsavedEdits,
  write,
  writeBytes,
};
