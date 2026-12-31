import { type WorkspaceAppsConfig } from "../types";
import { type IFileSystem } from "just-bash";
import fs from "node:fs/promises";
import path from "node:path";

import {
  CLAUDE_FILE_NAME,
  MEMORY_FOLDER_NAME,
  PROJECT_FILE_NAME,
} from "../constants";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type SkillTextChange } from "../schemas/text-edit";
import {
  beginTurn,
  endTurn,
  type TurnId,
  type TurnKey,
  TurnTrackers,
} from "./turn-context";
import { workspacePlaces } from "./workspace-places";
import { skillTextChange } from "./skill-text-change";
import { getWorkspaceSkillsDir } from "./workspace-skills-dir";

/**
 * The parts of a person's setup a turn can change that outlast the chat: a
 * skill (a folder in `Skills/`), an app (a record in the apps store, which
 * only `instrument app` writes), a project (a record in the projects store,
 * over a folder whose instructions file is what it says), a memory (a file
 * in `Memory/`). A skill and a memory are named the way their folder or
 * file is, an app by its slug, and a project by its id. `instructions` is the
 * workspace's own instructions file, which every chat follows
 * ({@link WORKSPACE_INSTRUCTIONS}).
 */
export type SetupKind = "app" | "instructions" | "memory" | "skill" | "project";

/** The one item of the `instructions` kind, by the name a change to it has. */
export const WORKSPACE_INSTRUCTIONS = "workspace";

/** The kinds that are items in one folder of the person's. */
export type FolderSetupKind = Exclude<
  SetupKind,
  "app" | "instructions" | "project"
>;

/**
 * The files in a project's own folder, or at the workspace's top level, that
 * are a change to its instructions when written: they are read from the
 * first of them there.
 */
export const INSTRUCTION_FILES = [PROJECT_FILE_NAME, CLAUDE_FILE_NAME] as const;

/**
 * Where each kind in a folder lives, how a name in its folder is an item, the
 * file that says what it is, and what makes the item there: a skill folder
 * without its `SKILL.md` is not a skill.
 */
export const SETUP_KINDS: Record<
  FolderSetupKind,
  {
    folder: () => string;
    /** The item a name directly in the folder is, if any. */
    itemOf: (entry: string) => string | undefined;
    /** The marker's path inside the folder. */
    marker: (name: string) => string;
    /** The path inside the folder whose presence makes the item there. */
    presence: (name: string) => string;
  }
> = {
  memory: {
    // Not `memoryDir()`: the memory store's module reaches the session
    // schemas, which reach this one.
    folder: () => path.join(workspacePlaces().rootDir, MEMORY_FOLDER_NAME),
    itemOf: (entry) => (entry.endsWith(".md") ? entry.slice(0, -3) : undefined),
    marker: (name) => `${name}.md`,
    presence: (name) => `${name}.md`,
  },
  skill: {
    folder: () => getWorkspaceSkillsDir(),
    itemOf: (entry) => entry,
    marker: (name) => `${name}/SKILL.md`,
    presence: (name) => `${name}/SKILL.md`,
  },
};

/** One item of the setup this turn wrote to, and whether it was there first. */
export interface SetupTouch {
  existedBefore: boolean;
  kind: SetupKind;
  name: string;
  /** An app's, which is what it is known by: two accounts of one service share a name. */
  slug?: string;
  /**
   * For a change seen by comparing the setup folders before and after a
   * program ran, rather than written by the turn: when the picture from
   * before was taken, in milliseconds since the epoch.
   */
  seenSince?: number;
  /** For a skill that was there: its `SKILL.md` before the change, where it could be read. */
  skillText?: string;
}

type ProjectFieldChange = SessionMessageDataPart.ProjectFieldChange;
type ProjectLooks = SessionMessageDataPart.ChangedProjectLooks;

export interface SetupChange {
  change: "added" | "changed" | "removed";
  /** A memory `instrument memory` saved or forgot: its text on either side of the turn. */
  memory?: MemoryTexts;
  /** What a command changed about a project, each with its value from before the turn. */
  fields?: ProjectFieldChange[];
  /** The other folders a command gave a project or took out of it, as the shell spells them. */
  folders?: ProjectFolderChanges;
  /** A project's id, or an app's slug. */
  id?: string;
  /** Set where the turn wrote to a project's instructions file. */
  instructions?: true;
  kind: SetupKind;
  name: string;
  /** A project a command changed or made, as it looked before the turn and after. */
  project?: ProjectLooks;
  /** What a skill the turn made is for, or what the turn changed in what it says. */
  skill?: SkillTextChange;
}

interface ProjectFolderChanges {
  added: string[];
  removed: string[];
}

/** A memory's text on either side of the turn, `null` for none. */
interface MemoryTexts {
  after: string | null;
  before: string | null;
}

interface TurnTracker {
  /** What `instrument memory` saved or forgot, by the memory's name. */
  memoryTexts: Map<string, MemoryTexts>;
  /** What `instrument projects` set, by the project's id and then by field. */
  fields: Map<string, Map<ProjectFieldChange["field"], ProjectFieldChange>>;
  /** What `instrument projects` did to a project's other folders, by its id. */
  folders: Map<string, ProjectFolderChanges>;
  /** The projects whose instructions file was written to, by id. */
  instructions: Set<string>;
  /** How each project a command changed or made looked before the turn and now, by its id. */
  looks: Map<string, ProjectLooks>;
  /** By `kind:name`, an app by `app:slug`; the first touch says whether the item was there before. */
  touched: Map<string, SetupTouch>;
  turnId: TurnId;
}

/** The turns being tracked, by chat and session. */
const TURNS = new TurnTrackers<TurnTracker>();

/**
 * The last turn to write each item of the setup itself, and when, by
 * the key `touched` has it by, so a change a program's turn only saw can be left to the turn
 * that wrote it.
 */
const LAST_WRITES = new Map<string, { at: number; turnId: TurnId }>();

/**
 * Set in the bash worker, which has no turns of its own: each touch goes to
 * the main thread, where the turn that ran the command records it.
 */
let forwardTouch: ((touch: SetupTouch) => void) | undefined;

export function setSetupTouchForwarder(next: (touch: SetupTouch) => void) {
  forwardTouch = next;
}

export function beginSetupChangeTracking(turn: TurnKey): void {
  const turnId = beginTurn(turn);
  TURNS.begin(turn, {
    fields: new Map(),
    folders: new Map(),
    instructions: new Set(),
    memoryTexts: new Map(),
    looks: new Map(),
    touched: new Map(),
    turnId,
  });
}

/**
 * Records that the turn running now changed one item of the setup: a write
 * through the agent's own shell or file tools, one of our commands, or what a
 * program the turn ran was seen to change (`setup-snapshot.ts`). A change the
 * person or another chat made is not recorded, unless it landed while this
 * turn's program ran, when it cannot be told apart. The one exception is a
 * change another turn wrote itself in that time, which is that turn's alone.
 */
export function recordSetupTouch(touch: SetupTouch): void {
  if (forwardTouch) {
    forwardTouch(touch);
    return;
  }
  const tracker = TURNS.current();
  if (!tracker) {
    return;
  }
  const key = `${touch.kind}:${touch.slug ?? touch.name}`;
  const { seenSince, ...written } = touch;
  if (seenSince === undefined) {
    LAST_WRITES.set(key, { at: Date.now(), turnId: tracker.turnId });
  } else {
    const last = LAST_WRITES.get(key);
    if (last && last.turnId !== tracker.turnId && last.at >= seenSince) {
      return;
    }
  }
  if (!tracker.touched.has(key)) {
    tracker.touched.set(key, written);
  }
  // A project is touched here only by a write to its folder's instructions;
  // what a command sets about it is recorded as such.
  if (touch.kind === "project") {
    tracker.instructions.add(touch.name);
  }
}

/**
 * Records that a command gave a project another folder, or took one out of
 * it, in the turn running now.
 */
export function recordProjectFolder(
  id: string,
  change: "added" | "removed",
  folder: string,
): void {
  const tracker = TURNS.current();
  if (!tracker) {
    return;
  }
  const folders = tracker.folders.get(id) ?? { added: [], removed: [] };
  folders[change].push(folder);
  tracker.folders.set(id, folders);
  const key = `project:${id}`;
  if (!tracker.touched.has(key)) {
    tracker.touched.set(key, {
      existedBefore: true,
      kind: "project",
      name: id,
    });
  }
}

/**
 * Records what a command set about one project in the turn running now, or
 * that it made one (`before` absent), as a touch of the project, the fields
 * it changed and how it looked on either side. A second change to a field
 * keeps the value from before the first, and a second change to a project
 * its look from before the first, so the note says what the turn did as a
 * whole.
 */
export function recordProjectChange(
  project: ProjectLooks,
  changes: readonly ProjectFieldChange[],
): void {
  const tracker = TURNS.current();
  if (!tracker) {
    return;
  }
  const fields =
    tracker.fields.get(project.id) ??
    new Map<ProjectFieldChange["field"], ProjectFieldChange>();
  const looks = tracker.looks.get(project.id);
  const before = looks ? looks.before : project.before;
  for (const change of changes) {
    const first = fields.get(change.field);
    fields.set(
      change.field,
      first === undefined
        ? change
        : // The changes of one key are of one field, so the first's `before`
          // is of this change's kind.
          ({ ...change, before: first.before } as ProjectFieldChange),
    );
  }
  tracker.fields.set(project.id, fields);
  tracker.looks.set(project.id, {
    after: project.after,
    ...(before ? { before } : {}),
    id: project.id,
  });
  const key = `project:${project.id}`;
  if (!tracker.touched.has(key)) {
    tracker.touched.set(key, {
      existedBefore: project.before !== undefined,
      kind: "project",
      name: project.id,
    });
  }
}

/**
 * Records what `instrument memory` saved or forgot in the turn running now:
 * a touch of the memory, and its text before and after. A second change to
 * the same memory keeps the text from before the first, so the card says
 * what the turn did as a whole and Undo goes back to before it.
 */
export function recordMemoryChange(name: string, texts: MemoryTexts): void {
  const tracker = TURNS.current();
  if (!tracker) {
    return;
  }
  const first = tracker.memoryTexts.get(name);
  tracker.memoryTexts.set(name, {
    after: texts.after,
    before: first ? first.before : texts.before,
  });
  const key = `memory:${name}`;
  if (!tracker.touched.has(key)) {
    tracker.touched.set(key, {
      existedBefore: texts.before !== null,
      kind: "memory",
      name,
    });
  }
}

/**
 * What the turn's writes did, by comparing each item it touched as it is now
 * against whether it was there before its first write. Ends the tracking.
 */
export async function consumeSetupChanges(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  turn: TurnKey,
): Promise<SetupChange[]> {
  const tracker = TURNS.take(turn);
  endTurn(turn);
  if (!tracker) {
    return [];
  }
  const touches = [...tracker.touched.values()];
  // A project is named by its id until here, where it takes the name the
  // turn left it with.
  const projectNames = touches.some((touch) => touch.kind === "project")
    ? await currentProjectNames()
    : new Map<string, string>();
  const titles = touches.some((touch) => touch.kind === "app")
    ? await currentAppTitles(apps)
    : new Map<string, string>();
  const changes = await Promise.all(
    touches.map(async (touch) => {
      const exists =
        touch.kind === "project"
          ? projectNames.has(touch.name)
          : await setupItemExists(touch.kind, touch.name);
      const change: SetupChange["change"] | undefined = touch.existedBefore
        ? exists
          ? "changed"
          : "removed"
        : exists
          ? "added"
          : undefined;
      if (!change) {
        return [];
      }
      const fields =
        change === "changed" && touch.kind === "project"
          ? [...(tracker.fields.get(touch.name)?.values() ?? [])].filter(
              (field) => field.before !== field.after,
            )
          : [];
      const looks =
        touch.kind === "project" && change !== "removed"
          ? tracker.looks.get(touch.name)
          : undefined;
      // A project the turn made had no look before it.
      const project =
        looks && change === "added"
          ? { after: looks.after, id: looks.id }
          : looks;
      const memory =
        touch.kind === "memory"
          ? tracker.memoryTexts.get(touch.name)
          : undefined;
      const folders =
        touch.kind === "project" ? tracker.folders.get(touch.name) : undefined;
      const skill =
        touch.kind === "skill" && change !== "removed"
          ? skillTextChange({
              after: await setupItemText("skill", touch.name),
              before: change === "added" ? null : touch.skillText,
            })
          : undefined;
      return [
        {
          change,
          ...(fields.length > 0 ? { fields } : {}),
          ...(folders ? { folders } : {}),
          ...(touch.kind === "project" ? { id: touch.name } : {}),
          ...(touch.slug === undefined ? {} : { id: touch.slug }),
          ...(touch.kind === "project" && tracker.instructions.has(touch.name)
            ? { instructions: true as const }
            : {}),
          kind: touch.kind,
          ...(memory ? { memory } : {}),
          name:
            touch.kind === "project"
              ? (projectNames.get(touch.name) ??
                looks?.after.name ??
                tracker.looks.get(touch.name)?.before?.name ??
                touch.name)
              : (titles.get(touch.slug ?? "") ?? touch.name),
          ...(project ? { project } : {}),
          ...(skill ? { skill } : {}),
        },
      ];
    }),
  );
  return changes
    .flat()
    .toSorted(
      (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name),
    );
}

/** Each app's title now, by its slug, which says which account one is. */
async function currentAppTitles(
  apps: Pick<WorkspaceAppsConfig, "connections">,
): Promise<Map<string, string>> {
  // Imported when asked, as the projects' module is.
  const { appTitles } = await import("./apps/titles");
  return new Map(
    [...(await appTitles(apps))].map(([slug, { title }]) => [slug, title]),
  );
}

/** Each project's name now, by its id, retired ones included. */
async function currentProjectNames(): Promise<Map<string, string>> {
  // Imported when asked: the projects' module reaches this one through the
  // synced stores and the session schemas.
  const { listProjects } = await import("./chat/projects");
  return new Map(
    (await listProjects()).map((project) => [project.id, project.name]),
  );
}

/** Whether an item of that kind and name is there now. */
async function setupItemExists(
  kind: Exclude<SetupKind, "project">,
  name: string,
) {
  if (kind === "app") {
    // Only `instrument app` touches an app, writing it, and no turn removes
    // one, so an app touched is an app there.
    return true;
  }
  if (kind === "instructions") {
    // Clearing them is a change to them, not the end of them.
    return true;
  }
  const { folder, presence } = SETUP_KINDS[kind];
  return fs.stat(path.join(folder(), presence(name))).then(
    (stats) => stats.isFile(),
    () => false,
  );
}

/** The file that says what an item is, as it reads now. */
async function setupItemText(
  kind: FolderSetupKind,
  name: string,
): Promise<string | undefined> {
  const file = path.join(
    SETUP_KINDS[kind].folder(),
    SETUP_KINDS[kind].marker(name),
  );
  // oxlint-disable-next-line studio/no-read-error-as-missing -- any failure means the text is unknown, which the card says nothing of
  return fs.readFile(file, "utf8").catch(() => undefined);
}

/** A setup folder as a mounted filesystem names it. */
export interface SetupFolder {
  kind: FolderSetupKind;
  /**
   * The folder as the delegate is handed paths, without a trailing slash:
   * `""` when the mount is the folder itself.
   */
  root: string;
}

/**
 * A folder whose instructions file is part of the setup, as a mounted
 * filesystem names it: a project's own, by the project's id, or the
 * workspace's top level ({@link WORKSPACE_INSTRUCTIONS}).
 */
export interface InstructionsFolder {
  kind: "instructions" | "project";
  name: string;
  /** As {@link SetupFolder}'s `root`. */
  root: string;
}

/** A path as the delegate is handed it, without a trailing slash, `""` for its top. */
function normalized(given: string): string {
  return path.posix.normalize(`/${given}`).replace(/\/+$/, "");
}

/**
 * Records every write a mounted filesystem makes into a setup folder,
 * without changing how it reads or writes. Before each write it checks
 * whether the item written to was there, so what the turn did is read off
 * its own writes rather than off a picture of the whole folder, which would
 * credit the turn with anyone else's changes made meanwhile.
 *
 * A write aimed at the folder itself names no item: removing the folder
 * touches each item in it, and copying or moving something into it touches
 * the item named after what was copied.
 *
 * A project's own folder is where its lasting files go, so only a write to
 * its instructions file, or the folder removed or moved away whole (or a
 * folder holding it), is a change to the project. The workspace's top level
 * is the same, for the instructions every chat follows.
 */
export function setupTrackingFs(
  delegate: IFileSystem,
  folders: readonly SetupFolder[],
  instructed: readonly InstructionsFolder[] = [],
): IFileSystem {
  const presenceOf = (folder: SetupFolder, name: string) =>
    `${folder.root}/${SETUP_KINDS[folder.kind].presence(name)}`;

  /** The folder a path is in, and the item it names there ("" for the folder itself). */
  const locate = (given: string) => {
    const target = normalized(given);
    for (const folder of folders) {
      if (target === folder.root) {
        return { folder, name: "" };
      }
      if (target.startsWith(`${folder.root}/`)) {
        const entry = target.slice(folder.root.length + 1).split("/")[0] ?? "";
        return { folder, name: SETUP_KINDS[folder.kind].itemOf(entry) };
      }
    }
    return undefined;
  };

  /** The projects and workspace instructions a write to `given` changes, as touches. */
  const instructionsTouches = (
    given: string,
    { into, removing }: { into?: string; removing?: boolean },
  ): SetupTouch[] => {
    const target = normalized(given);
    const instructions = (name: string) =>
      INSTRUCTION_FILES.some((file) => file === name);
    return instructed
      .filter(
        ({ root }) =>
          (path.posix.dirname(target) === (root || "/") &&
            instructions(path.posix.basename(target))) ||
          (into !== undefined &&
            target === root &&
            instructions(path.posix.basename(into))) ||
          (removing === true &&
            (target === root || root.startsWith(`${target}/`))),
      )
      .map(
        ({ kind, name }): SetupTouch => ({
          existedBefore: true,
          kind,
          name,
        }),
      );
  };

  const touchOf = async (
    folder: SetupFolder,
    name: string | undefined,
  ): Promise<SetupTouch | undefined> => {
    if (name === undefined || name === "" || name === ".") {
      return undefined;
    }
    const presence = presenceOf(folder, name);
    const existedBefore = await delegate.exists(presence);
    const skillText =
      existedBefore && folder.kind === "skill"
        ? // oxlint-disable-next-line studio/no-read-error-as-missing -- any failure means the text is unknown, which the card says nothing of
          await delegate.readFile(presence).catch(() => undefined)
        : undefined;
    return {
      existedBefore,
      kind: folder.kind,
      name,
      ...(skillText !== undefined && { skillText }),
    };
  };

  /** What a write to `target` touches, read before the write runs. */
  const touchesOf = async (
    target: string,
    { into, removing }: { into?: string; removing?: boolean } = {},
  ): Promise<SetupTouch[]> => {
    const touches = instructionsTouches(target, {
      ...(into === undefined ? {} : { into }),
      ...(removing === undefined ? {} : { removing }),
    });
    const found = locate(target);
    if (!found) {
      return touches;
    }
    if (found.name !== "") {
      const touch = await touchOf(found.folder, found.name);
      return touch ? [...touches, touch] : touches;
    }
    // Into the folder itself: the item is named after what arrives.
    if (into !== undefined) {
      const touch = await touchOf(
        found.folder,
        SETUP_KINDS[found.folder.kind].itemOf(path.posix.basename(into)),
      );
      return touch ? [...touches, touch] : touches;
    }
    return touches;
  };

  const tracked = async <T>(
    targets: { into?: string; path: string; removing?: boolean }[],
    run: () => Promise<T>,
  ): Promise<T> => {
    const touches = (
      await Promise.all(targets.map((each) => touchesOf(each.path, each)))
    ).flat();
    const result = await run();
    for (const touch of touches) {
      recordSetupTouch(touch);
    }
    return result;
  };

  const readFileBytes = delegate.readFileBytes?.bind(delegate);
  const readdirWithFileTypes = delegate.readdirWithFileTypes?.bind(delegate);
  const createExclusive = delegate.createExclusive?.bind(delegate);
  const wrapped: IFileSystem = {
    appendFile: (...args) =>
      tracked([{ path: args[0] }], () => delegate.appendFile(...args)),
    chmod: (...args) =>
      tracked([{ path: args[0] }], () => delegate.chmod(...args)),
    cp: (...args) =>
      tracked([{ into: args[0], path: args[1] }], () => delegate.cp(...args)),
    exists: (...args) => delegate.exists(...args),
    getAllPaths: () => delegate.getAllPaths(),
    link: (...args) =>
      tracked([{ into: args[0], path: args[1] }], () => delegate.link(...args)),
    lstat: (...args) => delegate.lstat(...args),
    mkdir: (...args) =>
      tracked([{ path: args[0] }], () => delegate.mkdir(...args)),
    mv: (...args) =>
      tracked(
        [
          { path: args[0], removing: true },
          { into: args[0], path: args[1] },
        ],
        () => delegate.mv(...args),
      ),
    readdir: (...args) => delegate.readdir(...args),
    readFile: (...args) => delegate.readFile(...args),
    readFileBuffer: (...args) => delegate.readFileBuffer(...args),
    readlink: (...args) => delegate.readlink(...args),
    realpath: (...args) => delegate.realpath(...args),
    resolvePath: (...args) => delegate.resolvePath(...args),
    rm: async (...args) => {
      const found = locate(args[0]);
      // Removing the folder itself removes every item in it.
      const names =
        found?.name === ""
          ? await delegate.readdir(found.folder.root || "/").catch(() => [])
          : [];
      const whole = found
        ? (
            await Promise.all(
              names.map((entry) =>
                touchOf(
                  found.folder,
                  SETUP_KINDS[found.folder.kind].itemOf(entry),
                ),
              ),
            )
          ).filter((touch) => touch !== undefined)
        : [];
      const result = await tracked([{ path: args[0], removing: true }], () =>
        delegate.rm(...args),
      );
      for (const touch of whole) {
        recordSetupTouch(touch);
      }
      return result;
    },
    stat: (...args) => delegate.stat(...args),
    symlink: (...args) =>
      tracked([{ into: args[0], path: args[1] }], () =>
        delegate.symlink(...args),
      ),
    utimes: (...args) =>
      tracked([{ path: args[0] }], () => delegate.utimes(...args)),
    writeFile: (...args) =>
      tracked([{ path: args[0] }], () => delegate.writeFile(...args)),
  };
  if (readFileBytes) {
    wrapped.readFileBytes = readFileBytes;
  }
  if (readdirWithFileTypes) {
    wrapped.readdirWithFileTypes = readdirWithFileTypes;
  }
  // What `mktemp` makes its file with; without it a mount holding a setup
  // folder fails every `mktemp` there with ENOSYS.
  if (createExclusive) {
    wrapped.createExclusive = (...args) =>
      tracked([{ path: args[0] }], () => createExclusive(...args));
  }
  return wrapped;
}
