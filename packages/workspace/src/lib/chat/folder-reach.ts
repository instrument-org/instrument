import os from "node:os";

import { type ChatGrant } from "../permissions/rules";
import { MountedFolder } from "../../schemas/mounted-folder";
import { AbsolutePathSchema } from "../../schemas/paths";
import { composedPath } from "../host-path";
import { pathExists } from "../path-exists";
import { WINDOW_ID } from "../../schemas/window-id";
import { ChatReads } from "../chat-reads";
import { indexedByRecords, kept, unkept } from "../workspace-index";
import { sessionOfChat } from "../record-folders";
import { chatGrants } from "./grants";
import { type PlaceId, placePaths } from "../permissions/places";
import {
  folderDenials,
  reachOf,
  readablePermissionSettings,
  rulesFor,
} from "../permissions/rules";
import { outputFolderPath } from "./output-folder";
import {
  type ListedProject,
  filedAs,
  listProjects,
  type ProjectFolder,
  projectPrimaryFolders,
} from "./projects";
import { shellPath } from "../shell-path";
import { type ChatId } from "../../schemas/chat-id";

/**
 * The folders a chat reaches: the home
 * folder and the workspace folder always, the folders granted in the chat,
 * the folders of the project it is filed under while it is (its primary
 * folder first, wherever it is), and the folders
 * Settings › Permissions allows everywhere. Only the
 * grants are written to the chat. Worked out on every read, so a project's
 * folder comes and goes with the project and a folder granted in one chat
 * stays in that chat. Every session of the chat reaches the same folders.
 *
 * The window, which no chat is, reaches the two standing folders alone.
 *
 * Keyed by path, in a fixed order: the two standing folders, then the
 * grants by when each was granted, then the project's folders, then the
 * folders allowed everywhere.
 */
export async function folderReach(
  chatId: ChatId,
  grants?: ChatGrant[],
): Promise<Record<string, MountedFolder.Type>> {
  const isWindow = chatId === WINDOW_ID;
  const folders: MountedFolder.Type[] = [];
  const add = (folder: MountedFolder.Type) => {
    const composed = composedPath(folder.path);
    if (!folders.some((known) => composedPath(known.path) === composed)) {
      folders.push(folder);
    }
  };
  add(standingFolder(os.homedir()));
  add(standingFolder(outputFolderPath()));
  if (!isWindow) {
    const granted = (grants ?? (await chatGrants(chatId))).toSorted(
      (a, b) => a.grantedAt.getTime() - b.grantedAt.getTime(),
    );
    // A file the user sent is open by the rules alone, in whichever folder
    // holds it; it is no folder to reach.
    for (const grant of granted.filter((each) => each.kind !== "file")) {
      add({
        access: "read-write",
        id: MountedFolder.IdSchema.parse(`grant:${grant.path}`),
        path: grant.path,
      });
    }
    for (const folderPath of (await projectFolderPaths(chatId)).paths) {
      add(standingFolder(folderPath));
    }
    // Folders open to every chat by Settings › Permissions, after the
    // chat's own so a name it already uses never moves: a folder's own
    // rule, and the folders of a place of work (Documents, or the drives,
    // which no other folder the chat reaches holds). Each is judged by the
    // rules at its own path, since a folder reached is opened as a grant is,
    // over a drive marked Not allowed or a "Not now" in this chat.
    const settings = await readablePermissionSettings();
    const rules = rulesFor({
      denials: folderDenials(settings?.chats[chatId]),
      settings,
    });
    const allowed = [
      ...(settings?.folders ?? []).map((folder) => folder.path),
      ...placePaths()
        .filter((place) => WORK_PLACES.has(place.id))
        .flatMap((place) =>
          place.paths.map((placePath) => AbsolutePathSchema.parse(placePath)),
        ),
    ].filter(
      (folderPath) => reachOf(rules, folderPath, "write").level === "allow",
    );
    for (const folderPath of allowed) {
      if (await pathExists(folderPath)) {
        add(standingFolder(folderPath));
      }
    }
  }

  return Object.fromEntries(folders.map((folder) => [folder.path, folder]));
}

/**
 * The places that hold the person's work, which every chat reaches once
 * Settings opens them, by Allowed or by "Use folders without asking". Other
 * apps' files and the sign-in folders stay reachable only through the home
 * folder.
 */
const WORK_PLACES = new Set<PlaceId>([
  "cloudStorage",
  "desktop",
  "documents",
  "downloads",
  "drives",
  "icloud",
]);

/**
 * A folder a chat reaches without holding it, named by its path so the same
 * folder has the same id on every read.
 */
function standingFolder(folderPath: string): MountedFolder.Type {
  return {
    access: "read-write",
    id: MountedFolder.IdSchema.parse(`reach:${folderPath}`),
    path: AbsolutePathSchema.parse(folderPath),
  };
}

/** The project the chat is filed under, as listed, or nothing for one filed under none. */
export async function filedProject(
  chatId: ChatId,
): Promise<ListedProject | undefined> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return undefined;
  }
  const { project } = await projectSettings(chatId, sessionId, async () => {
    const session = await ChatReads.chatSession({ chatId, sessionId });
    return session.isOk()
      ? kept({ project: session.value.project })
      : unkept({});
  });
  return project === undefined
    ? undefined
    : filedAs(await listProjects(), project);
}

/** Each chat's project setting, kept so what a chat reaches is worked out without reading its transcript. */
const projectSettings = indexedByRecords<{ project?: string | undefined }>(
  "chat_projects",
);

/**
 * The primary folder of the project the chat is filed under, which the
 * shell calls `$INSTRUMENT_PROJECT`; nothing for a chat filed under none, or
 * one whose project's folder is not on this computer.
 */
export async function filedProjectFolder(
  chatId: ChatId,
): Promise<string | undefined> {
  return (await projectFolderPaths(chatId)).primary;
}

/**
 * The projects a chat's shell knows, read where the projects store is, on
 * main, and handed to the bash worker with each command.
 */
export interface ShellProjects {
  /** The primary folder of the project the chat is filed under (`filedProjectFolder`). */
  filedFolder: string | undefined;
  /** Each project's primary folder on this computer, by its id (`projectPrimaryFolders`). */
  folders: ReadonlyMap<string, string>;
}

export async function shellProjects(chatId: ChatId): Promise<ShellProjects> {
  const [filedFolder, folders] = await Promise.all([
    filedProjectFolder(chatId),
    projectPrimaryFolders(),
  ]);
  return { filedFolder, folders };
}

/**
 * The folders of the project the chat is filed under on this computer, from
 * its folder list (`project-folders-file.ts`): its primary folder, which the
 * chat reaches for being the project's own wherever it is, then its other
 * folders. A folder not on disk is left out, so the agent is not pointed at
 * nothing and a folder deleted mid-run drops out of the next call's reach.
 */
export async function projectFolderPaths(
  chatId: ChatId,
): Promise<{ paths: string[]; primary: string | undefined }> {
  const project = await filedProject(chatId);
  if (project === undefined) {
    return { paths: [], primary: undefined };
  }
  const paths: string[] = [];
  for (const folder of [
    ...(project.folder === undefined ? [] : [project.folder]),
    ...(project.folders ?? []).map((each) => each.path),
  ]) {
    const onDisk = AbsolutePathSchema.safeParse(folder);
    if (
      onDisk.success &&
      !paths.includes(onDisk.data) &&
      (await pathExists(onDisk.data))
    ) {
      paths.push(onDisk.data);
    }
  }
  const primary =
    project.folder !== undefined && paths[0] === project.folder
      ? project.folder
      : undefined;
  return { paths, primary };
}

/**
 * The path of each of a project's folders the chat reaches. A folder no longer
 * on disk is not reached, and is left out so the agent is not pointed at
 * nothing.
 */
export function reachedProjectFolders(
  reach: Record<string, MountedFolder.Type>,
  folders: ProjectFolder[],
): string[] {
  return folders.flatMap((folder) => {
    const reached = Object.values(reach).find(
      (entry) => composedPath(entry.path) === composedPath(folder.path),
    );
    return reached ? [shellPath(reached.path)] : [];
  });
}
