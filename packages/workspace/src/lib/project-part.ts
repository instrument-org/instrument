import path from "node:path";

import { type ChatId } from "../schemas/chat-id";
import { AbsolutePathSchema } from "../schemas/paths";
import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { folderReach, reachedProjectFolders } from "./chat/folder-reach";
import { filedAs, type ListedProject, listProjects } from "./chat/projects";
import { ChatReads } from "./chat-reads";
import { pathExists } from "./path-exists";
import { hostPathOf, shellPath } from "./workspace-fs-layout";

/**
 * The project the chat is filed under, named for the model, or null for none,
 * and what the session was last told of it where that has changed since.
 */
export async function createProjectPart({
  createdAt,
  history,
  messageId,
  sessionId,
  chatId,
}: {
  createdAt: Date;
  /** The session's messages so far. */
  history: readonly SessionMessage.WithParts[];
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
  chatId: ChatId;
}): Promise<SessionMessagePart.Type | undefined> {
  const session = await ChatReads.session({ chatId, sessionId });
  if (session.isErr()) {
    return undefined;
  }
  const known = await listProjects();
  const filed = filedAs(
    known,
    session.value.parentId === undefined ? session.value.project : undefined,
  );
  const folders = filed
    ? reachedProjectFolders(await folderReach(chatId), filed.folders ?? [])
    : [];
  const place = filed ? await primaryFolderFields(filed) : {};
  const last = history
    .flatMap((message) => message.parts)
    .findLast((part) => part.type === "data-project")?.data.project;
  const isSameProject =
    last?.id !== undefined &&
    (filed
      ? filedAs(known, last.id)?.id === filed.id
      : // Deleted, rather than the chat taken off it or its record not here yet.
        known.some(
          ({ aliasOf, id, retired }) =>
            id === last.id && retired && aliasOf === undefined,
        ));
  const was = isSameProject
    ? await projectBefore(last, filed && { ...place, name: filed.name })
    : undefined;
  return {
    data: {
      project: filed
        ? {
            ...(filed.about ? { about: filed.about } : {}),
            ...(filed.emoji ? { emoji: filed.emoji } : {}),
            ...place,
            ...(folders.length > 0 ? { folders } : {}),
            id: filed.id,
            ...(filed.instructions ? { instructions: filed.instructions } : {}),
            name: filed.name,
          }
        : null,
      ...(was ? { was } : {}),
    },
    metadata: { createdAt, id: StoreId.newPartId(), messageId, sessionId },
    type: "data-project",
  };
}

/**
 * What the session was told of a project (`last`) that is not so any more: its
 * name and folder, beside what they are `now`, none for a deleted one. A
 * folder is named only where it can have been on this computer, which may not
 * be the one the session was told on.
 */
async function projectBefore(
  last: { folder?: string; name: string },
  now: { folder?: string; name: string } | undefined,
): Promise<SessionMessageDataPart.ProjectDataPart["was"]> {
  const before =
    last.folder === undefined || last.folder === now?.folder
      ? undefined
      : AbsolutePathSchema.safeParse(hostPathOf(last.folder)).data;
  const isThere = before !== undefined && (await pathExists(before));
  // One whose drive is not connected is not gone.
  const isGone =
    before !== undefined &&
    !isThere &&
    (await pathExists(AbsolutePathSchema.parse(path.dirname(before))));
  if (now?.name === last.name && !isThere && !isGone) {
    return undefined;
  }
  return {
    ...(isThere || isGone ? { folder: last.folder } : {}),
    ...(isGone ? { folderGone: true as const } : {}),
    name: last.name,
  };
}

/**
 * Where a project's primary folder is, as a message names it: as the
 * shell spells it, and `missing` where it is not on this computer, by
 * having no folder recorded here or none on disk where it was; the file
 * its instructions came from where that is not `AGENTS.md`, and
 * `instructionsNotRead` where that file could not be read just now.
 */
export async function primaryFolderFields(project: ListedProject): Promise<{
  folder?: string;
  instructionsFile?: string;
  instructionsNotRead?: true;
  missing?: true;
}> {
  const folder = AbsolutePathSchema.safeParse(project.folder);
  const onDisk = folder.success && (await pathExists(folder.data));
  return {
    ...(project.folder === undefined
      ? {}
      : { folder: shellPath(project.folder) }),
    ...(project.instructionsFile === undefined
      ? {}
      : { instructionsFile: project.instructionsFile }),
    ...(onDisk && project.instructionsNotRead
      ? { instructionsNotRead: true as const }
      : {}),
    ...(onDisk ? {} : { missing: true as const }),
  };
}
