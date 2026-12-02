import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

import { type AbsolutePath, AbsolutePathSchema } from "../../schemas/paths";
import { readInstructionsFile } from "../instructions-file";
import { pathIsWithin } from "../path-is-within";
import { validateFolderName } from "../project-folder-name";
import { type SyncedStore } from "../synced-store/synced-store";
import { utcStamp } from "../utc-stamp";
import { getWorkspaceConfig } from "../workspace-config";
import {
  parseProjectFile,
  PROJECT_FILE_NAME,
  ProjectFileSchema,
  PROJECTS_FOLDER_NAME,
  toTheSecond,
  writeInstructionsFile,
} from "./project-file";
import { readProjectFolders, setProjectFolders } from "./project-folders-file";
import {
  type ProjectRecord,
  projectRecords,
  projectsStore,
  writeProjectRecords,
} from "./project-records";

/** How every project's id starts, a 1.x project's included, which the migration keeps. */
const PROJECT_ID_PREFIX = "prj_";

/** Crockford's base 32, which a ULID is written in. */
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** How long a project's name may be. Short names keep the marks readable. */
export const PROJECT_NAME_MAX = 24;

export { PROJECT_FILE_NAME, PROJECTS_FOLDER_NAME } from "./project-file";

/**
 * A project: a record in the projects store (`project-records.ts`), named
 * by the person, that chats are filed under, over a primary folder. The
 * `AGENTS.md` in that folder, or its `CLAUDE.md` where it has none, holds the
 * instructions every chat filed under it is read with; a folder with neither
 * is a project with none.
 */
export const ProjectSchema = ProjectFileSchema.extend({ name: z.string() });

export type Project = z.output<typeof ProjectSchema>;

/** A folder of the user's that work under a project uses, by its path on disk. */
export const ProjectFolderSchema = z.object({ path: z.string() });

export type ProjectFolder = z.output<typeof ProjectFolderSchema>;

/**
 * A project as the app lists it: its record, its instructions, its primary
 * folder on this computer, and its other folders here after that one, which
 * are kept in this computer's machine folder (`project-folders-file.ts`).
 */
export const ListedProjectSchema = ProjectSchema.extend({
  /**
   * The project this id was folded into, for a second id a build before 3.0
   * gave the same folder: listed retired, and read everywhere as that one.
   */
  aliasOf: z.string().optional(),
  /**
   * Where its primary folder is on this computer, there on disk or not;
   * absent for a project with no folder here.
   */
  folder: z.string().optional(),
  folders: z.array(ProjectFolderSchema).optional(),
  /**
   * The file its instructions were read from where that is not `AGENTS.md`:
   * `CLAUDE.md`, in a folder with no `AGENTS.md`.
   */
  instructionsFile: z.string().optional(),
});

export type ListedProject = z.output<typeof ListedProjectSchema>;

/** What the user picks about a project. Anything left out is left alone. */
export interface ProjectChange {
  /** Empty takes it away. */
  about?: string;
  /** Empty takes it away, leaving the color its name gives it. */
  color?: string;
  emoji?: string;
  folders?: ProjectFolder[];
  /** A Phosphor icon's name; picking one takes the emoji away, as an emoji takes the icon. */
  icon?: string;
  /** Empty takes them away. */
  instructions?: string;
  name?: string;
  /** Out of the menus, or back in them. */
  retired?: boolean;
}

/** A name a project cannot take, said to the person who typed it. */
export class ProjectNameError extends Error {}

/**
 * Makes a project and returns it, with its folder, its instructions and its
 * other folders on this computer. Its folder is `folder` where one is given, and
 * otherwise `Projects/<name>` in the workspace, made where it is not there
 * yet and taken as it is where it is.
 * A name in use returns that project as it is instead, and is refused with a
 * `ProjectNameError` when instructions or folders were given, which would
 * otherwise be dropped without a word; one retired under that name comes
 * back, with the instructions and folders it had unless new ones are given.
 * A folder list that cannot be written takes back the project it was for, so
 * no project is left made without the folders it was made with.
 */
export async function createProject({
  folders = [],
  ...project
}: {
  about?: string;
  color?: string;
  emoji?: string;
  /**
   * A folder already on this computer to be its primary folder, by its
   * absolute path, in place of `Projects/<name>`.
   */
  folder?: string;
  folders?: ProjectFolder[];
  icon?: string;
  instructions?: string;
  name: string;
}): Promise<ListedProject> {
  const made = await alone((store) => createProjectNow(store, project));
  if (
    made.was === "in use" &&
    (folders.length > 0 ||
      project.folder !== undefined ||
      Boolean(project.instructions?.trim()))
  ) {
    throw new ProjectNameError(
      `There is already a project called “${made.project.name}”`,
    );
  }
  if (
    made.was === "in use" ||
    (made.was === "retired" && folders.length === 0)
  ) {
    return made.project;
  }
  try {
    await setProjectFolders(made.project.id, [
      made.folder,
      ...folders.map((folder) => folder.path),
    ]);
  } catch (error) {
    await alone((store) => takeBackProject(store, made));
    throw error;
  }
  return made.project;
}

/**
 * Every project: the ones in use first, in the order they were made, then the
 * retired ones after, so a menu can stop at the first retired entry and a row
 * can still name a project the chat was tagged with before it was retired.
 * Each with its other folders on this computer.
 *
 * A record folded into another (`projectAliases`) is listed as that project
 * under its own id, retired, with `legacyId` naming the project, as its
 * record does, so a chat filed under it reads as that project and no menu
 * offers it twice.
 */
export async function listProjects(): Promise<ListedProject[]> {
  const store = await projectsStore();
  const projects = await namedProjects(store);
  const aliases = [...projectAliases(projectRecords(store))].flatMap(
    ([id, winner]) => {
      const project = projects.find((each) => each.id === winner);
      return project
        ? [{ ...project, aliasOf: winner, id, retired: true as const }]
        : [];
    },
  );
  return [...projects, ...aliases];
}

/**
 * The project a chat filed under `id` is in: the listed project, or the one
 * an alias was folded into, and none for a deleted project (retired, and no
 * other's alias), whose chats read as unfiled.
 */
export function filedAs(
  known: readonly ListedProject[],
  id: string | null | undefined,
): ListedProject | undefined {
  const entry = known.find((each) => each.id === id);
  return entry?.retired === true && entry.aliasOf === undefined
    ? undefined
    : entry;
}

/**
 * Whether the workspace has a project by this id, which a chat or a draft
 * can be filed under.
 */
export async function isProject(projectId: string): Promise<boolean> {
  const records = projectRecords(await projectsStore());
  return (
    records.get(projectId)?.name !== undefined ||
    projectAliases(records).has(projectId)
  );
}

/**
 * The id a new project takes: drawn from its folder's name, so a build
 * before 3.0, which gave a folder in `Projects/` with no `.instrument-project`
 * the same one, agrees on it.
 */
export function folderProjectId(name: string): string {
  const digest = createHash("sha256").update(name.toLowerCase()).digest();
  let id = "";
  for (let i = 0; i < 26; i += 1) {
    id += CROCKFORD.charAt((digest[i] ?? 0) % 32);
  }
  return `${PROJECT_ID_PREFIX}${id}`;
}

/** The id drawn from a folder's name, or the next one past an id in use. */
export function unusedFolderId(
  name: string,
  taken: ReadonlySet<string>,
): string {
  let id = folderProjectId(name);
  for (let n = 2; taken.has(id); n += 1) {
    id = folderProjectId(`${name}\n${n}`);
  }
  return id;
}

/**
 * Each record read as another project, by its id, with the id of the one it
 * is read as: a retired record with no name whose `legacyId` names a project
 * that has one. The launch writes one where a build before 3.0 gave a
 * project's folder a second id (`adoptProjectFolders`), so what that build
 * filed under it reads as the project.
 */
function projectAliases(
  records: ReadonlyMap<string, ProjectRecord>,
): Map<string, string> {
  const aliases = new Map<string, string>();
  for (const [id, record] of records) {
    if (
      record.name === undefined &&
      record.retired &&
      record.legacyId !== undefined &&
      records.get(record.legacyId)?.name !== undefined
    ) {
      aliases.set(id, record.legacyId);
    }
  }
  return aliases;
}

/**
 * Runs a change to the projects after every one asked for before it, so a
 * read, the checks on it and the write built on it see no other's half.
 */
async function alone<T>(run: (store: SyncedStore) => Promise<T>): Promise<T> {
  const store = await projectsStore();
  return store.exclusive(() => run(store));
}

/** A record that names its project, as every project's does. */
type NamedRecord = ProjectRecord & { name: string };

/** Every project with a name, in list order, each with its instructions and other folders. */
async function namedProjects(store: SyncedStore): Promise<ListedProject[]> {
  const { rootDir } = getWorkspaceConfig();
  const folders = await readProjectFolders();
  const projects = await Promise.all(
    [...projectRecords(store)].flatMap(([id, record]) => {
      const { name } = record;
      if (name === undefined) {
        return [];
      }
      const paths = folders.get(id) ?? [];
      const primary = primaryFolder({ ...record, name }, paths, rootDir);
      return [listedProject(id, { ...record, name }, primary, paths.slice(1))];
    }),
  );
  return inListOrder(projects);
}

/**
 * Each project's primary folder on this computer, by its id, retired ones
 * included, there on disk or not: what a watch of the projects' instructions
 * follows, read without opening any project's files.
 */
export async function projectPrimaryFolders(): Promise<Map<string, string>> {
  const { rootDir } = getWorkspaceConfig();
  const [store, folders] = await Promise.all([
    projectsStore(),
    readProjectFolders(),
  ]);
  const primaries = new Map<string, string>();
  for (const [id, record] of projectRecords(store)) {
    const { name } = record;
    const primary =
      name === undefined
        ? undefined
        : primaryFolder({ ...record, name }, folders.get(id) ?? [], rootDir);
    if (primary !== undefined) {
      primaries.set(id, primary);
    }
  }
  return primaries;
}

/**
 * Where a project's primary folder is on this computer: its `home` in the
 * workspace, which every computer finds without asking, or else the first
 * of its folders here. Nothing for a project with neither.
 */
function primaryFolder(
  record: NamedRecord,
  paths: readonly string[],
  rootDir: string,
): string | undefined {
  return record.home === undefined
    ? paths[0]
    : path.join(rootDir, ...record.home.split("/"));
}

async function listedProject(
  id: string,
  record: NamedRecord,
  primary: string | undefined,
  others: readonly string[],
): Promise<ListedProject> {
  const file = primary === undefined ? undefined : await readWords(primary);
  return {
    ...(record.about ? { about: record.about } : {}),
    ...(record.color ? { color: record.color } : {}),
    created: toTheSecond(new Date(record.created)),
    ...(record.emoji ? { emoji: record.emoji } : {}),
    ...(primary === undefined ? {} : { folder: primary }),
    ...(others.length > 0
      ? { folders: others.map((each) => ({ path: each })) }
      : {}),
    ...(record.icon ? { icon: record.icon } : {}),
    id,
    ...(file?.instructions ? { instructions: file.instructions } : {}),
    ...(file?.instructions && file.file !== PROJECT_FILE_NAME
      ? { instructionsFile: file.file }
      : {}),
    ...(record.legacyId ? { legacyId: record.legacyId } : {}),
    name: record.name,
    ...(file?.others ? { others: file.others } : {}),
    ...(record.retired ? { retired: true } : {}),
  };
}

/**
 * What a folder's instructions file says (`readInstructionsFile`), front
 * matter of anyone else's included, and that file's name; nothing where it
 * has none, the folder is not there, or the file cannot be read just now.
 */
async function readWords(folder: string): Promise<{
  file?: string;
  instructions?: string;
  others?: Record<string, unknown>;
}> {
  try {
    const found = await readInstructionsFile(folder);
    if (found === undefined) {
      return {};
    }
    const stat = await fs.promises.stat(found.file);
    const read = parseProjectFile(found.text, { at: stat.mtime });
    return {
      file: path.basename(found.file),
      ...(read.instructions ? { instructions: read.instructions } : {}),
      ...(read.others ? { others: read.others } : {}),
    };
  } catch {
    return {};
  }
}

/** The ones in use in the order they were made, then the retired ones. */
function inListOrder<T extends Project>(projects: T[]): T[] {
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

/**
 * Takes a project out of the menus. The chats that carry it keep it, since
 * they were about that subject when they were filed and still are.
 */
export function retireProject(projectId: string): Promise<void> {
  return updateProject(projectId, { retired: true });
}

/** Puts a retired project back in the menus, as its Undo does. */
export function restoreProject(projectId: string): Promise<void> {
  return updateProject(projectId, { retired: false });
}

/** What a name becomes: no hash, one space between words, bounded. */
export function projectName(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, "")
    .replaceAll(/\s+/g, " ")
    .trim()
    .slice(0, PROJECT_NAME_MAX)
    .trim();
}

/**
 * Where a new project's folder goes when no other is given: `Projects/` at
 * the top level of the folder the person picked, named for the project.
 */
export function projectsDir(): AbsolutePath {
  return AbsolutePathSchema.parse(
    path.join(getWorkspaceConfig().rootDir, PROJECTS_FOLDER_NAME),
  );
}

/** The `home` of the folder a project named `name` gets in `Projects/`. */
function defaultHome(name: string): string {
  return `${PROJECTS_FOLDER_NAME}/${name}`;
}

/**
 * Changes what the user chose about a project. A new name one project in
 * use already has, or one no folder can take, is refused with a
 * `ProjectNameError`. A new name moves the project's folder too when it is
 * the one the app made for it in `Projects/`, and is refused where
 * `Projects/` already has a folder of that name. Anything left out is left
 * alone. Its other folders are this computer's, in its machine folder.
 */
export async function updateProject(
  projectId: string,
  change: ProjectChange,
): Promise<void> {
  const found = await alone((store) =>
    updateProjectNow(store, projectId, change),
  );
  if (found && change.folders !== undefined) {
    await setProjectFolders(found.id, [
      ...(found.head === undefined ? [] : [found.head]),
      ...change.folders.map((folder) => folder.path),
    ]);
  }
}

/** A name the person typed, or a `ProjectNameError` saying why a folder cannot take it. */
function checkedProjectName(raw: string): string {
  const name = projectName(raw);
  if (name.startsWith(".")) {
    throw new ProjectNameError("Project name can't start with a period");
  }
  const checked = validateFolderName(name, "Project");
  if (checked.isErr()) {
    throw new ProjectNameError(checked.error.message);
  }
  return checked.value;
}

/**
 * What `createProjectNow` did: found a project in use under the name, brought a
 * retired one back (kept as it was, to put back), or made a new one, with its
 * primary folder, and whether this made that folder.
 */
type MadeProject =
  | {
      folder: string;
      project: ListedProject;
      retired: { project: ListedProject; record: ProjectRecord };
      was: "retired";
    }
  | { madeFolder: boolean; folder: string; project: ListedProject; was: "new" }
  | { project: ListedProject; was: "in use" };

async function createProjectNow(
  store: SyncedStore,
  {
    about,
    color,
    emoji,
    folder: given,
    icon,
    instructions: asked,
    name,
  }: {
    about?: string;
    color?: string;
    emoji?: string;
    folder?: string;
    icon?: string;
    instructions?: string;
    name: string;
  },
): Promise<MadeProject> {
  const { rootDir } = getWorkspaceConfig();
  const wanted = checkedProjectName(name);
  const instructions = asked?.trim();
  await store.caughtUp();
  const records = projectRecords(store);
  const projects = await namedProjects(store);
  const existing = projects.find(
    (project) => nameKey(project.name) === nameKey(wanted),
  );
  if (existing && !existing.retired) {
    return { project: existing, was: "in use" };
  }
  // One retired under the name comes back, unless it was over another
  // folder than the one asked for, which makes a project of its own.
  if (
    existing &&
    (given === undefined || existing.folder === path.resolve(given))
  ) {
    const record = records.get(existing.id);
    if (record?.name === undefined) {
      throw new Error(`${existing.name} has no record`);
    }
    const folders = (await readProjectFolders()).get(existing.id) ?? [];
    const folder = primaryFolder(
      { ...record, name: record.name },
      folders,
      rootDir,
    );
    if (folder === undefined) {
      throw new ProjectNameError(
        `“${existing.name}” has no folder on this computer`,
      );
    }
    const { retired: _retired, ...revived } = record;
    await writeProjectRecords(store, [
      {
        id: existing.id,
        record: {
          ...withMark(revived, { emoji, icon }),
          ...(about ? { about } : {}),
          ...(color ? { color } : {}),
        },
      },
    ]);
    if (instructions) {
      await writeInstructionsFile(folder, instructions);
    }
    const { retired: _was, ...project } = existing;
    return {
      folder,
      project: {
        ...project,
        ...(about ? { about } : {}),
        ...(color ? { color } : {}),
        ...markAfter(existing, { emoji, icon }),
        ...(instructions ? { instructions } : {}),
      },
      retired: { project: existing, record },
      was: "retired",
    };
  }
  const folder =
    given === undefined
      ? path.join(rootDir, PROJECTS_FOLDER_NAME, wanted)
      : path.resolve(given);
  if (given !== undefined && !(await isFolder(folder))) {
    throw new Error(`There is no folder at ${folder}`);
  }
  const madeFolder =
    given === undefined &&
    (await fs.promises.mkdir(folder, { recursive: true })) !== undefined;
  const before = madeFolder ? {} : await readWords(folder);
  if (instructions && before.instructions) {
    throw new ProjectNameError(
      `${given === undefined ? `${PROJECTS_FOLDER_NAME}/${wanted}` : folder} already has instructions in its ${before.file ?? PROJECT_FILE_NAME}`,
    );
  }
  const home = homeOf(folder, rootDir);
  const project: ListedProject = {
    ...(about ? { about } : {}),
    ...(color ? { color } : {}),
    created: toTheSecond(new Date()),
    ...markAfter({}, { emoji, icon }),
    folder,
    // An id with a record belonged to a project of its own, retired or
    // deleted, so a new one of the same name does not take its chats.
    id: unusedFolderId(path.basename(folder), new Set(records.keys())),
    ...(instructions ? { instructions } : {}),
    name: wanted,
  };
  await writeProjectRecords(store, [
    {
      id: project.id,
      record: {
        ...(about ? { about } : {}),
        ...(color ? { color } : {}),
        created: utcStamp(project.created),
        ...markAfter({}, { emoji, icon }),
        ...(home === undefined ? { hints: hintsOf(folder) } : { home }),
        name: wanted,
      },
    },
  ]);
  if (instructions) {
    await writeInstructionsFile(folder, instructions);
  }
  return { folder, madeFolder, project, was: "new" };
}

/** Whether there is a folder at `folder`, following a link to one. */
async function isFolder(folder: string): Promise<boolean> {
  return fs.promises.stat(folder).then(
    (stats) => stats.isDirectory(),
    () => false,
  );
}

/**
 * A folder's path from the workspace's top level, as a record's `home`
 * keeps it, for a folder inside the workspace; nothing for any other.
 */
function homeOf(folder: string, rootDir: string): string | undefined {
  return folder !== rootDir && pathIsWithin(folder, rootDir)
    ? path.relative(rootDir, folder).split(path.sep).join("/")
    : undefined;
}

/**
 * What another computer is shown of where a folder outside the workspace
 * was: its name, and its path from the home folder where it is in it.
 */
function hintsOf(folder: string): NonNullable<ProjectRecord["hints"]> {
  const home = os.homedir();
  return {
    folderName: path.basename(folder),
    ...(pathIsWithin(folder, home) && folder !== home
      ? { shownPath: path.relative(home, folder).split(path.sep).join("/") }
      : {}),
  };
}

/** A record with its mark after a change, as {@link markAfter} has it. */
function withMark(
  record: ProjectRecord,
  change: { emoji?: string; icon?: string },
): ProjectRecord {
  const { emoji: _emoji, icon: _icon, ...rest } = record;
  return { ...rest, ...markAfter(record, change) };
}

/**
 * A project's mark after a change: an icon or an emoji, never both, so the
 * one just picked replaces the other. What the change leaves out stays, and
 * an empty one is none.
 */
function markAfter(
  current: { emoji?: string; icon?: string },
  change: { emoji?: string; icon?: string },
): { emoji?: string; icon?: string } {
  if (change.icon) {
    return { icon: change.icon };
  }
  if (change.emoji) {
    return { emoji: change.emoji };
  }
  const emoji = change.emoji ?? current.emoji;
  const icon = change.icon ?? current.icon;
  return { ...(emoji ? { emoji } : {}), ...(icon ? { icon } : {}) };
}

/**
 * Puts back what `createProjectNow` changed: a retired project as it was,
 * its instructions included, or a new one's record gone, with the `AGENTS.md` it wrote and its
 * folder where this made that folder and nothing else is in it. A folder
 * that was there before is never touched.
 */
async function takeBackProject(
  store: SyncedStore,
  made: MadeProject,
): Promise<void> {
  if (made.was === "retired") {
    await writeProjectRecords(store, [
      { id: made.project.id, record: made.retired.record },
    ]);
    if (made.project.instructions !== made.retired.project.instructions) {
      await writeInstructionsFile(
        made.folder,
        made.retired.project.instructions,
      );
    }
    return;
  }
  if (made.was === "new") {
    await store.apply([{ key: made.project.id, t: "del" }]);
    if (!made.madeFolder) {
      return;
    }
    await fs.promises.rm(path.join(made.folder, PROJECT_FILE_NAME), {
      force: true,
    });
    try {
      await fs.promises.rmdir(made.folder);
    } catch {
      // Something of the person's is in it already, so the folder stays.
    }
  }
}

function nameKey(name: string): string {
  return projectName(name).toLowerCase();
}

/**
 * Writes the change to the project, a record read as another project
 * changing that one; nothing for a project not there, and otherwise its id
 * and the folder its folder list on this computer opens with.
 */
async function updateProjectNow(
  store: SyncedStore,
  asked: string,
  change: ProjectChange,
): Promise<{ head: string | undefined; id: string } | undefined> {
  await store.caughtUp();
  const { rootDir } = getWorkspaceConfig();
  const records = projectRecords(store);
  const projectId = projectAliases(records).get(asked) ?? asked;
  const record = records.get(projectId);
  if (record?.name === undefined) {
    return undefined;
  }
  const folders = (await readProjectFolders()).get(projectId) ?? [];
  let primary = primaryFolder(
    { ...record, name: record.name },
    folders,
    rootDir,
  );
  // What the folder list here opens with, which a change to the other
  // folders keeps first.
  let head = folders[0] ?? primary;
  let { home, name } = record;
  if (change.name !== undefined) {
    name = checkedProjectName(change.name);
    const projects = await namedProjects(store);
    const clash = projects.find(
      (entry) =>
        entry.id !== projectId &&
        !entry.retired &&
        nameKey(entry.name) === nameKey(name),
    );
    if (clash) {
      throw new ProjectNameError(
        `There is already a project called “${clash.name}”`,
      );
    }
    if (name !== record.name && home === defaultHome(record.name)) {
      const moved = await moveDefaultFolder(rootDir, record.name, name);
      if (moved) {
        home = defaultHome(name);
        primary = moved.to;
        if (head === moved.from) {
          head = moved.to;
          if (folders.length > 0) {
            await setProjectFolders(projectId, [moved.to, ...folders.slice(1)]);
          }
        }
      }
    }
  }
  const nextRetired = change.retired ?? record.retired;
  const {
    about,
    color,
    emoji: _emoji,
    icon: _icon,
    retired: _retired,
    ...rest
  } = record;
  // Empty takes the line away, as it does for instructions.
  const nextAbout = change.about ?? about;
  const nextColor = change.color ?? color;
  await writeProjectRecords(store, [
    {
      id: projectId,
      record: {
        ...rest,
        ...(nextAbout ? { about: nextAbout } : {}),
        ...(nextColor ? { color: nextColor } : {}),
        ...markAfter(record, change),
        ...(home === undefined ? {} : { home }),
        name,
        ...(nextRetired ? { retired: true } : {}),
      },
    },
  ]);
  if (change.instructions !== undefined) {
    if (primary === undefined) {
      throw new ProjectNameError(`“${name}” has no folder on this computer`);
    }
    if (home !== undefined) {
      await fs.promises.mkdir(primary, { recursive: true });
    }
    await writeInstructionsFile(primary, change.instructions.trim());
  }
  return { head, id: projectId };
}

/**
 * Renames the folder the app made for a project in `Projects/` along with
 * the project. Nothing where that folder is not on this computer, and a
 * `ProjectNameError` where `Projects/` has another folder by the new name.
 */
async function moveDefaultFolder(
  rootDir: string,
  from: string,
  to: string,
): Promise<{ from: string; to: string } | undefined> {
  const dir = path.join(rootDir, PROJECTS_FOLDER_NAME);
  const source = path.join(dir, from);
  const target = path.join(dir, to);
  const [was, taken] = await Promise.all([
    fs.promises.stat(source).catch(() => undefined),
    fs.promises.stat(target).catch(() => undefined),
  ]);
  if (was === undefined) {
    return undefined;
  }
  // A name that differs only in case is the same folder on a disk that does
  // not tell the two apart.
  if (taken !== undefined && taken.ino !== was.ino) {
    throw new ProjectNameError(
      `${PROJECTS_FOLDER_NAME} already has a folder called “${to}”`,
    );
  }
  await fs.promises.rename(source, target);
  return { from: source, to: target };
}
