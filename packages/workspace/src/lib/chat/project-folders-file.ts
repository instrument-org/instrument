import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import path from "node:path";
import { z } from "zod";

import { AbsolutePathSchema } from "../../schemas/paths";
import {
  type JsonRecord,
  readJsonRecord,
  readJsonRecordSync,
  updateJsonRecord,
  updateJsonRecordSync,
} from "../json-record-file";
import { workspaceMachineDir } from "../workspace-machine-dir";

/**
 * Each project's folders on this computer, in the machine folder's
 * `project-folders.json`, by the project's id, the primary folder first:
 *
 * ```json
 * { "projects": { "prj_…": { "folders": [{ "path": "/…", "addedAt": "…", "id": { "fileId": "…", "created": "…" } }] } } }
 * ```
 *
 * `id` is what finds the folder once it is moved outside the app
 * (`moved-project-folders.ts`), kept where the system can find one by it.
 * `recordHome` is on a folder listed only for that, because the project's
 * record has it as its `home`: read as one of the project's folders by that
 * record alone, so it is none of them once the record has no `home`.
 *
 * A path names a folder on this computer only, so the file is never synced,
 * and it is apart from `permissions.json`, which Reset Permissions replaces
 * whole and whose `projects` builds before 3.0 rewrite with their own
 * reading of it. A field this build does not know, at any depth, is kept on
 * every write (`json-record-file.ts`), and a file that cannot be read is
 * read as holding no folders and never written over.
 *
 * `adopted` says when this computer turned the projects a build before 3.0
 * kept in `Projects/` into records with their folders (`adoptProjectFolders`).
 */

/** A folder as the file has it, every field it holds kept. */
type FolderEntry = JsonRecord & { recordHome?: unknown; path: string };

/** Which folder on this computer's disks one is, whatever its path. */
const FolderIdSchema = z.object({
  /** When it was made, in nanoseconds since 1970. */
  created: z.string().regex(/^-?\d+$/),
  /** Its number on its disk, as text, since a Windows disk's are past what a JSON number holds exactly. */
  fileId: z.string().regex(/^\d+$/),
});

export type FolderId = z.output<typeof FolderIdSchema>;

/** The file's `projects`, by project id, each folder list as written. */
type FolderLists = Record<string, FolderEntry[]>;

/** Where the file is in a machine folder. */
export function projectFoldersFileIn(machineDir: string): string {
  return path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.projectFolders);
}

/**
 * Every project's folders on this computer by its id, primary first, each
 * by its absolute path, leaving out one listed `recordHome`. A file that is
 * missing or cannot be read has none.
 */
export async function readProjectFolders(
  machineDir: string = workspaceMachineDir(),
): Promise<Map<string, string[]>> {
  const read = await readJsonRecord(projectFoldersFileIn(machineDir));
  return pathsOf(read.kind === "read" ? folderListsOf(read.record) : {});
}

/** Every folder of a project's on this computer by its path, one listed `recordHome` too, each with its id where one is kept. */
export async function readProjectFolderIds(): Promise<
  Map<string, FolderId | undefined>
> {
  const read = await readJsonRecord(
    projectFoldersFileIn(workspaceMachineDir()),
  );
  const lists = read.kind === "read" ? folderListsOf(read.record) : {};
  return new Map(
    Object.values(lists)
      .flat()
      .map((folder) => [folder.path, FolderIdSchema.safeParse(folder.id).data]),
  );
}

/** Keeps the id of the folder at each path in `ids`, in every project that lists it. */
export async function noteProjectFolderIds(
  ids: ReadonlyMap<string, FolderId>,
): Promise<void> {
  await updateJsonRecord(
    projectFoldersFileIn(workspaceMachineDir()),
    (record) =>
      changedLists(record, (lists) =>
        Object.fromEntries(
          Object.entries(lists).map(([projectId, folders]) => [
            projectId,
            folders.map((folder) => {
              const id = ids.get(folder.path);
              return id ? { ...folder, id } : folder;
            }),
          ]),
        ),
      ),
  );
}

/** {@link readProjectFolders} for a launch step that cannot wait. */
export function readProjectFoldersSync(
  machineDir: string,
): Map<string, string[]> {
  const read = readJsonRecordSync(projectFoldersFileIn(machineDir));
  return pathsOf(read.kind === "read" ? folderListsOf(read.record) : {});
}

/**
 * Sets a project's folders on this computer to `paths`, primary first. A
 * folder already listed keeps its entry as written; a path that is not
 * absolute is left out, and a project left with none is taken out of the
 * file.
 */
export async function setProjectFolders(
  projectId: string,
  paths: readonly string[],
  machineDir: string = workspaceMachineDir(),
): Promise<void> {
  const at = new Date();
  await updateJsonRecord(projectFoldersFileIn(machineDir), (record) =>
    changedLists(record, (lists) => withFolders(lists, projectId, paths, at)),
  );
  for (const listener of WRITE_LISTENERS) {
    listener();
  }
}

/**
 * Lists here `recordHome` the folder in the workspace of each project in
 * `homes`, by its id, that has no other folder listed, one another computer
 * made, so the folder's id is kept and a move of it outside the app is
 * followed here too. One listed so before that `homes` no longer has is
 * taken off. Nothing until this computer has adopted an earlier build's
 * projects, a step that writes the file with nothing else writing it.
 */
export async function listProjectHomes(
  homes: ReadonlyMap<string, string>,
): Promise<void> {
  const file = projectFoldersFileIn(workspaceMachineDir());
  const read = await readJsonRecord(file);
  if (read.kind !== "read" || typeof read.record.adopted !== "string") {
    return;
  }
  const at = new Date();
  await updateJsonRecord(file, (record) =>
    changedLists(record, (lists) => {
      const next = Object.fromEntries(
        Object.entries(lists).filter(
          ([projectId, folders]) =>
            !folders.every(isRecordHome) ||
            folders.some((folder) => folder.path === homes.get(projectId)),
        ),
      );
      for (const [projectId, home] of homes) {
        next[projectId] ??= [
          { addedAt: at.toISOString(), recordHome: true, path: home },
        ];
      }
      return next;
    }),
  );
}

/** What hears {@link setProjectFolders} write, in this process. */
const WRITE_LISTENERS = new Set<() => void>();

/**
 * Calls `listener` each time this process sets a project's folders, which
 * no synced store says, since the file is this computer's alone. Returns
 * the stop.
 */
export function onProjectFoldersSet(listener: () => void): () => void {
  WRITE_LISTENERS.add(listener);
  return () => {
    WRITE_LISTENERS.delete(listener);
  };
}

/**
 * Changes every project's folder list at once, for the launch step that
 * runs before anything else writes the file. `change` gets each project's
 * paths and returns the lists to write; the file is left alone when nothing
 * changed.
 */
export function updateProjectFoldersSync(
  machineDir: string,
  change: (paths: Map<string, string[]>) => Map<string, string[]>,
): void {
  const at = new Date();
  updateJsonRecordSync(projectFoldersFileIn(machineDir), (record) =>
    changedLists(record, (lists) => {
      let next = lists;
      for (const [projectId, paths] of change(pathsOf(lists))) {
        next = withFolders(next, projectId, paths, at);
      }
      return next;
    }),
  );
}

/**
 * Every project's folder paths rewritten by `where`, for what moved
 * folders. Answers how many paths moved; the file is left alone when
 * none did.
 */
export function rewriteProjectFolderPathsSync(
  machineDir: string,
  where: (hostPath: string) => string,
): number {
  let moved = 0;
  updateJsonRecordSync(projectFoldersFileIn(machineDir), (record) =>
    changedLists(record, (lists) => {
      const after = listsAfterMove(lists, where);
      ({ moved } = after);
      return after.lists;
    }),
  );
  return moved;
}

/** {@link rewriteProjectFolderPathsSync} while the workspace runs, which hears of it as of {@link setProjectFolders}. */
export async function rewriteProjectFolderPaths(
  where: (hostPath: string) => string,
): Promise<void> {
  let moved = 0;
  await updateJsonRecord(
    projectFoldersFileIn(workspaceMachineDir()),
    (record) =>
      changedLists(record, (lists) => {
        const after = listsAfterMove(lists, where);
        ({ moved } = after);
        return after.lists;
      }),
  );
  if (moved > 0) {
    for (const listener of WRITE_LISTENERS) {
      listener();
    }
  }
}

/** The lists with each path where `where` says it is now, and how many moved. */
function listsAfterMove(
  lists: FolderLists,
  where: (hostPath: string) => string,
): { lists: FolderLists; moved: number } {
  let moved = 0;
  const after = Object.fromEntries(
    Object.entries(lists).map(([projectId, folders]) => [
      projectId,
      folders.map((folder) => {
        const to = where(folder.path);
        if (to === folder.path) {
          return folder;
        }
        moved += 1;
        return { ...folder, path: to };
      }),
    ]),
  );
  return { lists: after, moved };
}

/** Whether this computer has adopted the projects an earlier build kept in `Projects/`. */
export function projectFoldersAdopted(machineDir: string): boolean {
  const read = readJsonRecordSync(projectFoldersFileIn(machineDir));
  return read.kind === "read" && typeof read.record.adopted === "string";
}

/** Says in the file that this computer has adopted them, once. */
export function markProjectFoldersAdopted(machineDir: string): void {
  updateJsonRecordSync(projectFoldersFileIn(machineDir), (record) =>
    typeof record.adopted === "string"
      ? undefined
      : { adopted: new Date().toISOString() },
  );
}

/**
 * The fields to write for a change to the lists, or nothing where it changed
 * none, so the file is not rewritten. Each project's entry keeps the fields
 * it holds besides `folders`, and an entry this build cannot read is kept
 * as it is.
 */
function changedLists(
  record: JsonRecord,
  change: (lists: FolderLists) => FolderLists,
): JsonRecord | undefined {
  const before = folderListsOf(record);
  const after = change(before);
  if (JSON.stringify(after) === JSON.stringify(before)) {
    return undefined;
  }
  const held = isRecord(record.projects) ? record.projects : {};
  const kept = Object.entries(held).filter(
    ([projectId]) => !(projectId in before) && !(projectId in after),
  );
  return {
    projects: Object.fromEntries([
      ...kept,
      ...Object.entries(after).map(([projectId, folders]) => {
        const entry = held[projectId];
        return [projectId, { ...(isRecord(entry) ? entry : {}), folders }];
      }),
    ]),
  };
}

/**
 * The lists as the file has them, a project with no list it can read and
 * a folder with no absolute path left out.
 */
function folderListsOf(record: JsonRecord): FolderLists {
  if (!isRecord(record.projects)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(record.projects).flatMap(([projectId, entry]) => {
      if (!isRecord(entry) || !Array.isArray(entry.folders)) {
        return [];
      }
      const folders = entry.folders.flatMap((folder: unknown) =>
        isRecord(folder) &&
        typeof folder.path === "string" &&
        AbsolutePathSchema.safeParse(folder.path).success
          ? [{ ...folder, path: folder.path }]
          : [],
      );
      return folders.length > 0 ? [[projectId, folders]] : [];
    }),
  );
}

/** The lists with one project's set to `paths`, an entry already there kept as it is. */
function withFolders(
  lists: FolderLists,
  projectId: string,
  paths: readonly string[],
  at: Date,
): FolderLists {
  const held = lists[projectId] ?? [];
  const folders = [...new Set(paths)].flatMap((each): FolderEntry[] => {
    const known = held.find((folder) => folder.path === each);
    if (known) {
      const { recordHome: _recordHome, ...entry } = known;
      return [entry];
    }
    return AbsolutePathSchema.safeParse(each).success
      ? [{ addedAt: at.toISOString(), path: each }]
      : [];
  });
  const { [projectId]: _taken, ...rest } = lists;
  return folders.length === 0 ? rest : { ...rest, [projectId]: folders };
}

function pathsOf(lists: FolderLists): Map<string, string[]> {
  return new Map(
    Object.entries(lists).flatMap(([projectId, folders]) => {
      const paths = folders.flatMap((folder) =>
        isRecordHome(folder) ? [] : [folder.path],
      );
      return paths.length > 0 ? [[projectId, paths] as const] : [];
    }),
  );
}

/** Whether a folder is listed only as its project's `home`. */
function isRecordHome(folder: FolderEntry): boolean {
  return folder.recordHome === true;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
