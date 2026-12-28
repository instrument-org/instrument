import fs from "node:fs";
import path from "node:path";

import { type WorkspacePlace } from "../synced-store/held-stores";
import { type SyncedStore } from "../synced-store/synced-store";
import { isSystemClutter } from "../system-clutter";
import { utcStamp } from "../utc-stamp";
import { readText } from "../workspace-files";
import {
  type ProjectFileRead,
  parseProjectFile,
  PROJECT_FILE_NAME,
  PROJECT_ID_FILE_NAME,
  PROJECTS_FOLDER_NAME,
  toTheSecond,
} from "./project-file";
import {
  type ProjectRecord,
  projectRecords,
  projectsStore,
  writeProjectRecords,
} from "./project-records";
import { type Project, unusedFolderId } from "./projects";

/**
 * Projects as builds before 3.0 kept them, for `adoptProjectFolders` and
 * nothing else: every folder in the workspace's `Projects/` was a project,
 * named for its folder, and found its record in the projects store by the id
 * its hidden `.instrument-project` named.
 *
 * `adoptProjectFolders` turns each one into a record with its name and its
 * folder, once per computer. Read here as those builds read it, so a
 * workspace any of them left still converges.
 */

/** What a read of one project folder found. */
interface FolderRead {
  /** What its `AGENTS.md` says; nothing where it has none. */
  file?: ProjectFileRead;
  /** The id its `.instrument-project` names, where it has one. */
  idFile?: string;
  /** When the folder was made, or failing that last changed. */
  made: Date;
  name: string;
  /** Whether it has an `.instrument-project`, read or not. */
  marked: boolean;
  /** Its `AGENTS.md` or its `.instrument-project` is there but cannot be read just now. */
  unreadable?: true;
}

/**
 * Every project folder of a workspace, in list order. A read writes down what
 * it settles: a record for a folder that has none, and the
 * `.instrument-project` of a folder that names no id, or one an older folder
 * already has (a copy made in a file manager). A read with something to
 * write down reads again alone, since a change under way can look like that.
 *
 * `unreadable` says whether a project folder, or `Projects/` itself, is there
 * but could not be read, which leaves its project out. With `markedOnly`, only the folders that still have an
 * `.instrument-project` are read: what a computer that adopted the projects
 * already looks at again, where every other folder in `Projects/` is the
 * person's or a project's that has a record over it.
 */
export async function readLegacyProjects(
  place: WorkspacePlace,
  { markedOnly = false }: { markedOnly?: boolean } = {},
): Promise<{ projects: Project[]; unreadable: boolean }> {
  const store = await projectsStore(place);
  const read = settled(store, await readFolders(place.rootDir, markedOnly));
  return read.idFiles.length === 0 && read.records.length === 0
    ? read
    : store.exclusive(() =>
        readProjectsAlone(store, place.rootDir, markedOnly),
      );
}

/** `readLegacyProjects` inside a change, which is alone already. */
async function readProjectsAlone(
  store: SyncedStore,
  rootDir: string,
  markedOnly: boolean,
): Promise<{ projects: Project[]; unreadable: boolean }> {
  const { idFiles, projects, records, unreadable } = settled(
    store,
    await readFolders(rootDir, markedOnly),
  );
  await writeProjectRecords(store, records);
  for (const { folder, id } of idFiles) {
    try {
      await writeIdFile(path.join(projectsDirOf(rootDir), folder), id);
    } catch {
      // A folder that cannot be written to just now takes its id file at a
      // later read, and the other projects list meanwhile.
    }
  }
  return { projects, unreadable };
}

/** Every project folder read, and whether `Projects/` could not be listed. */
async function readFolders(
  rootDir: string,
  markedOnly: boolean,
): Promise<{ folders: (FolderRead | undefined)[]; unlisted: boolean }> {
  const dir = projectsDirOf(rootDir);
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (error) {
    return { folders: [], unlisted: !isMissing(error) };
  }
  const folders = await Promise.all(
    projectFolderNames(entries).map((name) =>
      readProjectFolder(path.join(dir, name)),
    ),
  );
  return {
    folders: markedOnly
      ? folders.filter((folder) => folder?.marked === true)
      : folders,
    unlisted: false,
  };
}

/**
 * Whether a folder in the workspace's `Projects/` still has an
 * `.instrument-project`: a listing of `Projects/` and a look for the file in
 * each folder, reading none.
 */
export async function hasProjectMarkers(rootDir: string): Promise<boolean> {
  const dir = projectsDirOf(rootDir);
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  const found = await Promise.all(
    projectFolderNames(entries).map((name) =>
      fs.promises.lstat(path.join(dir, name, PROJECT_ID_FILE_NAME)).then(
        () => true,
        () => false,
      ),
    ),
  );
  return found.includes(true);
}

/**
 * The projects the folders make, each with its record, and what there is to
 * write down for them.
 *
 * A folder is the project its `.instrument-project` names, or, where it has
 * none yet, the one its `AGENTS.md` front matter named in an earlier build,
 * or else the one its name gives. Where two folders name one id, the older
 * folder keeps it and the other, a copy, becomes a project of its own. A
 * folder whose `AGENTS.md` cannot be read keeps its id from the others and
 * is left out of the list until it can, and one whose `.instrument-project`
 * cannot be read claims and writes nothing until it can, since the id it
 * names is the only tie to its chats. A folder that names no id and is
 * newer than {@link ID_FILE_WAIT_MS} takes the one its name gives without
 * writing it down: it may be another computer's project synced in ahead of
 * its `.instrument-project`, whose id the name does not give once renamed.
 */
function settled(
  store: SyncedStore,
  {
    folders,
    unlisted,
  }: { folders: readonly (FolderRead | undefined)[]; unlisted: boolean },
): {
  idFiles: { folder: string; id: string }[];
  projects: Project[];
  records: { at: number; id: string; record: ProjectRecord }[];
  unreadable: boolean;
} {
  const records = projectRecords(store);
  const claimed = new Set<string>();
  const idFiles: { folder: string; id: string }[] = [];
  const toWrite: { at: number; id: string; record: ProjectRecord }[] = [];
  const projects: Project[] = [];
  const oldestFirst = folders
    .flatMap((folder) => (folder ? [folder] : []))
    .toSorted(
      (a, b) =>
        a.made.getTime() - b.made.getTime() || a.name.localeCompare(b.name),
    );
  for (const folder of oldestFirst) {
    const named = folder.idFile ?? folder.file?.id;
    if (folder.unreadable && named === undefined) {
      continue;
    }
    const id =
      named !== undefined && !claimed.has(named)
        ? named
        : unusedFolderId(folder.name, claimed);
    claimed.add(id);
    if (folder.unreadable) {
      continue;
    }
    const mayBeSyncing =
      named === undefined &&
      Date.now() - folder.made.getTime() < ID_FILE_WAIT_MS;
    if (folder.idFile !== id && !mayBeSyncing) {
      idFiles.push({ folder: folder.name, id });
    }
    const record = records.get(id);
    const fromFile = {
      ...(folder.file?.instructions
        ? { instructions: folder.file.instructions }
        : {}),
      ...(folder.file?.others ? { others: folder.file.others } : {}),
    };
    if (record) {
      projects.push({
        ...projectOfRecord(id, record, folder.name),
        ...fromFile,
      });
      continue;
    }
    // No record yet: what an earlier build's front matter said, or the
    // folder alone.
    const { id: _fileId, ...file } = folder.file ?? {
      created: toTheSecond(folder.made),
    };
    const project: Project = { ...file, id, name: folder.name };
    // Stamped at the start of time, so the record the computer that made
    // the project wrote outranks this one whenever it syncs in after the
    // folder.
    toWrite.push({ at: 0, id, record: recordOf(project) });
    projects.push(project);
  }
  return {
    idFiles,
    projects: inListOrder(projects),
    records: toWrite,
    unreadable: unlisted || oldestFirst.some((folder) => folder.unreadable),
  };
}

/**
 * How long a project folder that names no id goes without one written: time
 * for a sync engine to bring the `.instrument-project` it was made with.
 */
const ID_FILE_WAIT_MS = 10 * 60 * 1000;

/** A project as its record has it, named for its folder, before its instructions are read. */
function projectOfRecord(
  id: string,
  record: ProjectRecord,
  name: string,
): Project {
  return {
    ...(record.about ? { about: record.about } : {}),
    ...(record.color ? { color: record.color } : {}),
    created: toTheSecond(new Date(record.created)),
    ...(record.emoji ? { emoji: record.emoji } : {}),
    ...(record.icon ? { icon: record.icon } : {}),
    id,
    ...(record.legacyId ? { legacyId: record.legacyId } : {}),
    name,
    ...(record.retired ? { retired: true } : {}),
  };
}

/** The record a project is written down as: everything but its name and words. */
function recordOf(project: Project): ProjectRecord {
  return {
    ...(project.about ? { about: project.about } : {}),
    ...(project.color ? { color: project.color } : {}),
    created: utcStamp(project.created),
    ...(project.emoji ? { emoji: project.emoji } : {}),
    ...(project.icon ? { icon: project.icon } : {}),
    ...(project.legacyId ? { legacyId: project.legacyId } : {}),
    ...(project.retired ? { retired: true } : {}),
  };
}

/** Writes a project folder's `.instrument-project`, where it names another id or none. */
async function writeIdFile(folder: string, id: string): Promise<void> {
  const file = path.join(folder, PROJECT_ID_FILE_NAME);
  if ((await readText(file).catch(() => undefined))?.trim() === id) {
    return;
  }
  await fs.promises.writeFile(file, `${id}\n`);
}

/** Every folder in `Projects/` but what the system leaves there. */
function projectFolderNames(entries: fs.Dirent[]): string[] {
  return entries
    .filter((entry) => entry.isDirectory() && !isSystemClutter(entry.name))
    .map((entry) => entry.name);
}

/** The ones in use in the order they were made, then the retired ones. */
function inListOrder(projects: Project[]): Project[] {
  const sorted = projects.toSorted(
    (a, b) =>
      a.created.getTime() - b.created.getTime() ||
      a.name.localeCompare(b.name) ||
      a.id.localeCompare(b.id),
  );
  return [
    ...sorted.filter((project) => !project.retired),
    ...sorted.filter((project) => project.retired),
  ];
}

/** What reading a folder's `.instrument-project` found. */
type IdFileRead = { text: string } | "none" | "unreadable";

async function readIdFile(file: string): Promise<IdFileRead> {
  try {
    return { text: await readText(file) };
  } catch (error) {
    return isMissing(error) ? "none" : "unreadable";
  }
}

/**
 * One project folder: what its `AGENTS.md` says, front matter an earlier
 * build wrote included, and the id its `.instrument-project` names. Nothing
 * where the folder is gone.
 */
async function readProjectFolder(
  folderPath: string,
): Promise<FolderRead | undefined> {
  const file = path.join(folderPath, PROJECT_FILE_NAME);
  const [made, idFile, read] = await Promise.all([
    fs.promises.stat(folderPath).then(folderMade, () => undefined),
    readIdFile(path.join(folderPath, PROJECT_ID_FILE_NAME)),
    // When the file was last written stands in for a `created` it does not
    // hold, which is what a project the person made by hand has.
    Promise.all([readText(file), fs.promises.stat(file)]).then(
      ([text, stat]) => ({ at: stat.mtime, text }),
      (error: unknown): "none" | "unreadable" =>
        isMissing(error) ? "none" : "unreadable",
    ),
  ]);
  return made === undefined
    ? undefined
    : folderRead({ idFile, made, name: path.basename(folderPath), read });
}

function folderRead({
  idFile,
  made,
  name,
  read,
}: {
  idFile: IdFileRead;
  made: Date;
  name: string;
  read: { at: Date; text: string } | "none" | "unreadable";
}): FolderRead {
  const id = typeof idFile === "object" ? idFile.text.trim() : undefined;
  return {
    ...(id ? { idFile: id } : {}),
    made,
    marked: idFile !== "none",
    name,
    ...(read === "unreadable" || idFile === "unreadable"
      ? { unreadable: true }
      : {}),
    ...(typeof read === "object"
      ? { file: parseProjectFile(read.text, { at: read.at }) }
      : {}),
  };
}

/** When a folder was made, where the disk says, or else when it last changed. */
function folderMade(stat: fs.Stats): Date {
  return stat.birthtimeMs > 0 ? stat.birthtime : stat.mtime;
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

/** Where every project's folder was, under a workspace root. */
function projectsDirOf(rootDir: string): string {
  return path.join(rootDir, PROJECTS_FOLDER_NAME);
}
