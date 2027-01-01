import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { unique } from "radashi";

import {
  CHAT_FOLDER_NAMES,
  SKILLS_FOLDER_NAME,
  TASKS_DIR_NAME,
} from "../constants";
import { type EnvironmentChange } from "../schemas/environment";
import {
  type AbsolutePath,
  AbsolutePathSchema,
  IN_WORKSPACE_PREFIX,
  RelativePathSchema,
  type WorkspaceFilePath,
  WorkspaceFilePathSchema,
} from "../schemas/paths";
import { type ChatId } from "../schemas/chat-id";
import { filedProjectFolder } from "./chat/folder-reach";
import { isFolderUnanswered } from "./chat/moved-project-folders";
import { filesFolderPath } from "./chat/output-folder";
import { projectPrimaryFolders } from "./chat/projects";
import { recordedElsewhere } from "./chat/recorded-places";
import { toldEnvironments } from "./environment";
import { movedOutputOf } from "./moved-outputs";
import { normalizePath } from "./normalize-path";
import { relativeWithin } from "./path-containment";
import { reachOf } from "./permissions/rules";
import {
  CHATS_FOLDER_NAME,
  readChatFolderMoves,
} from "./chats-folder/folder-moves";
import { runningPlace } from "./synced-store/held-stores";
import { resolvePathWithinChatDir } from "./resolve-path-within-chat-dir";
import { sessionLayout } from "./session-layout";
import { nameVariants } from "./tool-fs";
import {
  hostPathOf,
  reachedPath,
  resolveReadOnlyHostPath,
  shellPath,
  type WorkspaceFsLayout,
} from "./workspace-fs-layout";
import { workspacePlaces } from "./workspace-places";
import {
  isInWorkspacePath,
  workspaceHostPath,
} from "./workspace-relative-path";

/**
 * Where an earlier build showed the agent its chat's task folders, each
 * task's at `/tasks/<task>`, which is how the chat's messages name them.
 */
const OLD_TASKS_MOUNT = "/tasks";

/**
 * Host path for a file a chat can reach: relative to its folder, an absolute
 * path in a folder the user attached, or a file the person attached in the
 * workspace, kept by its place there. Null when the path resolves outside
 * everything the chat has -- including the chat's own private dir and a symlink leading
 * out of a mount -- so a caller can fail closed.
 *
 * Use wherever the main process acts on a path that came from the renderer: the
 * chat's folder is only part of what a chat's files can live in, and a path
 * in another folder resolved against the chat's folder is a file that does
 * not exist.
 */
export async function resolveWorkspaceFilePath({
  filePath,
  chatId,
}: {
  filePath: WorkspaceFilePath;
  chatId: ChatId;
}): Promise<AbsolutePath | null> {
  const resolved = await resolveWorkspaceFilePaths({
    filePaths: [filePath],
    chatId,
  });
  return resolved.get(filePath) ?? null;
}

/**
 * The same, for every path a surface is about to show at once, against one
 * reading of the chat's layout: a transcript names many files and each
 * would otherwise cost a read of the chat's record and settings.
 *
 * Each path stands alone: one that is malformed, or one kept in a folder only
 * the computer that wrote it has, maps to null rather than failing the paths
 * beside it.
 */
export async function resolveWorkspaceFilePaths<Given extends string>({
  filePaths,
  chatId,
}: {
  filePaths: readonly Given[];
  chatId: ChatId;
}): Promise<Map<Given, AbsolutePath | null>> {
  const resolved = await resolvePlaces({ filePaths, chatId });
  return new Map(
    filePaths.map((given) => [given, resolved.get(given)?.here ?? null]),
  );
}

/**
 * The computer each path with no place here is on, by its name, for a path a
 * message written on another computer kept in a folder only that computer
 * has: its work folder, its Desktop, a folder granted there. What the path
 * says decides where it is under that computer's home, and otherwise what the
 * reply that handed the file over recorded (`recordedElsewhere`), which is
 * read only for a path with nothing at it here. A path in the workspace is
 * left out with the rest, since the workspace is on every computer and a file
 * missing from it here is missing.
 */
export async function computersHolding<Given extends string>({
  filePaths,
  chatId,
}: {
  filePaths: readonly Given[];
  chatId: ChatId;
}): Promise<Map<Given, string>> {
  const resolved = await resolvePlaces({ filePaths, chatId });
  return new Map(
    filePaths.flatMap((given) => {
      const on = resolved.get(given)?.on;
      return on === undefined ? [] : [[given, on] as const];
    }),
  );
}

/**
 * Both answers for each path, `here` as `resolveWorkspaceFilePaths` gives it
 * and `on` as `computersHolding` does, from one reading of the chat's layout.
 * One with both is a path with a place here that has nothing at it.
 */
export async function resolvePlaces<Given extends string>({
  filePaths,
  chatId,
}: {
  filePaths: readonly Given[];
  chatId: ChatId;
}): Promise<Map<Given, { here: AbsolutePath | null; on?: string }>> {
  if (filePaths.length === 0) {
    // Nothing to place, so the chat's folders and rules go unread.
    return new Map();
  }
  const layout = await sessionLayout({ chatId });
  const history = await withProjectMoves(
    await chatHistoryPaths(chatId, filePaths),
    chatId,
    filePaths,
  );
  const finished = await finishedWorkFolders(filePaths, chatId);
  const places = filePaths.map((given) => {
    const here = onDiskOrNull(layout, given, history, chatId, finished);
    const on = here === null ? computerHolding(given, history) : undefined;
    return { given, here, on };
  });
  const absent = new Map(
    places.flatMap(({ given, here, on }) =>
      on === undefined &&
      !(here !== null && existsSync(here)) &&
      !isInWorkspace(given, here, history)
        ? [[given, recordedSpelling(given)] as const]
        : [],
    ),
  );
  const recorded =
    absent.size === 0
      ? new Map<string, string>()
      : await recordedElsewhere(chatId, new Set(absent.values()));
  return new Map(
    places.map(({ given, here, on: told }) => {
      const on = told ?? recorded.get(absent.get(given) ?? "");
      return [given, on === undefined ? { here } : { here, on }];
    }),
  );
}

/** A path as a record of it is looked up by: absolute, or relative to the work folder. */
function recordedSpelling(given: string): string {
  return (
    absoluteSpelling(given) ??
    normalizePath(shellPath(given.trim())).replace(/^\.\//, "")
  );
}

/** Whether a path names a place in the workspace, which every computer has. */
function isInWorkspace(
  given: string,
  here: AbsolutePath | null,
  history: ChatHistoryPaths,
): boolean {
  return (
    isInWorkspacePath(given.trim()) ||
    (here !== null && relativeWithin(history.here, shellPath(here)) !== null)
  );
}

/**
 * What the chat's records say about the computers its messages were written
 * on, read once for a surface's paths. A message keeps a path as the
 * computer that wrote it spelled it: under that computer's home and its
 * place for the workspace, and in the chat's folder under `Chats/` that an
 * earlier build kept, under the name it had then.
 */
interface ChatHistoryPaths {
  /** This computer's home, in the shell's spelling. */
  home: string;
  /** This computer's workspace, in the shell's spelling. */
  here: string;
  moved: FolderMoves | undefined;
  projects: ProjectMove[];
  /** The computers the chat's sessions were told they ran on, this one aside. */
  writers: Writer[];
}

/** A folder a project of the chat's was in when the chat was told of it, and the one it has now. */
interface ProjectMove {
  from: string;
  /** `from` is under another computer's home, so it says nothing that it is not here. */
  isElsewhere: boolean;
  to: string;
}

/** A computer a session of the chat ran on, as it was told. */
interface Writer {
  /** Its name, without its OS. */
  computer: string | undefined;
  home: string | undefined;
  /** Where it kept the workspace. */
  root: string | undefined;
}

/**
 * Where folders under `Chats/` went, in the shell's spelling: each folder an
 * earlier build kept there, under any name it had, the chat it was for when
 * that was known, and the folder in `Files/` it was moved to when `Chats/`
 * was emptied (`chats-folder/folder-moves.ts`).
 */
type FolderMoves = { chat: ChatId | undefined; from: string[]; to: string }[];

/**
 * The folders moved out of `Chats/` are read from the record the move
 * wrote, by the names they had when they moved. The chat's own folder was
 * named for its first words until its title settled, after the first turn,
 * so a file that turn made is named under the folder's first name: the
 * names it had are the output folders its sessions were told, which is the
 * path the agent wrote with, read under this computer's workspace, and they
 * mean wherever the chat's folder went. The history is read only when a path
 * names something in `Chats/` or lies outside this computer's home, since
 * only then can it change an answer.
 *
 * A branch's copied conversation names the folder of the chat it came from,
 * under whichever name it had then, so those names mean where that chat's
 * folder went.
 */
async function chatHistoryPaths(
  chatId: ChatId,
  filePaths: readonly string[],
): Promise<ChatHistoryPaths> {
  const { rootDir } = workspacePlaces();
  const here = shellPath(rootDir);
  const home = shellPath(os.homedir());
  const chats = shellPath(path.join(rootDir, CHATS_FOLDER_NAME));
  const asks = filePaths.some((given) => {
    if (isInWorkspacePath(given.trim())) {
      return given.trim().startsWith(`workspace:/${CHATS_FOLDER_NAME}/`);
    }
    const spelled = absoluteSpelling(given);
    return (
      spelled !== undefined &&
      (spelled.startsWith(`${chats}/`) ||
        relativeWithin(home, spelled) === null)
    );
  });
  if (!asks) {
    return { home, here, moved: undefined, projects: [], writers: [] };
  }
  const { copied, told } = await toldEnvironments(chatId);
  const writers = otherComputers([...(copied?.told ?? []), ...told], {
    here,
    home,
  });
  const records = await readChatFolderMoves(runningPlace());
  if (records.size === 0) {
    return { home, here, moved: undefined, projects: [], writers };
  }
  const files = shellPath(filesFolderPath());
  const namesTold = (environments: EnvironmentChange[]) =>
    unique(
      environments.flatMap(({ outputFolder }) =>
        outputFolder === undefined
          ? []
          : [inThisWorkspace(normalizePath(outputFolder), here, writers)],
      ),
    ).filter((folder) => path.posix.dirname(folder) === chats);
  const moved: FolderMoves = [];
  for (const record of records.values()) {
    const from = [`${chats}/${record.from}`];
    if (record.chat === chatId) {
      from.push(...namesTold(told));
    }
    if (copied && record.chat === copied.chat) {
      from.push(...namesTold(copied.told));
    }
    moved.push({
      chat: record.chat,
      from: unique(from),
      to: `${files}/${record.to}`,
    });
  }
  return { home, here, moved, projects: [], writers };
}

/**
 * The history with where the folders of the chat's projects went, by the
 * folders its sessions were told: a rename of a project, or a move in Files
 * or Finder, takes the folder along and leaves the messages naming the old
 * one. Read only when nothing is at a path, since only then can it change
 * an answer. A folder on a disk that is not answering is left out: a look
 * at anything in it would wait too.
 */
async function withProjectMoves(
  history: ChatHistoryPaths,
  chatId: ChatId,
  filePaths: readonly string[],
): Promise<ChatHistoryPaths> {
  const { here, home } = history;
  const asks = filePaths.some((given) => {
    const trimmed = given.trim();
    const spelled = isInWorkspacePath(trimmed)
      ? `${here}/${trimmed.slice(IN_WORKSPACE_PREFIX.length)}`
      : absoluteSpelling(given);
    return spelled !== undefined && !isThere(spelled);
  });
  if (!asks) {
    return history;
  }
  const { copied, projects, told } = await toldEnvironments(chatId);
  if (projects.length === 0) {
    return history;
  }
  // The folders can be another computer's where none of the paths is.
  const writers = otherComputers([...(copied?.told ?? []), ...told], {
    here,
    home,
  });
  const folders = await projectPrimaryFolders();
  return {
    ...history,
    projects: projects.flatMap(({ folder, id }) => {
      const now = folders.get(id);
      const from = inThisWorkspace(
        normalizePath(shellPath(folder)),
        here,
        writers,
      );
      return now === undefined ||
        isFolderUnanswered(now) ||
        shellPath(now) === from
        ? []
        : [
            {
              from,
              isElsewhere:
                relativeWithin(here, from) === null &&
                writerWithHomeOf(from, writers, home) !== undefined,
              to: shellPath(now),
            },
          ];
    }),
  };
}

/** Whether something is at a path in the shell's spelling, under any spelling macOS gives its name. */
function isThere(spelled: string): boolean {
  const hostPath = hostPathOf(spelled);
  return [hostPath, ...nameVariants(hostPath)].some((each) => existsSync(each));
}

/** The computers these environments were told of that keep their home or the workspace elsewhere than this one. */
function otherComputers(
  told: readonly EnvironmentChange[],
  { here, home }: Pick<ChatHistoryPaths, "here" | "home">,
): Writer[] {
  return unique(told.map(writerOf), ({ computer, home: theirs, root }) =>
    [computer, theirs, root].join("\0"),
  ).filter(
    (writer) =>
      (writer.root !== undefined && writer.root !== here) ||
      (writer.home !== undefined && writer.home !== home),
  );
}

function writerOf(told: EnvironmentChange): Writer {
  return {
    // "Studio's Mac Studio, macOS 27.0.1", as `getSystemInfo` words it.
    computer: told.computer?.replace(/, [^,]*$/u, ""),
    home: told.homeFolder,
    root: workspaceRootOf(told),
  };
}

/**
 * Where a computer kept the workspace, from the folders it was told: its
 * `Skills/` is at the workspace's top level. A build that kept it in
 * `.instrument/` names it by no such name, and says nothing.
 */
function workspaceRootOf({
  workspaceSkillsFolder,
}: EnvironmentChange): string | undefined {
  return workspaceSkillsFolder !== undefined &&
    path.posix.basename(workspaceSkillsFolder) === SKILLS_FOLDER_NAME
    ? path.posix.dirname(workspaceSkillsFolder)
    : undefined;
}

/**
 * A path in another computer's workspace, spelled under this computer's, or
 * the path as it was when it is in none. The longest root first, so a
 * workspace kept inside another's folder is read as its own.
 */
function inThisWorkspace(
  spelled: string,
  here: string,
  writers: readonly Writer[],
): string {
  const roots = writers
    .flatMap(({ root }) => (root === undefined ? [] : [root]))
    .toSorted((a, b) => b.length - a.length);
  for (const root of roots) {
    const rest = relativeWithin(root, spelled);
    if (rest !== null) {
      return rest === "/" ? here : `${here}${rest}`;
    }
  }
  return spelled;
}

/** The computer whose home a path outside the workspace is under, when it is another's. */
function computerHolding(
  given: string,
  { home, here, writers }: ChatHistoryPaths,
): string | undefined {
  const spelled = absoluteSpelling(given);
  if (
    spelled === undefined ||
    inThisWorkspace(spelled, here, writers) !== spelled
  ) {
    return undefined;
  }
  return writerWithHomeOf(spelled, writers, home)?.computer;
}

/** The computer whose home a path is under, where that is not this one's home. */
function writerWithHomeOf(
  spelled: string,
  writers: readonly Writer[],
  home: string,
): undefined | Writer {
  return writers.find(
    (writer) =>
      writer.home !== undefined &&
      writer.home !== home &&
      relativeWithin(writer.home, spelled) !== null,
  );
}

/** A path in a folder that has moved since, spelled where the folder went. */
function underCurrentName(
  spelled: string,
  { moved, projects }: ChatHistoryPaths,
): string {
  return inMovedProject(inMovedChatFolder(spelled, moved), projects);
}

/**
 * A path in a folder a project has left, spelled in the folder it has now: a
 * file that is there, or any where the old folder is gone. A file still at
 * its path is that file, whatever the project's folder has, and one in
 * another computer's folder that this one's does not have is on that
 * computer (`computerHolding`).
 */
function inMovedProject(
  spelled: string,
  projects: ChatHistoryPaths["projects"],
): string {
  const normalized = normalizePath(spelled);
  if (projects.length === 0 || isThere(normalized)) {
    return spelled;
  }
  for (const { from, isElsewhere, to } of projects) {
    const rest = relativeWithin(from, normalized);
    if (rest === null) {
      continue;
    }
    const now = rest === "/" ? to : `${to}${rest}`;
    if (isThere(now) || (!isElsewhere && !isThere(from))) {
      return now;
    }
  }
  return spelled;
}

/** A path in a folder moved out of `Chats/`, spelled where the folder went. */
function inMovedChatFolder(
  spelled: string,
  moved: FolderMoves | undefined,
): string {
  if (moved === undefined) {
    return spelled;
  }
  const normalized = normalizePath(spelled);
  for (const { from, to } of moved) {
    for (const folder of from) {
      const rest = relativeWithin(folder, normalized);
      if (rest !== null) {
        return rest === "/" ? to : `${to}${rest}`;
      }
    }
  }
  return spelled;
}

const WINDOWS_ABSOLUTE = /^[a-z]:[\\/]/i;

/**
 * A Windows path (`C:\Users\sam`) in the shell's spelling (`/c/Users/sam`)
 * on any computer, since that is how a computer running Windows was told its
 * folders; any other path as given.
 */
function shellSpelling(given: string): string {
  const trimmed = given.trim();
  return WINDOWS_ABSOLUTE.test(trimmed) ? shellPath(trimmed, "win32") : given;
}

/** An absolute path in the shell's spelling, normalized, or undefined for any other. */
function absoluteSpelling(given: string): string | undefined {
  const spelled = shellSpelling(given).trim();
  return path.posix.isAbsolute(spelled) ? normalizePath(spelled) : undefined;
}

/**
 * Where finished work goes, which an agent that copied a file there may name
 * relative to it (`Weekend/plan.html` for `Files/Weekend/plan.html`): the
 * Files folder and the primary folder of the chat's project. Read only when
 * a path is relative, since only then can it change an answer.
 */
async function finishedWorkFolders(
  filePaths: readonly string[],
  chatId: ChatId,
): Promise<string[]> {
  const asks = filePaths.some((given) => {
    const trimmed = shellSpelling(given).trim();
    return !isInWorkspacePath(trimmed) && !path.posix.isAbsolute(trimmed);
  });
  if (!asks) {
    return [];
  }
  const project = await filedProjectFolder(chatId);
  return unique([
    filesFolderPath(),
    ...(project === undefined ? [] : [project]),
  ]);
}

function onDiskOrNull(
  layout: WorkspaceFsLayout,
  given: string,
  history: ChatHistoryPaths,
  chatId: ChatId,
  finished: readonly string[],
): AbsolutePath | null {
  const parsed = WorkspaceFilePathSchema.safeParse(shellSpelling(given));
  if (!parsed.success) {
    return null;
  }
  try {
    return storedPathOnDisk(layout, parsed.data, history, chatId, finished);
  } catch {
    return null;
  }
}

/**
 * Where a path a chat's messages kept is on this computer, as the person's
 * views read it back: relative to the work folder, by its place in the
 * workspace (`workspace:/Notes/plan.md`), or absolute in a folder the chat
 * reaches, held to the chat's rules.
 *
 * A path kept by its place in the workspace is a file the person attached
 * where it lies, so it is read under the workspace's root and not held to
 * the agent's rules: those close a workspace kept in the app's own data,
 * which would take the person's own file off their screen. What the person's
 * viewers may read is the file channel's to refuse, and the agent reads only
 * through its own rules. A path another computer kept in its workspace is
 * read the same way, under this computer's, once nothing here answers it as
 * written.
 *
 * A path kept before a build moved what held it is read where it went:
 * a chat's files and its records were once one folder, so a relative path
 * under `attachments/` the work folder does not hold is the file the person
 * sent, in the record folder, and an earlier build's `/tasks/<task>/...` is
 * in the work folder's `tasks/`, where those folders went. What a 1.x task
 * handed over in its `output/` is in the Files folder, where the builds that
 * converted it moved it (`movedOutputOf`). A path in `Chats/`, absolute or by its place
 * in the workspace, is read in the folder of `Files/` it went to, and one
 * under the chat's own `attachments/` there in its records. One in a folder
 * the chat's project has left is read in the folder the project has now
 * (`inMovedProject`). A relative path
 * nothing else answers is read in the one folder of finished work that has
 * it (`inFinishedWorkFolder`). A name macOS spells another way than the one
 * kept is found too.
 */
function storedPathOnDisk(
  layout: WorkspaceFsLayout,
  stored: string,
  history: ChatHistoryPaths,
  chatId: ChatId,
  finished: readonly string[],
): AbsolutePath | null {
  const trimmed = stored.trim();
  // A file kept by its place in the workspace is under the workspace's root
  // here, wherever that root was when the message was written.
  if (isInWorkspacePath(trimmed)) {
    const inWorkspace = workspaceHostPath(trimmed, workspacePlaces().rootDir);
    if (inWorkspace === null) {
      return null;
    }
    const found = spelledOnDisk(inWorkspace);
    return existsSync(found)
      ? found
      : (sentInRecords(layout, shellPath(inWorkspace), history.moved, chatId) ??
          spelledOnDisk(
            hostPathOf(underCurrentName(shellPath(inWorkspace), history)),
          ));
  }
  const spelled = shellPath(trimmed);
  if (!path.posix.isAbsolute(spelled)) {
    const found = relativeOnDisk(layout, spelled, chatId, finished);
    return found === null ? null : spelledOnDisk(found);
  }
  const found =
    sentInRecords(layout, spelled, history.moved, chatId) ??
    absoluteOnDisk(layout, underCurrentName(spelled, history)) ??
    grantedFileOnDisk(layout, spelled) ??
    inThisWorkspaceOnDisk(layout, spelled, history, chatId);
  return found === null ? null : spelledOnDisk(found);
}

/**
 * A file the person sent from a folder the chat does not reach (another
 * drive, a shared folder), which its grant opens by that path alone.
 */
function grantedFileOnDisk(
  layout: WorkspaceFsLayout,
  spelled: string,
): null | string {
  const hostPath = hostPathOf(normalizePath(spelled));
  return reachOf(layout.rules, hostPath, "read").rule?.file &&
    "hostPath" in reachedPath(layout, spelled, "read")
    ? hostPath
    : null;
}

/** A path another computer kept in its workspace, on this computer's disk. */
function inThisWorkspaceOnDisk(
  layout: WorkspaceFsLayout,
  spelled: string,
  history: ChatHistoryPaths,
  chatId: ChatId,
): null | string {
  const { here, moved, writers } = history;
  const normalized = normalizePath(spelled);
  const translated = inThisWorkspace(normalized, here, writers);
  return translated === normalized
    ? null
    : (sentInRecords(layout, translated, moved, chatId) ??
        hostPathOf(underCurrentName(translated, history)));
}

/**
 * What the person sent, by its path in the chat's own folder under `Chats/`:
 * emptying `Chats/` put it back in the chat's records, where it is read when
 * it is there. One whose name the records already had moved on with the
 * rest, to `Files/`.
 */
function sentInRecords(
  { record }: WorkspaceFsLayout,
  spelled: string,
  moved: FolderMoves | undefined,
  chatId: ChatId,
): AbsolutePath | null {
  if (moved === undefined || !record) {
    return null;
  }
  const normalized = normalizePath(spelled);
  for (const { chat, from } of moved) {
    if (chat !== chatId) {
      continue;
    }
    for (const folder of from) {
      const rest = relativeWithin(folder, normalized);
      if (rest?.startsWith(`/${CHAT_FOLDER_NAMES.attachments}/`)) {
        const inRecord = path.join(record.hostRoot, rest.slice(1));
        return [inRecord, ...nameVariants(inRecord)].some((candidate) =>
          existsSync(candidate),
        )
          ? spelledOnDisk(inRecord)
          : null;
      }
    }
  }
  return null;
}

/**
 * A relative path the work folder does not have, read from the workspace's
 * top level when a file is there and the chat may read it: an agent that
 * worked in `Skills/` names what it made as `Skills/<name>/SKILL.md`. The
 * work folder is asked first, so a path it has keeps meaning that file.
 */
function inWorkspaceRoot(
  layout: WorkspaceFsLayout,
  relative: string,
): AbsolutePath | null {
  const inRoot = path.join(workspacePlaces().rootDir, relative);
  if (![inRoot, ...nameVariants(inRoot)].some((each) => existsSync(each))) {
    return null;
  }
  return resolveReadOnlyHostPath(layout, shellPath(inRoot));
}

/**
 * A relative path neither the work folder nor the workspace's top level has,
 * read from the one folder of finished work that has it and the chat may
 * read it there. Two that have it are a guess, and answer nothing.
 */
function inFinishedWorkFolder(
  layout: WorkspaceFsLayout,
  relative: string,
  finished: readonly string[],
): AbsolutePath | null {
  const found = finished.flatMap((folder) => {
    const inFolder = path.join(folder, relative);
    if (
      ![inFolder, ...nameVariants(inFolder)].some((each) => existsSync(each))
    ) {
      return [];
    }
    const readable = resolveReadOnlyHostPath(layout, shellPath(inFolder));
    return readable === null ? [] : [readable];
  });
  return found.length === 1 ? (found[0] ?? null) : null;
}

/** A host path as the disk spells it, when macOS spells its name another way. */
function spelledOnDisk(found: string): AbsolutePath {
  const named =
    [found, ...nameVariants(found)].find((candidate) =>
      existsSync(candidate),
    ) ?? found;
  return AbsolutePathSchema.parse(named);
}

function absoluteOnDisk(
  layout: WorkspaceFsLayout,
  spelled: string,
): AbsolutePath | null {
  const asTyped = resolveReadOnlyHostPath(layout, spelled);
  const inTasks =
    asTyped === null ? inOldTaskFolder(layout, spelled) : undefined;
  if (inTasks === undefined) {
    return asTyped;
  }
  // Where it went, when the chat may read it there; otherwise what the
  // path it named says, rather than one it never wrote.
  return resolveReadOnlyHostPath(layout, shellPath(inTasks)) ?? asTyped;
}

function relativeOnDisk(
  layout: WorkspaceFsLayout,
  spelled: string,
  chatId: ChatId,
  finished: readonly string[],
): AbsolutePath | null {
  const relative = normalizePath(spelled).replace(/^\.\//, "");
  const inWork = resolvePathWithinChatDir({
    dir: layout.chat.hostRoot,
    filePath: RelativePathSchema.parse(relative),
  });
  if (inWork === null) {
    return null;
  }
  if (existsSync(inWork)) {
    return inWork;
  }
  const inFiles = movedOutputOf({
    chatId,
    machineDir: workspacePlaces().workspaceMachineDir,
    relative,
  });
  if (inFiles !== undefined && existsSync(inFiles)) {
    return AbsolutePathSchema.parse(inFiles);
  }
  const { record } = layout;
  if (!record || relative.split("/")[0] !== CHAT_FOLDER_NAMES.attachments) {
    return (
      inWorkspaceRoot(layout, relative) ??
      inFinishedWorkFolder(layout, relative, finished) ??
      inWork
    );
  }
  // What the person sent, kept by its path in the folder the chat's files
  // and records once shared.
  const inRecord = path.join(record.hostRoot, relative);
  return [inRecord, ...nameVariants(inRecord)].some((candidate) =>
    existsSync(candidate),
  )
    ? AbsolutePathSchema.parse(inRecord)
    : inWork;
}

/**
 * The file an earlier build's `/tasks/<task>/...` named, which moved with the
 * rest of the chat's work into its work folder's `tasks/`, when it is there.
 */
function inOldTaskFolder(
  layout: WorkspaceFsLayout,
  shellAbsPath: string,
): string | undefined {
  const rest = relativeWithin(OLD_TASKS_MOUNT, normalizePath(shellAbsPath));
  if (rest === null || rest === "/") {
    return undefined;
  }
  const inWorkFolder = path.join(layout.chat.hostRoot, TASKS_DIR_NAME, rest);
  return existsSync(inWorkFolder) ? inWorkFolder : undefined;
}
