import { type ChatId } from "../schemas/chat-id";
import { AbsolutePathSchema } from "../schemas/paths";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { folderReach, reachedProjectFolders } from "./chat/folder-reach";
import { filedAs, type ListedProject, listProjects } from "./chat/projects";
import { ChatReads } from "./chat-reads";
import { pathExists } from "./path-exists";
import { shellPath } from "./workspace-fs-layout";

/** The project the chat is filed under, named for the model, or null for none. */
export async function createProjectPart({
  createdAt,
  messageId,
  sessionId,
  chatId,
}: {
  createdAt: Date;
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
    },
    metadata: { createdAt, id: StoreId.newPartId(), messageId, sessionId },
    type: "data-project",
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
