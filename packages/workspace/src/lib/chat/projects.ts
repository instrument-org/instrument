import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ulid } from "ulid";
import { z } from "zod";

import { type AbsolutePath, AbsolutePathSchema } from "../../schemas/paths";
import {
  createInstructionsFile,
  instructionsFileIn,
  readInstructionsFile,
} from "../instructions-file";
import { realHostPath } from "../host-path";
import { renameWhenAllowed } from "../json-record-file";
import { pathIsWithin } from "../path-is-within";
import { movePermissionPaths } from "../permissions/move-permission-paths";
import { validateFolderName } from "../project-folder-name";
import { forgetMovesAhead, noteMovesAhead } from "../rewrite-stored-paths";
import { replaceTextFile } from "../rewrite-file";
import {
  type SyncedStore,
  SyncedStoreBehindError,
} from "../synced-store/synced-store";
import { utcStamp } from "../utc-stamp";
import { workspacePlaces } from "../workspace-places";
import { tellApp } from "../agent-news";
import { report } from "../reporter";
import {
  findsMovedFolders,
  isFolderUnanswered,
  movedProjectFolders,
} from "./moved-project-folders";
import {
  parseProjectFile,
  PROJECT_FILE_NAME,
  ProjectFileSchema,
  PROJECTS_FOLDER_NAME,
  toTheSecond,
} from "./project-file";
import {
  listProjectHomes,
  readProjectFolders,
  rewriteProjectFolderPaths,
  setProjectFolders,
} from "./project-folders-file";
import {
  type ProjectRecord,
  projectRecords,
  projectsStore,
  writeProjectRecords,
} from "./project-records";

/** How every project's id starts, that of one made from a 1.x project included. */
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
   * Where its primary folder was, from its record, shown on a computer
   * that has no folder for it. Never opens anything.
   */
  hints: z
    .object({
      folderName: z.string().optional(),
      shownPath: z.string().optional(),
    })
    .optional(),
  /**
   * The file its instructions were read from where that is not `AGENTS.md`:
   * `CLAUDE.md`, in a folder with no `AGENTS.md`.
   */
  instructionsFile: z.string().optional(),
  /**
   * Its instructions file could not be read just now, as one a cloud service
   * hasn't brought down yet, so what it says is not known.
   */
  instructionsNotRead: z.literal(true).optional(),
});

export type ListedProject = z.output<typeof ListedProjectSchema>;

/** What the user picks about a project. Anything left out is left alone. */
export interface ProjectChange {
  /** Empty takes it away. */
  about?: string;
  /** Empty takes it away, leaving the color its name gives it. */
  color?: string;
  emoji?: string;
  /**
   * A folder on this computer to be its primary folder, by its absolute
   * path, as Locate… picks one: kept in the workspace's record where it is in
   * the workspace, and only in this computer's folder list otherwise.
   */
  folder?: string;
  /** Its other folders on this computer, after its primary folder. */
  folders?: ProjectFolder[];
  /** A Phosphor icon's name; picking one takes the emoji away, as an emoji takes the icon. */
  icon?: string;
  /** The whole of its `AGENTS.md`; empty takes the file away. */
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
 * otherwise `Projects/<name>` in the Instrument folder (`projectsDir`), made
 * where it is not there yet and taken as it is where it is.
 * A name in use returns that project as it is instead, and is refused with a
 * `ProjectNameError` when instructions or folders were given, which would
 * otherwise be dropped without a word; one retired under that name comes
 * back, with the instructions and folders it had unless new ones are given.
 * Its folder in `Projects/` is made again where it is gone; one that was
 * anywhere else and is not on this computer stays retired, and the name goes
 * to a new project.
 * A folder list that cannot be written takes back the project it was for, so
 * no project is left made without the folders it was made with. `onMade`
 * hears whether the project is new or one retired that came back, and
 * nothing of a name in use.
 */
export async function createProject(
  {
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
  },
  { onMade }: { onMade?: (was: "new" | "retired") => void } = {},
): Promise<ListedProject> {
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
  if (made.was === "in use") {
    return made.project;
  }
  if (made.was === "retired" && folders.length === 0) {
    onMade?.(made.was);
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
  onMade?.(made.was);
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
 *
 * A folder moved outside the app, as in Finder, is followed first
 * (`followMovedFolders`), and one on a disk that is not answering is listed
 * where it was.
 */
export async function listProjects(): Promise<ListedProject[]> {
  await followMovedFolders();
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
 * The id drawn from a folder's name in the workspace's `Projects/`: the one a
 * build before 3.0 gave a folder there with no `.instrument-project`, so a
 * new project there and that build agree on it.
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
 * The id a new project over `folder` takes: the one its name gives
 * (`unusedFolderId`) where the folder is `Projects/<name>` in the workspace,
 * which a build before 3.0 lists as a project, and otherwise one of its own,
 * so two computers making a project over same-named folders elsewhere before
 * either sees the other's never make one record of the two.
 */
function newProjectId(
  folder: string,
  rootDir: string,
  taken: ReadonlySet<string>,
): string {
  const name = path.basename(folder);
  return homeOf(folder, rootDir) === `${PROJECTS_FOLDER_NAME}/${name}`
    ? unusedFolderId(name, taken)
    : `${PROJECT_ID_PREFIX}${ulid()}`;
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
  const { rootDir } = workspacePlaces();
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
  const { rootDir } = workspacePlaces();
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
    ...shownHints(record.hints),
    ...(record.icon ? { icon: record.icon } : {}),
    id,
    ...(file?.instructions ? { instructions: file.instructions } : {}),
    ...(file?.instructions && file.file !== PROJECT_FILE_NAME
      ? { instructionsFile: file.file }
      : {}),
    ...(file?.notRead ? { instructionsNotRead: true as const } : {}),
    ...(record.legacyId ? { legacyId: record.legacyId } : {}),
    name: record.name,
    ...(file?.others ? { others: file.others } : {}),
    ...(record.retired ? { retired: true } : {}),
  };
}

/**
 * What a folder's instructions file says (`readInstructionsFile`), front
 * matter of anyone else's included, and that file's name; nothing where it
 * has none or the folder is not there. `notRead` where the file cannot be
 * read just now, with its name where a cloud service hasn't brought it down
 * yet.
 */
async function readWords(folder: string): Promise<{
  file?: string;
  instructions?: string;
  notRead?: true;
  others?: Record<string, unknown>;
}> {
  // Each read of a disk that never answers would keep a thread for good.
  if (isFolderUnanswered(folder)) {
    return { notRead: true };
  }
  try {
    const found = await readInstructionsFile(folder);
    if (found === undefined) {
      return {};
    }
    // Still in the cloud: listed without what it says, never waited for.
    if ("notAtHand" in found) {
      return { file: path.basename(found.file), notRead: true };
    }
    const stat = await fs.promises.stat(found.file);
    const read = parseProjectFile(found.text, { at: stat.mtime });
    return {
      file: path.basename(found.file),
      ...(read.instructions ? { instructions: read.instructions } : {}),
      ...(read.others ? { others: read.others } : {}),
    };
  } catch {
    return { notRead: true };
  }
}

/** What a record's hints show of where its folder was; nothing where they show nothing. */
function shownHints(
  hints: ProjectRecord["hints"],
): Pick<ListedProject, "hints"> {
  const shown = {
    ...(hints?.folderName ? { folderName: hints.folderName } : {}),
    ...(hints?.shownPath ? { shownPath: hints.shownPath } : {}),
  };
  return Object.keys(shown).length > 0 ? { hints: shown } : {};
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
 * the top level of the Instrument folder, where finished work goes too
 * (`outputDir`), named for the project. That is the folder the person picked
 * for the workspace, or for a workspace kept in the app's own data, the
 * Instrument folder in their home folder.
 */
export function projectsDir(): AbsolutePath {
  const { outputDir, rootDir } = workspacePlaces();
  return AbsolutePathSchema.parse(
    path.join(outputDir ?? rootDir, PROJECTS_FOLDER_NAME),
  );
}

/** The folder a new project called `name` gets when no other is given. */
export function newProjectFolder(name: string): string {
  return path.join(projectsDir(), checkedProjectName(name));
}

/**
 * Changes what the user chose about a project. A new name one project in
 * use already has, or one no folder can take, is refused with a
 * `ProjectNameError`. A new name moves the project's folder too when the
 * app made it for the project in `Projects/` (its record's `madeFolder`),
 * and is refused where `Projects/` already has a folder of that name. A
 * record that does not say so keeps its folder where it is. A new primary folder that
 * is not a folder on this computer is refused too. Anything left out is left
 * alone. Its folders are this computer's, in its machine folder.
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

/**
 * One project as its details show it: as listed, with whether its primary
 * folder is missing here, and the file its instructions are in, by its path,
 * even an empty one. Nothing for an id no project has.
 */
export async function projectDetails(projectId: string): Promise<
  | (ListedProject & {
      instructionsPath?: string;
      missing?: true;
    })
  | undefined
> {
  const project = (await listProjects()).find((each) => each.id === projectId);
  if (project === undefined) {
    return undefined;
  }
  const here = project.folder !== undefined && (await isFolder(project.folder));
  const file =
    here && project.folder !== undefined
      ? await instructionsFileIn(project.folder)
      : undefined;
  return {
    ...project,
    ...(file === undefined ? {} : { instructionsPath: file }),
    ...(here ? {} : { missing: true }),
  };
}

/**
 * Why a project's primary folder is not here, where it is not: `notFound`
 * where this computer has a folder for it that is gone from disk, and
 * `notOnThisComputer` where it has none. Nothing for a folder that is here.
 */
export async function primaryFolderMissing(
  project: Pick<ListedProject, "folder">,
): Promise<"notFound" | "notOnThisComputer" | undefined> {
  if (project.folder === undefined) {
    return "notOnThisComputer";
  }
  return (await isFolder(project.folder)) ? undefined : "notFound";
}

/**
 * The file a project's instructions are in, by its path, made as an empty
 * `AGENTS.md` in its primary folder where that folder has neither an
 * `AGENTS.md` nor a `CLAUDE.md`. A file already there is left as it is. A
 * project with no folder on this computer is refused with a
 * `ProjectNameError`.
 */
export async function createProjectInstructions(
  projectId: string,
): Promise<string> {
  const project = await projectDetails(projectId);
  if (project === undefined) {
    throw new ProjectNameError("That project is gone");
  }
  if (project.folder === undefined || project.missing) {
    throw new ProjectNameError(
      `“${project.name}” has no folder on this computer`,
    );
  }
  return project.instructionsPath ?? createInstructionsFile(project.folder);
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
 * primary folder, whether this made that folder, and whether it wrote the
 * folder's `AGENTS.md`.
 */
type MadeProject =
  | {
      folder: string;
      madeFolder: boolean;
      project: ListedProject;
      retired: { record: ProjectRecord };
      wroteInstructions: boolean;
      was: "retired";
    }
  | {
      folder: string;
      madeFolder: boolean;
      project: ListedProject;
      was: "new";
      wroteInstructions: boolean;
    }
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
  const { rootDir } = workspacePlaces();
  const wanted = checkedProjectName(name);
  const instructions = asked?.trim();
  await store.caughtUp();
  const records = projectRecords(store);
  const projects = await namedProjects(store);
  const named = projects.filter(
    (project) => nameKey(project.name) === nameKey(wanted),
  );
  const inUse = named.find((project) => !project.retired);
  if (inUse) {
    return { project: inUse, was: "in use" };
  }
  // One retired under the name comes back, unless it was over another
  // folder than the one asked for, or over one that is not here and that no
  // new project of its name is given, which makes a project of its own.
  const back = await retiredOver(named, given);
  if (back) {
    const { folder, project: existing } = back;
    const record = records.get(existing.id);
    if (record?.name === undefined) {
      throw new Error(`${existing.name} has no record`);
    }
    if (instructions) {
      await refuseOverInstructions(folder, folder);
    }
    const madeFolder =
      given === undefined &&
      (await fs.promises.mkdir(folder, { recursive: true })) !== undefined;
    const { retired: _retired, ...revived } = record;
    await writeProjectRecords(store, [
      {
        id: existing.id,
        record: {
          ...withMark(revived, { emoji, icon }),
          ...(about ? { about } : {}),
          ...(color ? { color } : {}),
          ...(madeFolder ? { madeFolder } : {}),
        },
      },
    ]);
    if (instructions) {
      await writeInstructionsFile(folder, instructions);
    }
    const { retired: _was, ...project } = existing;
    return {
      folder,
      madeFolder,
      project: {
        ...project,
        ...(about ? { about } : {}),
        ...(color ? { color } : {}),
        ...markAfter(existing, { emoji, icon }),
        ...(instructions ? { instructions } : {}),
      },
      retired: { record },
      was: "retired",
      wroteInstructions: Boolean(instructions),
    };
  }
  const folder =
    given === undefined ? newProjectFolder(wanted) : path.resolve(given);
  if (given !== undefined && !(await isFolder(folder))) {
    throw new Error(`There is no folder at ${folder}`);
  }
  const madeFolder =
    given === undefined &&
    (await fs.promises.mkdir(folder, { recursive: true })) !== undefined;
  if (instructions && !madeFolder) {
    await refuseOverInstructions(
      folder,
      given === undefined ? `${PROJECTS_FOLDER_NAME}/${wanted}` : folder,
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
    id: newProjectId(folder, rootDir, new Set(records.keys())),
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
        ...(madeFolder ? { madeFolder: true } : {}),
        name: wanted,
      },
    },
  ]);
  if (instructions) {
    await writeInstructionsFile(folder, instructions);
  }
  return {
    folder,
    madeFolder,
    project,
    was: "new",
    wroteInstructions: Boolean(instructions),
  };
}

/**
 * The first of the retired projects of a name that a new one is, with its
 * folder: over the folder given, or with none given, one whose folder is on
 * this computer or is the one a new project of its name gets
 * (`newProjectFolder`), which can be made again.
 */
async function retiredOver(
  retired: readonly ListedProject[],
  given: string | undefined,
): Promise<{ folder: string; project: ListedProject } | undefined> {
  for (const project of retired) {
    const { folder } = project;
    if (
      folder !== undefined &&
      (given === undefined
        ? folder === newProjectFolder(project.name) || (await isFolder(folder))
        : folder === path.resolve(given))
    ) {
      return { folder, project };
    }
  }
  return undefined;
}

/**
 * Refuses, with a `ProjectNameError` naming the folder as `shown`, to write
 * instructions into a folder that has an `AGENTS.md` or a `CLAUDE.md`
 * already, which are the person's.
 */
async function refuseOverInstructions(
  folder: string,
  shown: string,
): Promise<void> {
  const file = await instructionsFileIn(folder);
  if (file !== undefined) {
    throw new ProjectNameError(
      `${shown} already has instructions in its ${path.basename(file)}`,
    );
  }
}

/**
 * Writes `instructions` as the whole of the folder's instructions file, the
 * one they are read from (`instructionsFileIn`), or a new `AGENTS.md` where
 * it has neither, and takes that file away when they are empty.
 */
async function writeInstructionsFile(
  folder: string,
  instructions: string,
): Promise<void> {
  const file =
    (await instructionsFileIn(folder)) ?? path.join(folder, PROJECT_FILE_NAME);
  const wanted = instructions.trim();
  if (wanted === "") {
    await fs.promises.rm(file, { force: true });
    return;
  }
  await replaceTextFile(file, `${wanted}\n`);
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
 * Puts back what `createProjectNow` changed: a retired project as it was, or
 * a new one's record gone, each without the `AGENTS.md` it wrote, and without
 * its folder where this made that folder and nothing else is in it. A
 * folder that was there before keeps everything but that file.
 */
async function takeBackProject(
  store: SyncedStore,
  made: MadeProject,
): Promise<void> {
  if (made.was === "in use") {
    return;
  }
  if (made.wroteInstructions) {
    await fs.promises.rm(path.join(made.folder, PROJECT_FILE_NAME), {
      force: true,
    });
  }
  if (made.was === "retired") {
    await writeProjectRecords(store, [
      { id: made.project.id, record: made.retired.record },
    ]);
  } else {
    await store.apply([{ key: made.project.id, t: "del" }]);
  }
  if (made.madeFolder) {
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
  const { rootDir, workspaceMachineDir } = workspacePlaces();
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
  // Every check comes before the first write, so a change refused for one
  // part writes none of it.
  const located =
    change.folder === undefined ? undefined : path.resolve(change.folder);
  if (located !== undefined && !(await isFolder(located))) {
    throw new ProjectNameError(`There is no folder at ${located}`);
  }
  const name =
    change.name === undefined ? record.name : checkedProjectName(change.name);
  if (change.name !== undefined) {
    const clash = (await namedProjects(store)).find(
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
  }
  if (change.instructions !== undefined && (located ?? primary) === undefined) {
    throw new ProjectNameError(`“${name}” has no folder on this computer`);
  }
  // What the folder list here opens with, which a change to the other
  // folders keeps first.
  let head = folders[0] ?? primary;
  let { hints, home, madeFolder } = record;
  if (located !== undefined) {
    primary = located;
    head = located;
    home = homeOf(located, rootDir);
    hints = home === undefined ? hintsOf(located) : undefined;
    madeFolder = undefined;
    await setProjectFolders(projectId, [
      located,
      ...folders.slice(1).filter((each) => each !== located),
    ]);
  }
  const madeIn =
    name === record.name || primary === undefined || !madeFolder
      ? undefined
      : defaultFolderParent(primary, record.name, rootDir);
  const moved =
    madeIn === undefined
      ? undefined
      : await moveDefaultFolder(madeIn, record.name, name);
  if (moved) {
    // Before anything else can be asked of the folder: a rule closing one
    // inside it holds only at the path it names.
    const areRulesWritten = await movePermissionPaths([moved]).then(
      () => true,
      (error: unknown) => {
        report(error);
        return false;
      },
    );
    tellApp({ ...moved, type: "projectFolderMoved" });
    primary = moved.to;
    if (home === undefined) {
      hints = hintsOf(moved.to);
    } else {
      home = homeOf(moved.to, rootDir);
    }
    if (head === moved.from) {
      head = moved.to;
      if (folders.length > 0) {
        await setProjectFolders(projectId, [moved.to, ...folders.slice(1)]);
      }
    }
    if (areRulesWritten) {
      logProblems(forgetMovesAhead(workspaceMachineDir, [moved]));
    }
  }
  const nextRetired = change.retired ?? record.retired;
  const {
    about,
    color,
    emoji: _emoji,
    hints: _hints,
    home: _home,
    icon: _icon,
    madeFolder: _madeFolder,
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
        ...(hints === undefined ? {} : { hints }),
        ...(home === undefined ? {} : { home }),
        ...(madeFolder ? { madeFolder } : {}),
        name,
        ...(nextRetired ? { retired: true } : {}),
      },
    },
  ]);
  if (change.instructions !== undefined && primary !== undefined) {
    if (home !== undefined) {
      await fs.promises.mkdir(primary, { recursive: true });
    }
    await writeInstructionsFile(primary, change.instructions);
  }
  return { head, id: projectId };
}

/**
 * Keeps each project, retired ones included, on its folders on this computer
 * after moves, made in Files or outside the app, `where` answering where a
 * path is now.
 *
 * A folder in the workspace is every computer's, so its record's `home`
 * follows it, and goes once the folder leaves the workspace. One that comes
 * into the workspace is made a `home` only where the app made the folder:
 * another computer can have a folder of its own for any other project, which
 * a `home` would take that computer off.
 *
 * A move `found` on the disk, rather than made here, can be another
 * computer's rename of the project, whose folder arrived before its record.
 * So its `home` is stamped just past the record it changes, and any change
 * made to the project since on another computer stands over it, name and all.
 */
export async function moveProjectFolders(
  where: (hostPath: string) => string,
  { found = false }: { found?: boolean } = {},
): Promise<void> {
  const { rootDir } = workspacePlaces();
  await alone(async (store) => {
    const before = await readProjectFolders();
    await rewriteProjectFolderPaths(where);
    // A project whose folder here moved while its record has yet to arrive
    // from another computer: the record's `home` would name the old place.
    const known = projectRecords(store);
    if (
      [...before].some(
        ([id, paths]) =>
          !known.has(id) && paths.some((each) => where(each) !== each),
      )
    ) {
      await store.caughtUp();
    }
    const moved = [...projectRecords(store)].flatMap(([id, record]) => {
      const primary =
        record.name === undefined
          ? undefined
          : primaryFolder(
              { ...record, name: record.name },
              before.get(id) ?? [],
              rootDir,
            );
      if (primary === undefined || where(primary) === primary) {
        return [];
      }
      const folder = where(primary);
      const home =
        record.home !== undefined || record.madeFolder
          ? (homeOf(folder, rootDir) ??
            homeOf(realHostPath(folder), realHostPath(rootDir)))
          : undefined;
      return home === record.home
        ? []
        : [{ folder, home, id, was: record.home }];
    });
    if (moved.length === 0) {
      return;
    }
    const folders = await readProjectFolders();
    for (const { folder, home, id } of moved) {
      if (home === undefined && folders.get(id)?.[0] !== folder) {
        await setProjectFolders(id, [
          folder,
          ...(folders.get(id) ?? []).slice(1),
        ]);
      }
    }
    await store.caughtUp();
    const records = projectRecords(store);
    await writeProjectRecords(
      store,
      moved.flatMap(({ folder, home, id, was }) => {
        const record = records.get(id);
        // Another computer has pointed it at another folder since.
        if (!record || record.home !== was) {
          return [];
        }
        const { hints: _hints, home: _home, ...rest } = record;
        const changedAt = found ? store.changedAt(id) : undefined;
        return [
          {
            ...(changedAt && { at: changedAt.getTime() + 1 }),
            id,
            record: {
              ...rest,
              ...(home === undefined ? { hints: hintsOf(folder) } : { home }),
            },
          },
        ];
      }),
    );
  });
}

/** The look for moved folders under way, which every list asked for meanwhile waits on. */
let followingMoved: Promise<void> | undefined;

/**
 * Keeps each project on its folders where they were moved outside the app,
 * as `moveProjectFolders` does for a move made in Files. Nothing else kept
 * by path follows, the folder rules and the chats' grants above all. A look
 * that fails leaves the folders as not found, for the next to try again. A
 * folder that takes too long to answer is waited for no longer, and followed
 * when it does.
 */
async function followMovedFolders(): Promise<void> {
  followingMoved ??= (async () => {
    try {
      if (findsMovedFolders()) {
        await listOtherComputersHomes();
      }
      const moved = await movedProjectFolders(followMoves);
      if (moved.size > 0) {
        await followMoves(moved);
      }
    } catch (error) {
      report(error);
    } finally {
      followingMoved = undefined;
    }
  })();
  await followingMoved;
}

/** Lists here the folder in the workspace of each project that has one, where this computer has no folder listed for it (`listProjectHomes`). */
async function listOtherComputersHomes(): Promise<void> {
  const { rootDir } = workspacePlaces();
  const homes = new Map(
    [...projectRecords(await projectsStore())].flatMap(
      ([id, { home, name }]) =>
        home === undefined || name === undefined
          ? []
          : [[id, path.join(rootDir, ...home.split("/"))] as const],
    ),
  );
  await listProjectHomes(homes);
}

/** Moves the projects' folders to where they were found, by their old paths. */
async function followMoves(moved: ReadonlyMap<string, string>): Promise<void> {
  try {
    // Before the folder lists are written: where the records can't be
    // yet, a list that went ahead would leave `home` on the old place.
    await (await projectsStore()).caughtUp();
    await moveProjectFolders((hostPath) => moved.get(hostPath) ?? hostPath, {
      found: true,
    });
  } catch (error) {
    if (!(error instanceof SyncedStoreBehindError)) {
      throw error;
    }
  }
}

/**
 * The `Projects/` a project's primary folder is in, named for the project:
 * the one in the Instrument folder (`projectsDir`), or the workspace's,
 * where builds before 3.0 made every project's folder. Nothing for any
 * other folder, which a rename leaves where it is.
 */
function defaultFolderParent(
  primary: string,
  name: string,
  rootDir: string,
): string | undefined {
  return [projectsDir(), path.join(rootDir, PROJECTS_FOLDER_NAME)].find(
    (parent) => primary === path.join(parent, name),
  );
}

/**
 * Renames the folder the app made for a project in `dir`, a `Projects/`,
 * along with the project. Nothing where that folder is not on this
 * computer, and a `ProjectNameError` where `dir` has another folder by the
 * new name. The move is noted on this computer first (`noteMovesAhead`), so
 * where the host ends before the rules and the project's folders say where it
 * went, its next run writes them (`followMovesAhead`).
 */
async function moveDefaultFolder(
  dir: string,
  from: string,
  to: string,
): Promise<{ from: string; to: string } | undefined> {
  const source = path.join(dir, from);
  const target = path.join(dir, to);
  const [was, taken] = await Promise.all([
    fs.promises.stat(source, { bigint: true }).catch(() => undefined),
    fs.promises.stat(target, { bigint: true }).catch(() => undefined),
  ]);
  if (was === undefined) {
    return undefined;
  }
  // A name that differs only in case is the same folder on a disk that does
  // not tell the two apart. The ids are whole, since a number rounds an
  // NTFS one.
  if (taken !== undefined && taken.ino !== was.ino) {
    throw new ProjectNameError(
      `${PROJECTS_FOLDER_NAME} already has a folder called “${to}”`,
    );
  }
  const move = { from: source, to: target };
  const { workspaceMachineDir } = workspacePlaces();
  logProblems(noteMovesAhead(workspaceMachineDir, [move]));
  try {
    await renameWhenAllowed(source, target);
  } catch (error) {
    logProblems(forgetMovesAhead(workspaceMachineDir, [move]));
    throw error;
  }
  return move;
}

function logProblems(problems: readonly string[]) {
  for (const problem of problems) {
    console.error(`Project folder's move: ${problem}`);
  }
}
