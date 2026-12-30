import { type Dirent, type Stats } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

import { type MountedFolder } from "../../schemas/mounted-folder";
import { type ChatId } from "../../schemas/chat-id";
import { getMimeType } from "../get-mime-type";
import { canonicalizeThroughMissing } from "../host-path";
import { pathIsWithin } from "../path-is-within";
import { type ReadRefusal, readRefusalOf } from "../read-refusal";
import { compareEntries } from "./computer-entry-order";
import { type HostFiles } from "../host-files";
import { cloudFileChecksHere, fileChecks } from "../workspace-files";
import { effectiveFolderAccess, shellPath } from "../workspace-fs-layout";
import { finderEntriesOf, resolveThroughAliases } from "./finder-entries";
import { type FinderEntry } from "../../schemas/finder-entry";
import { macosGuardedRoot } from "../permissions/macos";
import { folderReach } from "./folder-reach";
import { hiddenEntryNames } from "./hidden-entries";
import {
  type ICloudAppFolders,
  iCloudAppFolders,
  iCloudDrivePath,
  resolveICloudPath,
} from "./icloud-drive";

/**
 * How many entries one listing carries. A folder past this keeps the ones
 * modified last (`newestOf`). The listing runs on the thread every chat runs
 * on (the workspace's host process in the app), when a folder opens and
 * again when something is added to it or taken out of it
 * (`liveComputerFolder`), so this bounds how long each of those reads holds
 * the event loop: about 30 ms at 10,000 entries, 400 ms at 50,000.
 */
const MAX_ENTRIES = 10_000;

/** How many entries a folder past the cap stats at once while it finds its newest. */
const STAT_BATCH = 1000;

const ComputerEntrySchema = z.object({
  createdAt: z.number().optional(),
  /**
   * The name as the system's file manager shows it, where that differs from
   * `name`: the Finder leaves `.app` off an app, and any extension a person
   * chose to hide.
   */
  displayName: z.string().optional(),
  /**
   * Whether the system hides this entry. Absent means it does not, and for a
   * name with a leading dot it is always absent: the name says it, and the
   * browser is the one holding the switch.
   */
  hidden: z.boolean().optional(),
  /**
   * A file a cloud service keeps on this computer by name only, its contents
   * downloaded when something reads it: told by its flag, never by reading
   * it, so a listing never downloads anything.
   */
  inCloud: z.literal(true).optional(),
  /**
   * A file, or a folder the system shows and opens as one item (a package:
   * an app, a Photos library), which is listed as a file with `package` set.
   */
  kind: z.enum(["file", "folder"]),
  mimeType: z.string().optional(),
  modifiedAt: z.number().optional(),
  name: z.string(),
  /**
   * A folder the system treats as one item. Listed as a file, since that is
   * how it is opened, and drawn by the system's icon for it.
   */
  package: z.literal(true).optional(),
  /** The host path. */
  path: z.string(),
  size: z.number().optional(),
  /** What the system calls this kind of item, where the name cannot say: "Application". */
  typeName: z.string().optional(),
});
export type ComputerEntry = z.output<typeof ComputerEntrySchema>;

/**
 * How the chat reaches a folder of the computer, when one of the
 * folders granted to it covers that folder. Absent means the agent cannot
 * read it or hand it to a task until the user allows it.
 */
const ComputerAccessSchema = z.object({
  access: z.enum(["read-only", "read-write"]),
  /** The path the agent knows this folder by, in the shell's spelling. */
  shellPath: z.string(),
  /** The host path of the granted folder this one is in. */
  root: z.string(),
});
type ComputerAccess = z.output<typeof ComputerAccessSchema>;

/**
 * A file named by its path rather than met in a folder, with whether the
 * agent can reach it. A listing answers that once for the folder it lists;
 * these files come from all over, so each carries its own answer.
 */
export const ComputerFileEntrySchema = ComputerEntrySchema.extend({
  access: ComputerAccessSchema.optional(),
});
export type ComputerFileEntry = z.output<typeof ComputerFileEntrySchema>;

const ComputerListingSchema = z.object({
  access: ComputerAccessSchema.optional(),
  /**
   * At the top of iCloud Drive, that macOS kept this app from the app folders
   * shown there (Pages, Shortcuts): iCloud Drive's own folders open without
   * it, and the apps' take the iCloud Drive permission.
   */
  appFoldersLocked: z.literal(true).optional(),
  /** The path as a person writes it, the home folder as `~`. */
  display: z.string(),
  entries: ComputerEntrySchema.array(),
  kind: z.literal("listing"),
  /** The host path listed, `~` expanded. */
  path: z.string(),
  /** How many entries the folder has, `entries` past the cap or not. */
  total: z.number(),
  /** That the folder is past the cap, and `entries` its newest. */
  truncated: z.boolean(),
});
export type ComputerListing = z.output<typeof ComputerListingSchema>;

/**
 * A folder this app does not list, and who refused: the operating system
 * (`ReadRefusal`), since only a refusal by the Mac's privacy controls is one
 * the person can undo from here, or the app itself, for its own data.
 */
const ComputerRefusalSchema = z.object({
  /** The path as a person writes it, the home folder as `~`. */
  display: z.string(),
  kind: z.literal("refused"),
  /**
   * The folder is a package (a Photos library), which the system's folder
   * panel cannot pick, so the only way in is the app it belongs to.
   */
  package: z.literal(true).optional(),
  /** The host path asked for, `~` expanded. */
  path: z.string(),
  /**
   * `app` is the app's own data (`isRefusedFile` of `fileChecks`), which it
   * keeps closed whatever the system allows; the rest are the system's.
   */
  reason: z.enum(["account", "app", "system"]) satisfies z.ZodType<
    "app" | ReadRefusal
  >,
  /**
   * The folder above the one asked for that refused, and with it everything
   * under it whether it is there or not: one whose permissions keep the
   * account from passing through it, or the folder macOS guards (Documents)
   * when macOS refuses it as well. Absent when the folder asked for is the
   * one that refused.
   */
  refusedBy: z.string().optional(),
});
export type ComputerRefusal = z.output<typeof ComputerRefusalSchema>;

/** A folder as a read of it answered: its entries, or a refusal. */
export const ComputerFolderSchema = z.discriminatedUnion("kind", [
  ComputerListingSchema,
  ComputerRefusalSchema,
]);
export type ComputerFolder = z.output<typeof ComputerFolderSchema>;

/**
 * One step of a folder's live listing (`liveComputerFolder`): the whole
 * folder, then what changed in it. A patch names entries by path, so it lands
 * right on any listing of the folder (`applyFolderPatch`).
 */
export const ComputerFolderEventSchema = z.discriminatedUnion("kind", [
  z.object({ folder: ComputerFolderSchema, kind: z.literal("snapshot") }),
  z.object({
    /** The listing's own fields as they now stand. */
    head: ComputerListingSchema.omit({ entries: true }),
    kind: z.literal("patch"),
    /** The paths of the entries gone. */
    removed: z.string().array(),
    /** The entries new to the listing, or changed, whole. */
    upserts: ComputerEntrySchema.array(),
  }),
]);
export type ComputerFolderEvent = z.output<typeof ComputerFolderEventSchema>;

/** A folder the chat reaches as a host root, with how the agent reaches what is under it. */
export interface FolderRoot {
  /**
   * The access the grant carries. What a folder under the root gets is judged
   * for that folder: the home folder is read-only as a whole, since the
   * workspace lives inside it, while its Desktop takes the grant in full.
   */
  grant: MountedFolder.Access;
  /** The folder's path in the shell's spelling. */
  shellRoot: string;
  root: string;
}

/**
 * The deepest granted folder a host path sits in, and the path the agent
 * reaches it by through that grant. The walk from the root down is in the
 * host's own separators, and the path it becomes is in the shell's.
 */
export function accessIn(
  roots: FolderRoot[],
  hostPath: string,
): ComputerAccess | undefined {
  let best: undefined | { at: string; folder: FolderRoot; root: string };
  const spellings = withLongSpelling(hostPath);
  for (const folder of roots) {
    for (const root of withLongSpelling(folder.root)) {
      const at = spellings.find((spelled) => pathIsWithin(spelled, root));
      if (
        at !== undefined &&
        (best === undefined || root.length > best.root.length)
      ) {
        best = { at, folder, root };
      }
    }
  }
  if (!best) {
    return undefined;
  }
  const { at, folder, root } = best;
  const rest = path.relative(root, at).split(path.sep).join("/");
  return {
    access: effectiveFolderAccess({ access: folder.grant, path: hostPath }),
    shellPath: rest === "" ? folder.shellRoot : `${folder.shellRoot}/${rest}`,
    root: folder.root,
  };
}

/**
 * A path as given and, where it may hold a Windows short name (`SAMANT~1`),
 * where it really is, with its long names. Any other is not looked up, since
 * a folder on a drive that does not answer would hold up the whole list.
 */
function withLongSpelling(hostPath: string): string[] {
  const real =
    process.platform === "win32" && hostPath.includes("~")
      ? canonicalizeThroughMissing(hostPath)
      : null;
  return real === null || real === hostPath ? [hostPath] : [hostPath, real];
}

/**
 * One folder of the computer: files and subfolders, folders first. Read as the
 * app's own user, which is what the person browsing is; whether the agent may
 * read it is a separate question, answered by `access`. The app's own data is
 * the exception: a folder of it is refused, and an entry of it left out, as
 * the viewers' file channel refuses its files.
 *
 * Dotfiles are listed. Whether they are *shown* is the browser's to decide,
 * because it is the browser that offers the switch: answering it here would mean
 * a round trip per flip, and a folder whose children are already in hand would
 * come back half-loaded under the new answer.
 */
export async function listComputerFolder(options: {
  files: FinderReads;
  path: string;
  chatId: ChatId;
  maxEntries?: number;
}): Promise<ComputerFolder> {
  return (await readComputerFolder(options)).folder;
}

/**
 * What the system says of a folder's entries beside their stats, kept from a
 * read of the folder so one entry can be described again on its own
 * (`describeNamedEntries`) without asking the Finder about every other.
 */
export interface FolderNotes {
  finder: ReadonlyMap<string, FinderEntry>;
  hiddenNames: ReadonlySet<string>;
}

const NO_NOTES: FolderNotes = { finder: new Map(), hiddenNames: new Set() };

/** What the Finder is asked of a folder: its entries, and where an alias among them leads. */
export type FinderReads = Pick<HostFiles, "finderEntries" | "resolveAlias">;

/** A folder as `listComputerFolder` answers it, with the notes its read took. */
export async function readComputerFolder({
  files,
  path: input,
  chatId,
  maxEntries = MAX_ENTRIES,
}: {
  files: FinderReads;
  path: string;
  chatId: ChatId;
  maxEntries?: number;
}): Promise<{ folder: ComputerFolder; notes: FolderNotes }> {
  const asked = await resolveICloudPath(expandHomePath(input), exists);
  const hostPath = await resolveThroughAliases(asked, files.resolveAlias);
  if ((await isAppData(asked)) || (await isAppData(hostPath))) {
    return {
      folder: {
        display: displayHostPath(hostPath),
        kind: "refused",
        path: hostPath,
        reason: "app",
      },
      notes: NO_NOTES,
    };
  }
  let dirents: Dirent[];
  let hiddenNames: ReadonlySet<string>;
  let finder: ReadonlyMap<string, FinderEntry>;
  try {
    [dirents, hiddenNames, finder] = await Promise.all([
      fs.readdir(hostPath, { withFileTypes: true }),
      hiddenEntryNames(hostPath),
      finderEntriesOf(files, hostPath),
    ]);
  } catch (error) {
    const reason = readRefusalOf(error);
    if (reason === undefined) {
      throw error;
    }
    const isPackage = (
      await finderEntriesOf(files, path.dirname(hostPath))
    ).get(path.basename(hostPath).normalize("NFC"))?.package;
    const refusedBy =
      reason === "account"
        ? await shutFolderAbove(hostPath)
        : await guardedFolderAbove(hostPath);
    return {
      folder: {
        display: displayHostPath(hostPath),
        kind: "refused",
        ...(isPackage ? { package: true } : {}),
        path: hostPath,
        reason,
        ...(refusedBy === undefined ? {} : { refusedBy }),
      },
      notes: NO_NOTES,
    };
  }
  const truncated = dirents.length > maxEntries;
  const kept = truncated
    ? await newestOf(hostPath, dirents, maxEntries)
    : dirents;
  const entries = await Promise.all(
    kept.map((entry) =>
      describeEntry(files, hostPath, entry.name, { finder, hiddenNames }),
    ),
  );
  const appFolders =
    process.platform === "darwin" && hostPath === iCloudDrivePath()
      ? await iCloudAppFolders()
      : undefined;
  if (appFolders) {
    entries.push(
      ...(await iCloudAppEntries(
        files,
        appFolders,
        new Set(dirents.map((d) => d.name)),
      )),
    );
  }
  entries.sort(compareEntries);
  const refused = await Promise.all(
    entries.map((entry) => isAppData(entry.path)),
  );

  return {
    folder: {
      access: await computerAccess(chatId, hostPath),
      ...(appFolders?.access === "refused" ? { appFoldersLocked: true } : {}),
      display: displayHostPath(hostPath),
      entries: entries.filter((_entry, index) => !refused[index]),
      kind: "listing",
      path: hostPath,
      total: dirents.length,
      truncated,
    },
    notes: { finder, hiddenNames },
  };
}

/**
 * Entries of a folder already read, described again by name with the notes
 * of that read, so a file written to or touched costs a stat rather than a
 * read of its whole folder. Nothing for a name no longer there. A name new
 * to the folder has no notes yet and is read with its folder instead.
 */
export async function describeNamedEntries(
  files: FinderReads,
  hostPath: string,
  names: readonly string[],
  notes: FolderNotes,
): Promise<(ComputerEntry | undefined)[]> {
  return Promise.all(
    names.map(async (name) => {
      try {
        await fs.lstat(path.join(hostPath, name));
      } catch {
        return undefined;
      }
      return describeEntry(files, hostPath, name, notes);
    }),
  );
}

/**
 * The `count` entries of a folder modified last. A folder past the cap keeps
 * its newest whatever order the browser shows, since what a person looks for
 * in a folder that large (screenshots, downloads) is what came in lately, and
 * one rule keeps every reader of the folder agreeing on what is in it. Read
 * a batch at a time, so a large folder does not settle tens of thousands of
 * reads on the workspace's thread in one turn of the event loop.
 */
async function newestOf(
  folder: string,
  dirents: readonly Dirent[],
  count: number,
): Promise<Dirent[]> {
  const modifiedAt: number[] = [];
  for (let at = 0; at < dirents.length; at += STAT_BATCH) {
    modifiedAt.push(
      ...(await Promise.all(
        dirents.slice(at, at + STAT_BATCH).map((entry) =>
          fs.lstat(path.join(folder, entry.name)).then(
            (stats) => stats.mtimeMs,
            () => 0,
          ),
        ),
      )),
    );
  }
  return dirents
    .map((entry, index) => ({ entry, modifiedAt: modifiedAt[index] ?? 0 }))
    .toSorted((a, b) => b.modifiedAt - a.modifiedAt)
    .slice(0, count)
    .map(({ entry }) => entry);
}

/**
 * The app folders iCloud Drive shows beside its own, each by its app's name
 * and at the folder it really is, so whatever is opened from one is opened
 * where it lives. A name iCloud Drive itself holds keeps that name.
 */
async function iCloudAppEntries(
  files: FinderReads,
  { folders }: ICloudAppFolders,
  taken: ReadonlySet<string>,
): Promise<ComputerEntry[]> {
  return Promise.all(
    folders
      .filter((folder) => !taken.has(folder.name))
      .map(async (folder) => ({
        ...(await describeEntry(
          files,
          path.dirname(folder.path),
          path.basename(folder.path),
          NO_NOTES,
        )),
        name: folder.name,
      })),
  );
}

/**
 * Files of the computer by host path, each as the browser shows it and with
 * whether the chat `chatId` can reach it, in the order asked. A path that is
 * no longer there, is no longer a file, or is the app's own data is left
 * out: the caller keeps a list of paths from all over (what the user
 * opened), and a row that opens nothing is worse than a shorter list.
 */
export async function describeComputerFiles({
  paths,
  chatId,
}: {
  paths: readonly string[];
  chatId: ChatId;
}): Promise<ComputerFileEntry[]> {
  const { roots } = await chatView(chatId);
  const described = await Promise.all(
    paths.map(async (hostPath) => {
      const entry = await describeFile(hostPath);
      if (!entry || (await isAppData(entry.path))) {
        return;
      }
      const access = accessIn(roots, entry.path);
      return access === undefined ? entry : { ...entry, access };
    }),
  );
  return described.filter((entry) => entry !== undefined);
}

/**
 * The grant that covers a host path, if any: the deepest granted folder it is
 * in, and the path the agent reaches it by through that grant.
 */
async function computerAccess(
  chatId: ChatId,
  hostPath: string,
): Promise<ComputerAccess | undefined> {
  const { roots } = await chatView(chatId);
  return accessIn(roots, hostPath);
}

/**
 * One entry of a folder, with what the Finder shows about it. A symlink is
 * what it points at; one that leads nowhere is left as a bare name. A package
 * is a file, by the Finder's name and kind for it.
 */
async function describeEntry(
  files: FinderReads,
  folder: string,
  name: string,
  notes: FolderNotes,
): Promise<ComputerEntry> {
  const entryPath = path.join(folder, name);
  const hidden = notes.hiddenNames.has(name);
  const finder = notes.finder.get(name.normalize("NFC"));
  const isHidden =
    hidden || (finder?.hidden && !name.startsWith(".")) ? { hidden: true } : {};
  const extensionAt = name.lastIndexOf(".");
  const displayName =
    finder?.hidesExtension && extensionAt > 0
      ? { displayName: name.slice(0, extensionAt) }
      : {};
  // An alias is what it leads to, as a symbolic link is, while the entry
  // stays the alias: renaming or throwing it away is of the alias.
  const target = finder?.alias
    ? await resolveThroughAliases(entryPath, files.resolveAlias)
    : entryPath;
  let stats;
  try {
    stats = await fs.stat(target);
  } catch {
    return { ...isHidden, kind: "file", name, path: entryPath };
  }
  if (stats.isDirectory() && finder?.package) {
    // No size: a package's is its folder's, which says nothing of what is in it.
    return {
      ...isHidden,
      ...displayName,
      createdAt: stats.birthtimeMs,
      kind: "file",
      modifiedAt: stats.mtimeMs,
      name,
      package: true,
      path: entryPath,
      ...(finder.kind === undefined ? {} : { typeName: finder.kind }),
    };
  }
  if (stats.isDirectory()) {
    return {
      ...isHidden,
      createdAt: stats.birthtimeMs,
      kind: "folder",
      modifiedAt: stats.mtimeMs,
      name,
      path: entryPath,
    };
  }
  return {
    ...isHidden,
    ...displayName,
    createdAt: stats.birthtimeMs,
    kind: "file",
    ...inCloudOf(target, stats),
    mimeType: getMimeType(target === entryPath ? name : path.basename(target)),
    modifiedAt: stats.mtimeMs,
    name,
    path: entryPath,
    size: stats.size,
  };
}

/** One file as the browser shows it; nothing when it is no longer there, or is no longer a file. */
async function describeFile(
  hostPath: string,
): Promise<ComputerEntry | undefined> {
  let stats;
  try {
    stats = await fs.stat(hostPath);
  } catch {
    return undefined;
  }
  if (!stats.isFile()) {
    return undefined;
  }
  const name = path.basename(hostPath);
  return {
    createdAt: stats.birthtimeMs,
    ...inCloudOf(hostPath, stats),
    kind: "file",
    mimeType: getMimeType(name),
    modifiedAt: stats.mtimeMs,
    name,
    path: hostPath,
    size: stats.size,
  };
}

/** `inCloud` for a file whose stats were just read (`cloudFileChecksHere`). */
function inCloudOf(file: string, stats: Stats): { inCloud?: true } {
  return cloudFileChecksHere().isDataless(file, stats) ? { inCloud: true } : {};
}

/**
 * A host path the way a person writes it: the home folder as `~`.
 *
 * Only where a person would. `~` is how a Mac and a Linux desktop spell the
 * home folder; on Windows it is a name nobody has seen a folder go by, so a
 * path there is written out as it is.
 */
function displayHostPath(hostPath: string): string {
  if (process.platform === "win32") {
    return hostPath;
  }
  const home = os.homedir();
  if (hostPath === home) {
    return "~";
  }
  return hostPath.startsWith(`${home}/`)
    ? `~${hostPath.slice(home.length)}`
    : hostPath;
}

/** `~` and `~/x` as the home folder; anything else must already be absolute. */
function expandHomePath(input: string): string {
  const trimmed = input.trim();
  if (trimmed === "~" || trimmed.startsWith("~/")) {
    return path.join(os.homedir(), trimmed.slice(1));
  }
  if (!path.isAbsolute(trimmed)) {
    throw new Error(`Not a path on this computer: ${input}`);
  }
  return path.resolve(trimmed);
}

/** Whether a path is the app's own data, which the person's views keep closed. */
async function isAppData(hostPath: string): Promise<boolean> {
  return (await fileChecks().isRefusedFile?.(hostPath)) ?? false;
}

async function exists(hostPath: string) {
  try {
    await fs.lstat(hostPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * The folder macOS guards above a path it refused (Documents, for a chat's
 * folder in a workspace kept there), when macOS refuses that folder too: the
 * refusal is the guarded folder's, and opening that one is what lets the
 * app read the path again. Undefined where the guarded folder is the path
 * itself, or is open and only the path is shut.
 */
async function guardedFolderAbove(
  hostPath: string,
): Promise<string | undefined> {
  const guarded = macosGuardedRoot(hostPath);
  if (guarded === undefined || guarded === hostPath) {
    return undefined;
  }
  try {
    await (await fs.opendir(guarded)).close();
    return undefined;
  } catch (error) {
    return readRefusalOf(error) === "system" ? guarded : undefined;
  }
}

/**
 * The first folder from the top down that the account may not pass through
 * on the way to a path, or undefined when it reaches the path and only the
 * path itself is shut.
 */
async function shutFolderAbove(hostPath: string): Promise<string | undefined> {
  const { root } = path.parse(hostPath);
  const names = path.relative(root, hostPath).split(path.sep).filter(Boolean);
  let at = root;
  for (const name of names.slice(0, -1)) {
    at = path.join(at, name);
    try {
      await fs.access(at, fs.constants.X_OK);
    } catch (error) {
      return readRefusalOf(error) === undefined ? undefined : at;
    }
  }
  return undefined;
}

/**
 * What a chat can reach outside its own folder, each resolved to a host
 * root with the grant it carries, which is what a folder's access is judged
 * from: the folders `folderReach` answers.
 */
async function chatView(chatId: ChatId): Promise<{ roots: FolderRoot[] }> {
  return {
    roots: Object.values(await folderReach(chatId)).map((folder) => ({
      grant: folder.access,
      shellRoot: shellPath(folder.path),
      root: path.resolve(folder.path),
    })),
  };
}
