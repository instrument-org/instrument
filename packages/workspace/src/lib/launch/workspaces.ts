import {
  APP_FLAVOR,
  type AppFlavor,
  PRIVATE_FOLDER_NAME,
  SETTINGS_FILE_NAME,
  WORKSPACE_MACHINE_ENTRIES,
} from "@instrument-org/shared";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ulid } from "ulid";
import { z } from "zod";

import { LEGACY_TASK_DB_FILE_NAME, TASKS_DIR_NAME } from "../../constants";
import { DeviceIdSchema } from "../../schemas/device-id";
import { appExecPath } from "../app-exec-path";
import {
  instrumentFolderInDocuments,
  instrumentFolderUnchosen,
} from "../chat/output-folder";
import { localRecordsLayout } from "../local-records/local-layout";
import { isDirectorySync } from "../move-entry";
import { rewriteStoredPaths } from "../rewrite-stored-paths";
import { copyUnreadable } from "../unreadable-copies";
import { windowsSystemProgram } from "../windows-system-program";
import { keptByNameOnly } from "../workspace-files";
import { DEVICE_FILE_NAME, workspaceLayout } from "../workspace-layout";
import { pathKey, pathWithin, samePath } from "./path-identity";

/**
 * Which workspace folder this process runs, out of the ones this machine knows.
 *
 * A workspace is a folder: the person's own work at the top level, and
 * everything the app keeps for it that travels with it under `.instrument/`
 * (its identity, its preferences, its chats, drafts and projects, laid out by
 * `workspaceLayout`). What is this computer's own about it (keys,
 * Chromium profiles, window state, folder rules) is in its machine folder,
 * `<userData>/machine/<local id>/`, named by the short id this machine's
 * registry gives it. The machine keeps a list of them in
 * `workspaces.json` at the root of userData, with the one to open next and
 * the id each one carries in its own `workspace.json`.
 *
 * Everything here is synchronous and never throws, because it runs in
 * `setup-environment.ts` before any store opens: a damaged registry has to
 * resolve to the default workspace rather than stop the app.
 */

export const DEFAULT_WORKSPACE_ID = "default";

/**
 * Where the default workspace starts, in userData, and stays until the
 * person picks a folder for it (`workspace-move.ts`).
 */
const DEFAULT_WORKSPACE_DIR_NAME = "workspace";

/** Where workspaces created after the default one are put. */
const WORKSPACES_DIR_NAME = "workspaces";

/**
 * Where this computer keeps each workspace's own data, one folder per local
 * id. Short, since a Chromium profile's deepest paths inside it come close to
 * Windows' 260 characters, and apart from `workspaces/`, which holds whole
 * workspaces made from developer settings.
 */
const MACHINE_DIR_NAME = "machine";

const REGISTRY_FILENAME = "workspaces.json";

/**
 * The file at the top of userData that keeps this install's device id
 * (`deviceId`) and the hash of the machine's id it was made on
 * (`hardwareId`), beside what the desktop app remembers about the computer
 * (its machine state, an electron-store of the same name).
 */
export const MACHINE_STATE_FILE_NAME = "machine-state.json";

/** How long a local id made from a name may be, since it names a folder. */
export const LOCAL_ID_LENGTH = 32;

const WORKSPACE_COLORS = [
  "gray",
  "red",
  "orange",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
] as const;

export const WorkspaceColorSchema = z.enum(WORKSPACE_COLORS);

/**
 * An id that names a folder: letters, digits, `-` and `_`, so one read from a
 * file can never point outside the folder it is joined to.
 */
const FolderSafeIdSchema = z.string().regex(/^[\dA-Za-z][\w-]{0,63}$/);

const WorkspaceIdSchema = FolderSafeIdSchema;

const WorkspaceCreatorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("person") }),
  z.object({ kind: z.literal("agent"), purpose: z.string() }),
]);

/**
 * The format this build keeps a workspace folder in
 * (`WorkspaceIdentity.formatVersion`). 1: what is this computer's own lives in
 * the workspace's machine folder. 2: every chat's conversation is in its
 * records, which a build that reads one only from its `chat.db` would show
 * as an empty chat.
 */
export const WORKSPACE_FORMAT_VERSION = 2;

/**
 * What a workspace says about itself, kept inside it so a copied or moved
 * workspace keeps its name. Loose, so a field a newer build added (on another
 * computer the workspace syncs to) goes back out as it came in when this
 * build rewrites the file.
 */
export const WorkspaceIdentitySchema = z.looseObject({
  color: WorkspaceColorSchema.catch("gray"),
  createdBy: WorkspaceCreatorSchema.catch({ kind: "person" }),
  /** Set once every chat in the workspace is on its records rather than a `chat.db`. */
  chatRecordsConverted: z.boolean().optional().catch(undefined),
  /**
   * Set once no chat in the workspace has a `settings.json` left, every one
   * carried to where this build keeps a chat's settings.
   */
  chatSettingsConverted: z.boolean().optional().catch(undefined),
  /**
   * The format the workspace folder is in. 1: what is this computer's own
   * (keys, browser profiles, window state, folder rules) lives in its
   * machine folder, not here. 2: each chat's conversation is in its records.
   */
  formatVersion: z.number().int().nonnegative().catch(0),
  /**
   * The workspace's own id, a ULID minted the first time a build that keeps
   * its machine data apart opens it, and the same on every computer it is
   * opened on. Each computer's registry records it beside the local id it
   * names that computer's folder for the workspace by.
   */
  id: WorkspaceIdSchema.optional().catch(undefined),
  /** How far a build that converted 2.0 beta and 1.x workspaces brought this one's folders. */
  layoutVersion: z.number().int().nonnegative().optional().catch(undefined),
  /** Set once such a build took in a 1.x `projects/` folder. */
  legacyProjectsMigrated: z.boolean().optional().catch(undefined),
  name: z.string().min(1).catch("Workspace"),
  /** How far such a build brought this workspace's settings. */
  settingsVersion: z.number().int().nonnegative().catch(0),
});

/**
 * What a new workspace says of its shape: every mark the builds that convert
 * 1.x and 2.0 beta workspaces (3.1.17 and before) set once they have, so one
 * that opens it finds nothing to convert. A workspace that was here before is
 * never given them ({@link isOldShape}).
 */
export const NEW_WORKSPACE_MARKS = {
  chatRecordsConverted: true,
  chatSettingsConverted: true,
  formatVersion: WORKSPACE_FORMAT_VERSION,
  layoutVersion: 10,
  legacyProjectsMigrated: true,
  settingsVersion: 2,
} as const;

/**
 * The layout every workspace was in by the format that puts chats on their
 * records ({@link WORKSPACE_FORMAT_VERSION}). One at this layout and below
 * that format is one a 2.0 build or later brought here, all but the chats it
 * could not read.
 */
const CURRENT_FOLDERS_LAYOUT_VERSION = 9;

/** What is left of a move in its old folder. */
const MoveLeftFields = {
  /**
   * Set once the move is made but for deleting the original records it
   * renamed aside in `from`, which each launch tries again.
   */
  leftAside: z.literal(true).optional().catch(undefined),
  /**
   * Set once a launch has found the disk `from` is on away: records still
   * whole there may have been used on another computer since.
   */
  waitedForDisk: z.literal(true).optional().catch(undefined),
  /**
   * Set once the person picked the workspace's folder themselves after the
   * move (`entryPlacedAt`): the originals the move renamed aside in `from`
   * may be newer than what is in that folder (a copy restored from a backup,
   * say), so they are never deleted.
   */
  keepsAsides: z.literal(true).optional().catch(undefined),
};

const RegistryEntrySchema = z.object({
  /** This machine's short id for it, which also names its machine folder. */
  id: FolderSafeIdSchema,
  lastOpenedAt: z.number().optional(),
  path: z.string().min(1),
  /**
   * A move of its `.instrument/` the person asked for, from the folder it was
   * in when they asked to the one they picked, which the next launch makes
   * before anything opens it (`finishPendingMove`).
   */
  pendingMove: z
    .object({
      /**
       * What the copy this move made across volumes carries, written here
       * before the copy takes its place at the target, so a launch cut short
       * after that tells its own whole copy from a `.instrument` anything
       * else put there.
       */
      copyMark: z.string().min(1).optional().catch(undefined),
      /**
       * How many launches have started putting the records at the target
       * without finishing, counted before each starts, so a step that ends
       * the whole process is not taken up again forever.
       */
      copyAttempts: z.number().int().positive().optional().catch(undefined),
      /**
       * The moves before this one whose old folders still have files to bring,
       * each taken up in turn once this one is over, to wherever the workspace
       * is then.
       */
      earlier: z
        .array(z.object({ from: z.string().min(1), ...MoveLeftFields }))
        .optional()
        .catch(undefined),
      /**
       * How many launches the move has stopped in on an error the launch
       * lived through (a locked file, a full disk), so one that fails the
       * same way every time is not taken up again forever.
       */
      failures: z.number().int().positive().optional().catch(undefined),
      from: z.string().min(1),
      to: z.string().min(1),
      ...MoveLeftFields,
    })
    .optional()
    .catch(undefined),
  /** The id in the workspace's own `workspace.json`, once a build has settled one. */
  workspaceId: WorkspaceIdSchema.optional().catch(undefined),
});

const RegistrySchema = z.object({
  active: z.string().optional().catch(undefined),
  // Entry by entry, so one damaged entry drops itself rather than the list.
  workspaces: z
    .array(z.unknown())
    .catch([])
    .transform((entries) =>
      entries.flatMap((entry) => {
        const parsed = RegistryEntrySchema.safeParse(entry);
        return parsed.success ? [parsed.data] : [];
      }),
    ),
});

export interface ResolvedWorkspace {
  id: string;
  isDefault: boolean;
  path: string;
  /**
   * Set at launch (`INSTRUMENT_WORKSPACE`, or a test copy skipping setup),
   * for the life of the process. A pinned
   * process never moves `active`, which belongs to the person's own instance.
   */
  pinned: boolean;
}

/** The workspace this process runs, once its machine data is in place. */
export type OpenWorkspace = ResolvedWorkspace & {
  /** This computer's folder for it (`workspaceMachineDirOf`). */
  machineDir: string;
  /**
   * Its folder in `~/.instrument/work/`, which holds each chat's work
   * folder (`settleWorkFolders`).
   */
  workFoldersDir: string;
};
export type WorkspaceIdentity = z.output<typeof WorkspaceIdentitySchema>;
export type WorkspaceRegistry = z.output<typeof RegistrySchema>;

type RegistryEntry = z.output<typeof RegistryEntrySchema>;

export function createdWorkspacesDir(userDataDir: string): string {
  return path.join(userDataDir, WORKSPACES_DIR_NAME);
}

export function defaultWorkspacePath(userDataDir: string): string {
  return path.join(userDataDir, DEFAULT_WORKSPACE_DIR_NAME);
}

/**
 * Where finished work goes while the workspace is the app's own: the
 * flavor's Instrument folder in the home folder (`~/Instrument` for the app
 * people install), which macOS asks nothing about, so a first launch raises
 * no prompt over it.
 *
 * An install that already made the older folder in Documents keeps that one,
 * so its finished work does not end up split across two folders. Documents
 * is only looked in for a computer that has used the app before, since
 * looking there is the one thing a first launch must not do, and a refused
 * look reads as the folder not being there, which sends new work to the
 * home folder.
 */
export function unchosenOutputFolder(
  userDataDir: string,
  flavor: AppFlavor = APP_FLAVOR,
): string {
  const older = instrumentFolderInDocuments(flavor);
  return older !== undefined &&
    usedBefore(userDataDir) &&
    isDirectorySync(older)
    ? older
    : instrumentFolderUnchosen();
}

/**
 * Whether this computer has used the app before, by whether the workspace
 * the app keeps in its own data holds a chat, or a task 1.x left there.
 *
 * Not by its identity file: startup settles that before anything asks where
 * finished work goes, so on a first launch it is already there. A chat or a
 * task is made by a person rather than by starting up, so a workspace with
 * one has been used, and the folder in Documents, if there is one, is where
 * that use put its finished work. A 1.x task counts because the first launch
 * on a workspace 1.x left finds its tasks and no chat.
 */
function usedBefore(userDataDir: string): boolean {
  const workspacePath = defaultWorkspacePath(userDataDir);
  return (
    workspaceHasChats(workspacePath) ||
    hasLegacyTask(path.join(workspacePath, TASKS_DIR_NAME))
  );
}

/** A task 1.x left at the workspace's top level. */
export function hasLegacyTask(tasksDir: string): boolean {
  let tasks: string[];
  try {
    tasks = fs.readdirSync(tasksDir);
  } catch {
    // No tasks folder: a workspace 1.x never used.
    return false;
  }
  return tasks.some((task) => {
    const privateDir = path.join(tasksDir, task, PRIVATE_FOLDER_NAME);
    return (
      fs.existsSync(path.join(privateDir, SETTINGS_FILE_NAME)) ||
      fs.existsSync(path.join(privateDir, LEGACY_TASK_DB_FILE_NAME))
    );
  });
}

/**
 * How many chats a workspace this computer has opened has here: its local
 * copy's, in its machine folder, so the count never waits on a sync engine.
 * None for a folder this computer has not opened as a workspace.
 */
export function chatsOnThisComputer(
  userDataDir: string,
  workspacePath: string,
): number {
  const entry = readRegistry(userDataDir).workspaces.find((each) =>
    samePath(each.path, workspacePath),
  );
  if (!entry) {
    return 0;
  }
  try {
    return fs.readdirSync(
      localRecordsLayout(workspaceMachineDirOf(userDataDir, entry.id)).chatsDir,
    ).length;
  } catch {
    // Not opened by a build that keeps a local copy, or no chat yet.
    return 0;
  }
}

/**
 * Whether a workspace holds a chat, which a person made by using it. Read
 * in the workspace folder itself: only for the one the app keeps in its own
 * data, on this computer's disk.
 */
function workspaceHasChats(workspacePath: string): boolean {
  try {
    return fs.readdirSync(workspaceLayout(workspacePath).chatsDir).length > 0;
  } catch {
    // No workspace there yet, or none this account can read.
    return false;
  }
}

export function hasWorkspaceIdentity(workspacePath: string): boolean {
  return fs.existsSync(identityPath(workspacePath));
}

export function readRegistry(userDataDir: string): WorkspaceRegistry {
  return readRegistryFile(userDataDir).registry;
}

function identityPath(workspacePath: string) {
  return workspaceLayout(workspacePath).identityFile;
}

function identityFrom(raw: unknown): WorkspaceIdentity {
  const parsed = WorkspaceIdentitySchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : WorkspaceIdentitySchema.parse({});
}

/**
 * A workspace's identity for showing it: one that can't be read, for
 * whatever reason, reads as a new workspace's.
 */
export function readWorkspaceIdentity(
  workspacePath: string,
): WorkspaceIdentity {
  return identityFrom(readJson(identityPath(workspacePath)));
}

/**
 * A workspace's identity for changing it. Only a missing file reads as a new
 * workspace's: one that is there and can't be read (another program holding
 * it, a folder macOS refuses) throws, so what is written back is never a new
 * workspace's identity over the real one.
 */
function readWorkspaceIdentityToChange(
  workspacePath: string,
): WorkspaceIdentity {
  let text: string;
  try {
    text = fs.readFileSync(identityPath(workspacePath), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return identityFrom(undefined);
    }
    throw error;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    // Damaged rather than unreadable: the registry still has the workspace's
    // id, and what is left of the file is kept beside the one written over it.
    copyUnreadable(identityPath(workspacePath));
  }
  return identityFrom(raw);
}

/**
 * Whether the workspace is as 1.x or a 2.0 beta left it, as its
 * `workspace.json` says. This build converts none: it opens one without
 * touching what is in it, and leaves it unmarked, so a build that converts
 * them (3.1.17 and before) still does.
 */
export function isOldShape(workspacePath: string): boolean {
  const { formatVersion, layoutVersion = 0 } =
    readWorkspaceIdentity(workspacePath);
  return (
    formatVersion < WORKSPACE_FORMAT_VERSION &&
    layoutVersion < CURRENT_FOLDERS_LAYOUT_VERSION
  );
}

/**
 * Makes a folder that says nothing of its shape a workspace in this one: a
 * folder no build made a workspace of, or one whose `workspace.json` is
 * damaged. Not one that holds what 1.x or a 2.0 beta left
 * ({@link holdsOldShape}). Answers whether it did, and throws where the
 * folder cannot be read well enough to tell.
 */
export function markNewWorkspace({
  userDataDir,
  workspace,
}: {
  userDataDir: string;
  workspace: ResolvedWorkspace;
}): boolean {
  const hadIdentity = hasWorkspaceIdentity(workspace.path);
  const identity = readWorkspaceIdentityToChange(workspace.path);
  if (identity.formatVersion > 0 || holdsOldShape({ userDataDir, workspace })) {
    return false;
  }
  writeWorkspaceIdentity(workspace.path, {
    ...identity,
    ...NEW_WORKSPACE_MARKS,
    name:
      workspace.isDefault && pathWithin(workspace.path, userDataDir)
        ? "Default"
        : hadIdentity
          ? identity.name
          : path.basename(workspace.path),
  });
  return true;
}

/** Where 1.x and the 2.0 betas kept what this build keeps elsewhere, in a workspace's `.instrument/`. */
const OLD_DATA_ENTRIES: ReadonlySet<string> = new Set([
  ".layout-version",
  "1x-projects",
  "settings",
]);

/**
 * The folders they kept at the workspace's top level, under these exact
 * names: `Projects/` is the person's own, and a disk that reads names without
 * case answers to both.
 */
const OLD_TOP_LEVEL_FOLDERS: ReadonlySet<string> = new Set([
  "chats",
  "projects",
  "tasks",
]);

/** The database a chat's conversation was in, under each name it had. */
const OLD_CHAT_DATABASES: ReadonlySet<string> = new Set([
  "chat.db",
  "sessions.db",
  "task.db",
]);

/**
 * Whether a workspace that says nothing of its shape holds what 1.x or a 2.0
 * beta left. The top level counts only in the app's own data, where those
 * builds kept every workspace: in a folder the person picked it is theirs.
 */
function holdsOldShape({
  userDataDir,
  workspace,
}: {
  userDataDir: string;
  workspace: ResolvedWorkspace;
}): boolean {
  const { chatsDir, dataDir } = workspaceLayout(workspace.path);
  const inAppData = pathWithin(workspace.path, userDataDir);
  return (
    (inAppData &&
      (namesIn(workspace.path).some((name) =>
        OLD_TOP_LEVEL_FOLDERS.has(name),
      ) ||
        (workspace.isDefault &&
          fs.existsSync(rootSettingsPath(userDataDir))))) ||
    namesIn(dataDir).some((name) => OLD_DATA_ENTRIES.has(name)) ||
    namesIn(chatsDir).some((chat) =>
      namesIn(path.join(chatsDir, chat)).some((name) =>
        OLD_CHAT_DATABASES.has(name),
      ),
    )
  );
}

/** What is in a folder; none where there is no such folder. */
function namesIn(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error.code === "ENOENT" || error.code === "ENOTDIR")
    ) {
      return [];
    }
    throw error;
  }
}

/** The settings 1.x kept at the root of userData. */
function rootSettingsPath(userDataDir: string): string {
  return path.join(userDataDir, "preferences.json");
}

/**
 * Decide which workspace this process opens: the pin, then `active`, then the
 * default. What could not be honored comes back as `problems` for the log
 * rather than as an error, since every one of them has a safe answer.
 *
 * A pin may name a registered id or an absolute path. A path nobody registered
 * yet is registered, which is how an agent's clean room shows up in the
 * person's list without the agent writing the registry itself.
 */
export function resolveWorkspace({
  now = Date.now(),
  pin,
  userDataDir,
}: {
  now?: number;
  pin: string | undefined;
  userDataDir: string;
}): { problems: string[]; workspace: ResolvedWorkspace } {
  const problems: string[] = [];
  const unregistered = toResolved(
    { id: DEFAULT_WORKSPACE_ID, path: defaultWorkspacePath(userDataDir) },
    false,
  );

  try {
    let chosen = unregistered;
    // Decided inside the locked update, so an id picked for a new pin cannot
    // collide with one another process registers at the same moment.
    updateRegistry(userDataDir, (current) => {
      // The default workspace wherever it is now.
      const fallback = toResolved(
        current.workspaces.find((entry) => entry.id === DEFAULT_WORKSPACE_ID) ??
          unregistered,
        false,
      );
      chosen = chooseWorkspace({
        current,
        fallback,
        pin,
        problems,
        userDataDir,
      });
      if (chosen.pinned) {
        fs.mkdirSync(chosen.path, { recursive: true });
      }
      const entry: RegistryEntry = {
        ...current.workspaces.find((other) => other.id === chosen.id),
        id: chosen.id,
        lastOpenedAt: now,
        path: chosen.path,
      };
      const known = current.workspaces.some((other) => other.id === chosen.id);
      return {
        active: chosen.pinned ? current.active : chosen.id,
        workspaces: known
          ? current.workspaces.map((other) =>
              other.id === chosen.id ? entry : other,
            )
          : [...current.workspaces, entry],
      };
    });
    return { problems, workspace: chosen };
  } catch (error) {
    problems.push(
      `Could not settle the workspace (${String(error)}); opening the default workspace`,
    );
    // Where the registry, read without writing, says the default is: one
    // the person moved is opened there, never made again in userData.
    return {
      problems,
      workspace: toResolved(
        readRegistry(userDataDir).workspaces.find(
          (entry) => entry.id === DEFAULT_WORKSPACE_ID,
        ) ?? unregistered,
        false,
      ),
    };
  }
}

/** The moves of an entry whose records have arrived and whose old folders still have files to bring. */
export function movesLeft({ path: at, pendingMove }: RegistryEntry) {
  if (!pendingMove) {
    return [];
  }
  const {
    earlier = [],
    from,
    keepsAsides,
    leftAside,
    to,
    waitedForDisk,
  } = pendingMove;
  return path.resolve(at) === path.resolve(to)
    ? [{ from, keepsAsides, leftAside, waitedForDisk }, ...earlier]
    : earlier;
}

/** Whether `dir` holds the workspace `entry` is of, by the id both have. */
export function holdsWorkspaceOf(
  entry: Pick<RegistryEntry, "workspaceId">,
  dir: string,
): boolean {
  return (
    entry.workspaceId !== undefined &&
    readWorkspaceIdentity(dir).id === entry.workspaceId
  );
}

/**
 * A registry entry with its workspace in `dir`, a folder the person picked
 * for it rather than one the app moved it to. The files its moves still have
 * to bring follow to a folder holding the same workspace, but the records
 * left in those old folders stay there, since the ones picked may be older.
 * Any other move is dropped: one to the folder the workspace was in before,
 * or one whose workspace is not the one in `dir`.
 */
export function entryPlacedAt(
  { pendingMove, ...entry }: RegistryEntry,
  dir: string,
): RegistryEntry {
  const folder = path.resolve(dir);
  const [next, ...earlier] = holdsWorkspaceOf(entry, folder)
    ? movesLeft({ ...entry, pendingMove })
        .filter(
          ({ from }) => !pathWithin(folder, from) && !pathWithin(from, folder),
        )
        .map((left) => ({
          ...left,
          keepsAsides: true as const,
          waitedForDisk: true as const,
        }))
    : [];
  return {
    ...entry,
    path: folder,
    ...(next && {
      pendingMove: {
        ...next,
        ...(earlier.length > 0 && { earlier }),
        to: folder,
      },
    }),
  };
}

/**
 * The registry entry for the workspace in `dir`, a folder the person picked
 * that already holds one: the entry naming that folder, else the entry of
 * the same workspace whose folder is gone (moved by hand, or found again
 * after macOS stopped the app reading it), which keeps its local id and with
 * it its machine folder, and every path the app stored into its old folder
 * written here, else a new entry. Undefined when `dir` holds no
 * workspace, or only a link to one. Opening it is the caller's: `active` is
 * left as it is.
 */
export function registerWorkspaceFolder({
  dir,
  userDataDir,
}: {
  dir: string;
  userDataDir: string;
}): undefined | { id: string } {
  // A linked `.instrument` is no workspace's: opening it would settle a new
  // id through the link into the records it points to.
  if (
    !isDirectorySync(workspaceLayout(dir).dataDir) ||
    !hasWorkspaceIdentity(dir)
  ) {
    return undefined;
  }
  const moves: { from: string; id: string }[] = [];
  const registered: string[] = [];
  updateRegistry(userDataDir, (current) => {
    const known = current.workspaces.find((entry) => samePath(entry.path, dir));
    const moved = known ? undefined : movedTo(current, dir);
    const entry: RegistryEntry =
      known ??
      (moved
        ? entryPlacedAt(moved, dir)
        : { id: idForPath(current, dir), path: path.resolve(dir) });
    if (moved) {
      moves.push({ from: moved.path, id: moved.id });
    }
    registered.push(entry.id);
    return {
      ...current,
      workspaces: current.workspaces.some((other) => other.id === entry.id)
        ? current.workspaces.map((other) =>
            other.id === entry.id ? entry : other,
          )
        : [...current.workspaces, entry],
    };
  });
  const id = registered.at(-1);
  if (id === undefined) {
    return undefined;
  }
  const move = moves.at(-1);
  if (move) {
    rewriteStoredPaths({
      machineDir: workspaceMachineDirOf(userDataDir, move.id),
      moves: [{ from: move.from, to: path.resolve(dir) }],
      rootDir: path.resolve(dir),
    });
  }
  return { id };
}

/**
 * Change the registry from its current contents on disk. Several processes can
 * share one userData (worktrees, an agent's driven instance), so a write never
 * starts from a copy read earlier.
 */
export function updateRegistry(
  userDataDir: string,
  change: (registry: WorkspaceRegistry) => WorkspaceRegistry,
): WorkspaceRegistry {
  return withRegistryLock(userDataDir, () =>
    changeRegistry(userDataDir, change),
  );
}

/**
 * The machine folder of a registered workspace, when it has one: the folder
 * its local id names says it belongs to the id in the workspace's own
 * `workspace.json`. Undefined for a workspace no build that keeps machine
 * data apart has opened yet.
 */
export function machineDirOwnedBy(
  userDataDir: string,
  workspace: { id: string; path: string },
): string | undefined {
  const machineDir = workspaceMachineDirOf(userDataDir, workspace.id);
  const owner = readOwner(machineDir);
  return owner !== undefined &&
    owner === readWorkspaceIdentity(workspace.path).id
    ? machineDir
    : undefined;
}

/**
 * Settle the workspace's id and its machine folder before the folder is
 * first used, and answer the folder. The id in its `workspace.json` is minted
 * where neither it nor the registry has one, and minted again for a copy of a
 * workspace another entry still holds with the same id, so the copy starts
 * with machine data of its own (signed out, a fresh browser) rather than
 * sharing the original's keys and profiles. The registry entry records it, so
 * the workspace is known by it on every computer that opens it.
 *
 * A machine folder that belongs to another id is either this same
 * workspace's, whose `workspace.json` a sync service replaced with the one
 * another computer wrote, or another workspace's, left under the same local
 * id (one deleted outside the app, its id since reused). The first is kept
 * and given the new id; the second is set aside beside it, never handed
 * over, and so is one nothing here can tell apart
 * (`whyNotSameWorkspace`). Under the registry's lock, so two processes
 * opening one workspace at once settle on one id.
 */
export function settleWorkspace({
  log = () => undefined,
  newId = ulid,
  userDataDir,
  workspace,
}: {
  /** Told of a machine folder set aside, and of one given a new id. */
  log?: (message: string) => void;
  newId?: () => string;
  userDataDir: string;
  workspace: { id: string; path: string };
}): string {
  return withRegistryLock(userDataDir, () => {
    const { registry } = readRegistryFile(userDataDir);
    const identity = readWorkspaceIdentityToChange(workspace.path);
    const entry = registry.workspaces.find(
      (other) => other.id === workspace.id,
    );
    let workspaceId = identity.id ?? entry?.workspaceId;
    const copied =
      workspaceId !== undefined &&
      registry.workspaces.some(
        (other) =>
          other.id !== workspace.id &&
          other.workspaceId === workspaceId &&
          !samePath(other.path, workspace.path) &&
          readWorkspaceIdentity(other.path).id === workspaceId,
      );
    if (workspaceId === undefined || copied) {
      workspaceId = newId();
    }
    if (identity.id !== workspaceId) {
      writeWorkspaceIdentity(workspace.path, { ...identity, id: workspaceId });
    }

    const machineDir = workspaceMachineDirOf(userDataDir, workspace.id);
    const owner = readOwner(machineDir);
    const ownedByAnother = owner !== undefined && owner !== workspaceId;
    const notSame = !ownedByAnother
      ? undefined
      : copied
        ? "it is a copy of another workspace on this computer"
        : entry?.workspaceId !== owner
          ? "the registry does not have that id for it"
          : whyNotSameWorkspace({ machineDir, userDataDir, workspace });
    const follows = ownedByAnother && notSame === undefined;
    // An id that is followed goes in the machine folder before the registry,
    // and one that is not goes in the registry before the folder is set
    // aside, so a launch cut short between the two is settled the same way by
    // the next.
    if (follows) {
      writeOwner(machineDir, workspaceId);
      log(
        `Workspace ${workspace.id}: its id changed from ${owner} to ${workspaceId}; kept its machine folder`,
      );
    }
    if (entry && entry.workspaceId !== workspaceId) {
      const recorded = workspaceId;
      changeRegistry(userDataDir, (current) => ({
        ...current,
        workspaces: current.workspaces.map((other) =>
          other.id === workspace.id
            ? { ...other, workspaceId: recorded }
            : other,
        ),
      }));
    }
    if (owner !== undefined && notSame !== undefined) {
      const aside = setMachineDirAside(machineDir, owner);
      log(
        `Workspace ${workspace.id}: set its machine folder aside as ${path.basename(aside)}, since the workspace is ${workspaceId} and ${notSame}`,
      );
    }
    if (owner !== workspaceId && !follows) {
      writeOwner(machineDir, workspaceId);
    }
    return machineDir;
  });
}

/**
 * Why the workspace folder can't be told to be the one the machine folder
 * was used with, whatever id its `workspace.json` has, or undefined when it
 * is that one: this install's own `device.json` in the workspace folder is,
 * byte for byte, the one in the machine folder's local copy. The copier keeps
 * the two alike, and the file says to the millisecond when it was written, so
 * another workspace this install has opened has a different one, at the same
 * path included. A `devices/` that has not arrived, or a file the cloud service
 * keeps by name only (reading it would hold the launch for the download),
 * says nothing, and nothing is handed over on a guess.
 */
function whyNotSameWorkspace({
  machineDir,
  userDataDir,
  workspace,
}: {
  machineDir: string;
  userDataDir: string;
  workspace: { path: string };
}): string | undefined {
  // The id the last launch wrote as. This launch's own is chosen later, and
  // is a new one only where the app's data came from another computer.
  const kept = z
    .object({ deviceId: DeviceIdSchema })
    .safeParse(readJson(path.join(userDataDir, MACHINE_STATE_FILE_NAME)));
  if (!kept.success) {
    return "this install has no device id yet";
  }
  const { deviceId } = kept.data;
  const local = path.join(
    localRecordsLayout(machineDir).devicesDir,
    deviceId,
    DEVICE_FILE_NAME,
  );
  const inFolder = path.join(
    workspaceLayout(workspace.path).devicesDir,
    deviceId,
    DEVICE_FILE_NAME,
  );
  // A file from a build before `seenAt` reads alike in every workspace.
  if (!z.object({ seenAt: z.string() }).safeParse(readJson(local)).success) {
    return `the machine folder has no ${DEVICE_FILE_NAME} to compare`;
  }
  try {
    if (keptByNameOnly(fs.statSync(inFolder))) {
      return `the workspace folder's ${DEVICE_FILE_NAME} is still in the cloud`;
    }
    return fs.readFileSync(inFolder).equals(fs.readFileSync(local))
      ? undefined
      : `the workspace folder's ${DEVICE_FILE_NAME} is not the one written here`;
  } catch (error) {
    return `the workspace folder's ${DEVICE_FILE_NAME} could not be read (${String(error)})`;
  }
}

/** Moves a machine folder beside itself, named for the workspace it belongs to, and answers where. */
function setMachineDirAside(machineDir: string, owner: string): string {
  const named = `${machineDir}.${owner}`;
  const aside = fs.existsSync(named)
    ? `${named}.${Date.now().toString()}`
    : named;
  fs.renameSync(machineDir, aside);
  return aside;
}

function writeOwner(machineDir: string, workspaceId: string): void {
  writeJsonAtomic(path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.owner), {
    workspaceId,
  });
}

/**
 * This computer's folder for the workspace with this local id (its registry
 * id): what is secret, means something only here, or is rebuilt here
 * (`WORKSPACE_MACHINE_ENTRIES`), none of which travels with the workspace
 * folder.
 */
export function workspaceMachineDirOf(
  userDataDir: string,
  localId: string,
): string {
  return path.join(userDataDir, MACHINE_DIR_NAME, localId);
}

/** The userData folder a workspace's machine folder (`workspaceMachineDirOf`) is in. */
export function userDataDirOf(machineDir: string): string {
  return path.resolve(machineDir, "..", "..");
}

/**
 * The workspace's database on this computer, `workspace.db`, at the top of
 * its machine folder (`workspaceMachineDirOf`), so a workspace whose folder
 * moves keeps it.
 */
export function workspaceDbFileOf(machineDir: string): string {
  return path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.database);
}

/** Write through a sibling and rename, so a crash mid-write leaves the old file. */
export function writeJsonAtomic(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.tmp-${process.pid.toString()}`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, {
    flush: true,
  });
  fs.renameSync(temporary, filePath);
}

export function writeWorkspaceIdentity(
  workspacePath: string,
  identity: WorkspaceIdentity,
): void {
  writeJsonAtomic(identityPath(workspacePath), identity);
}

/**
 * The pin, then `active`, then the default. A workspace in userData whose
 * folder is gone gives way to the default, since the app made it and can
 * make the default again; one in a folder the person picked never does,
 * since opening another in its place would read as their chats being gone:
 * the boot says it cannot read the folder instead (`workspace-refusal.ts`).
 */
function chooseWorkspace({
  current,
  fallback,
  pin,
  problems,
  userDataDir,
}: {
  current: WorkspaceRegistry;
  fallback: ResolvedWorkspace;
  pin: string | undefined;
  problems: string[];
  userDataDir: string;
}): ResolvedWorkspace {
  if (pin) {
    if (path.isAbsolute(pin)) {
      const known = current.workspaces.find((entry) =>
        samePath(entry.path, pin),
      );
      const moved = known ? undefined : movedTo(current, pin);
      return toResolved(
        known ??
          (moved
            ? { ...moved, path: path.resolve(pin) }
            : { id: idForPath(current, pin), path: path.resolve(pin) }),
        true,
      );
    }
    const known = current.workspaces.find((entry) => entry.id === pin);
    if (known && isDirectory(known.path)) {
      return toResolved(known, true);
    }
    problems.push(
      `INSTRUMENT_WORKSPACE names "${pin}", which is not a registered workspace with a folder; opening the default workspace`,
    );
    return fallback;
  }
  if (current.active && current.active !== DEFAULT_WORKSPACE_ID) {
    const known = current.workspaces.find(
      (entry) => entry.id === current.active,
    );
    if (
      known &&
      (isDirectory(known.path) || !pathWithin(known.path, userDataDir))
    ) {
      return toResolved(known, false);
    }
    problems.push(
      `The active workspace "${current.active}" has no folder any more; opening the default workspace`,
    );
  }
  return fallback;
}

/**
 * A registry id for a folder named from outside: its name, made unique. Kept
 * short, since it names the workspace's machine folder.
 */
function idForPath(registry: WorkspaceRegistry, workspacePath: string) {
  const base =
    path
      .basename(workspacePath)
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, "-")
      .slice(0, LOCAL_ID_LENGTH)
      .replaceAll(/^-|-$/g, "") || "workspace";
  let id = base;
  for (let n = 2; registry.workspaces.some((entry) => entry.id === id); n++) {
    id = `${base}-${n.toString()}`;
  }
  return id;
}

/**
 * The entry of a workspace whose id the folder at `workspacePath` carries
 * and whose own folder no longer holds it (gone, unreadable, or something
 * else there now): the same workspace, moved, which keeps its local id and
 * with it its machine folder, sign-ins included. A copy, whose original is
 * still where its entry says, is a workspace of its own.
 */
function movedTo(registry: WorkspaceRegistry, workspacePath: string) {
  const { id } = readWorkspaceIdentity(workspacePath);
  return id === undefined
    ? undefined
    : registry.workspaces.find(
        (entry) =>
          entry.workspaceId === id &&
          !samePath(entry.path, workspacePath) &&
          readWorkspaceIdentity(entry.path).id !== id,
      );
}

function isDirectory(dir: string) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The default workspace first, in userData's own folder until the person
 * picks one for it, and each folder listed once, by the folder its path names
 * however it is spelled (`pathKey`): a second entry for a folder already
 * listed (the default one under another id, say) would let it be mistaken
 * for a different workspace. An entry whose folder cannot be reached stays:
 * a disk not plugged in, or a folder macOS stopped the app reading, comes
 * back.
 */
function normalize(
  registry: WorkspaceRegistry,
  userDataDir: string,
): WorkspaceRegistry {
  const defaultEntry = registry.workspaces.find(
    (entry) => entry.id === DEFAULT_WORKSPACE_ID,
  ) ?? { id: DEFAULT_WORKSPACE_ID, path: defaultWorkspacePath(userDataDir) };
  const seen = new Set<string>();
  const workspaces: RegistryEntry[] = [];
  const others = registry.workspaces.filter(
    (other) => other.id !== DEFAULT_WORKSPACE_ID,
  );
  for (const entry of [defaultEntry, ...others]) {
    const key = pathKey(entry.path);
    if (!seen.has(key)) {
      seen.add(key);
      workspaces.push(entry);
    }
  }
  return { ...registry, workspaces };
}

function readJson(filePath: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return undefined;
  }
}

/**
 * Read the registry, with paths inside this userData made absolute again. They
 * are stored relative to it, so a copied application-data directory (an APFS
 * clone in a test copy's folder) opens its own workspaces rather than the
 * original's.
 */
function readRegistryFile(userDataDir: string): {
  registry: WorkspaceRegistry;
  unreadable: boolean;
} {
  const file = registryPath(userDataDir);
  const raw = readJson(file);
  const parsed = RegistrySchema.safeParse(raw ?? {});
  const unreadable =
    fs.existsSync(file) && (raw === undefined || !parsed.success);
  const registry = parsed.success ? parsed.data : { workspaces: [] };
  return {
    registry: normalize(
      {
        ...registry,
        workspaces: registry.workspaces.map((entry) => ({
          ...entry,
          path: path.resolve(userDataDir, entry.path),
          ...(entry.pendingMove && {
            pendingMove: {
              ...entry.pendingMove,
              from: path.resolve(userDataDir, entry.pendingMove.from),
            },
          }),
        })),
      },
      userDataDir,
    ),
    unreadable,
  };
}

/** The registry change of `updateRegistry`, for a caller already holding its lock. */
function changeRegistry(
  userDataDir: string,
  change: (registry: WorkspaceRegistry) => WorkspaceRegistry,
): WorkspaceRegistry {
  const { registry, unreadable } = readRegistryFile(userDataDir);
  if (unreadable) {
    // Kept rather than overwritten: it may list workspaces outside
    // `workspaces/`, which nothing else would find again.
    copyUnreadable(registryPath(userDataDir));
  }
  const next = normalize(change(registry), userDataDir);
  writeJsonAtomic(registryPath(userDataDir), {
    ...next,
    workspaces: next.workspaces.map((entry) => ({
      ...entry,
      path: storedPath(entry.path, userDataDir),
      ...(entry.pendingMove && {
        pendingMove: {
          ...entry.pendingMove,
          from: storedPath(entry.pendingMove.from, userDataDir),
        },
      }),
    })),
  });
  return next;
}

function registryPath(userDataDir: string) {
  return path.join(userDataDir, REGISTRY_FILENAME);
}

function storedPath(workspacePath: string, userDataDir: string) {
  const relative = path.relative(userDataDir, workspacePath);
  return relative.startsWith("..") || path.isAbsolute(relative)
    ? workspacePath
    : relative;
}

function toResolved(entry: RegistryEntry, pinned: boolean): ResolvedWorkspace {
  return {
    id: entry.id,
    isDefault: entry.id === DEFAULT_WORKSPACE_ID,
    path: entry.path,
    pinned,
  };
}

/** How old a lock naming no process is before its writer is taken to have died part way through making it. */
const LOCK_UNNAMED_MS = 10_000;
/** How long to try for a lock nothing is seen to hold: a folder that can't be written, a full disk. */
const LOCK_WAIT_MS = 2000;
/** How long to wait on another running copy of the app, whose update takes milliseconds of work however long it waits for a turn. */
const LOCK_HELD_WAIT_MS = 15_000;
/** How long between looks at who holds the lock, which can start a system program. */
const LOCK_LOOK_MS = 250;

/**
 * Serialize registry writes across processes with a lock file, which names
 * the process holding it. One whose process has ended is taken over at once,
 * and one held by a running copy of the app is waited for. A boot is never
 * held hostage to it: past the wait the update goes ahead.
 */
function withRegistryLock<T>(userDataDir: string, run: () => T): T {
  const lock = `${registryPath(userDataDir)}.lock`;
  fs.mkdirSync(userDataDir, { recursive: true });
  const started = Date.now();
  let deadline = started + LOCK_WAIT_MS;
  let lookedAt = Number.NEGATIVE_INFINITY;
  let held = false;
  while (!held && Date.now() <= deadline) {
    try {
      fs.writeFileSync(lock, process.pid.toString(), { flag: "wx" });
      held = true;
    } catch {
      if (Date.now() - lookedAt >= LOCK_LOOK_MS) {
        lookedAt = Date.now();
        const state = registryLockState(lock);
        if (state === "abandoned") {
          try {
            fs.rmSync(lock, { force: true });
            continue;
          } catch {
            // Waited on like one that is held.
          }
        }
        if (state === "held") {
          deadline = started + LOCK_HELD_WAIT_MS;
        }
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  try {
    return run();
  } finally {
    if (held) {
      fs.rmSync(lock, { force: true });
    }
  }
}

/** Whether the registry's lock is a running copy of the app's, one left by a process that ended, or can't be told (gone again, or unreadable). */
function registryLockState(lock: string): "abandoned" | "held" | "unknown" {
  try {
    const holder = fs.readFileSync(lock, "utf8");
    if (holder.trim() === "") {
      return Date.now() - fs.statSync(lock).mtimeMs > LOCK_UNNAMED_MS
        ? "abandoned"
        : "unknown";
    }
    if (liveHolderOf(lock) !== null) {
      return "held";
    }
    // Still the same one, not another's made since.
    return fs.readFileSync(lock, "utf8") === holder ? "abandoned" : "unknown";
    // oxlint-disable-next-line studio/no-read-error-as-missing -- an unreadable lock is waited on, never taken for a missing one
  } catch {
    return "unknown";
  }
}

/**
 * Whether this computer has never had a workspace: no registry, no default
 * workspace folder in the app's own data, and no settings 1.x left at its
 * root. Such a launch opens none, registers none, and setup's first step
 * places one where the person picks, since the app runs only from a
 * workspace the person chose.
 */
export function isFirstLaunch(userDataDir: string): boolean {
  return ![
    registryPath(userDataDir),
    defaultWorkspacePath(userDataDir),
    rootSettingsPath(userDataDir),
  ].some((entry) => fs.existsSync(entry));
}

/**
 * Takes the default local id's machine folder for a first launch, setting
 * aside one a workspace no registry lists left behind (its owner record says
 * whose it was), before the window's session opens in it. The workspace
 * setup places then starts from it as its own. Set aside even where that is
 * the workspace the person goes on to pick, since no folder is picked yet to
 * tell it by.
 */
export function claimUnplacedMachineDir(
  userDataDir: string,
  log: (message: string) => void = () => undefined,
): string {
  const machineDir = workspaceMachineDirOf(userDataDir, DEFAULT_WORKSPACE_ID);
  const owner = readOwner(machineDir);
  if (owner !== undefined) {
    const aside = setMachineDirAside(machineDir, owner);
    log(
      `Workspace ${DEFAULT_WORKSPACE_ID}: set its machine folder aside as ${path.basename(aside)}, since no workspace is registered yet`,
    );
  }
  fs.mkdirSync(machineDir, { recursive: true });
  return machineDir;
}

/**
 * Mark the workspace whose machine folder this is open in this process, until
 * `releaseOpenMark`. Advisory: it does not stop a second process opening the
 * same workspace (worktrees share the default one), only a delete from under
 * a running one. On this computer's side, since a process id means nothing
 * on another.
 */
export function markWorkspaceOpen(machineDir: string): void {
  // A live process already holding it keeps its mark: a second process (a
  // single-instance lock loser on its way out, a second worktree) would
  // otherwise take the mark and then remove it on exit.
  if (openElsewhereBy(machineDir) !== null) {
    return;
  }
  try {
    fs.mkdirSync(machineDir, { recursive: true });
    fs.writeFileSync(openPidPath(machineDir), process.pid.toString());
  } catch {
    // Advisory; a workspace that cannot be marked still opens.
  }
}

/**
 * The pid of another live process holding open the workspace marked in
 * `markDir` (its machine folder), if any. A live process counts only when it
 * runs this app's program: a mark left by a process that ended without
 * removing it (a crash, the computer shutting down) names a pid the system
 * may since have given to another program.
 */
export function openElsewhereBy(markDir: string): null | number {
  return liveHolderOf(openPidPath(markDir));
}

/**
 * The pid a file names, when it is another live process running this app's
 * program, as `openElsewhereBy` reads the open mark.
 */
export function liveHolderOf(pidFile: string): null | number {
  let pid: number;
  try {
    pid = Number(fs.readFileSync(pidFile, "utf8").trim());
  } catch {
    return null;
  }
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) {
    return null;
  }
  try {
    process.kill(pid, 0);
  } catch {
    return null;
  }
  return runsThisApp(pid) ? pid : null;
}

/**
 * Whether the live process `pid` runs the same program as this one, by the
 * name of its executable. The name rather than the whole path, since each
 * worktree's development build runs its own copy of Electron. Where the
 * system will not say, it is taken to: trusting a mark too long only defers
 * a move to a later boot, while dropping a live one lets two processes move
 * one workspace's data at once.
 */
function runsThisApp(pid: number): boolean {
  const name = executableNameOf(pid);
  if (name === undefined) {
    return true;
  }
  const own = path.basename(appExecPath());
  return process.platform === "win32"
    ? name.toLowerCase() === own.toLowerCase()
    : name === own;
}

/**
 * The name the system gives the executable a process runs, "" when no
 * process has that pid any more, and undefined when the system would not
 * say. Read from `/proc` on Linux and asked of `ps` on a Mac and `tasklist`
 * on Windows, each part of the system.
 *
 * On Linux it is the program `/proc/<pid>/exe` leads to rather than
 * `/proc/<pid>/comm`, which is the name of the process's first thread: Node
 * calls that one "MainThread" and Chromium calls the browser process's
 * "CrBrowserMain", so comm never names the program for anything this app
 * runs. A link this account cannot read answers undefined, which counts the
 * process as this app's, as a system that will not say does.
 */
function executableNameOf(pid: number): string | undefined {
  const ask = (file: string, args: string[]) =>
    execFileSync(file, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
      windowsHide: true,
    });
  try {
    switch (process.platform) {
      case "linux":
        return path.basename(fs.readlinkSync(`/proc/${pid.toString()}/exe`));
      case "win32": {
        const row = /^"([^"]*)","(\d+)"/m.exec(
          ask(windowsSystemProgram("tasklist"), [
            "/FI",
            `PID eq ${pid.toString()}`,
            "/FO",
            "CSV",
            "/NH",
          ]),
        );
        return row?.[2] === pid.toString() ? (row[1] ?? "") : "";
      }
      default:
        return path.basename(
          ask("/bin/ps", ["-p", pid.toString(), "-o", "comm="]).trim(),
        );
    }
  } catch {
    return undefined;
  }
}

export function releaseOpenMark(machineDir: string): void {
  try {
    if (
      fs.readFileSync(openPidPath(machineDir), "utf8").trim() ===
      process.pid.toString()
    ) {
      fs.rmSync(openPidPath(machineDir));
    }
  } catch {
    // Already gone, or another process took it over.
  }
}

function openPidPath(markDir: string) {
  return path.join(markDir, WORKSPACE_MACHINE_ENTRIES.openMark);
}

/** The workspace id a machine folder's record says it belongs to. */
export function readOwner(machineDir: string): string | undefined {
  const parsed = z
    .object({ workspaceId: WorkspaceIdSchema })
    .safeParse(
      readJson(path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.owner)),
    );
  return parsed.success ? parsed.data.workspaceId : undefined;
}
