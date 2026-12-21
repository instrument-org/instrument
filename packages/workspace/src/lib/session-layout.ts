import { type ChatId } from "../schemas/chat-id";
import { type MountedFolder } from "../schemas/mounted-folder";
import { type StoreId } from "../schemas/store-id";
import { WINDOW_ID } from "../schemas/window-id";
import { sessionRole } from "./chat/children";
import { chatReach } from "./permissions/chat-rules";
import { type Rules } from "./permissions/rules";
import { chatDir, isPrivateChat } from "./record-folders";
import { workDir } from "./work-dir";
import {
  buildWorkspaceFsLayout,
  type WorkspaceFsLayout,
} from "./workspace-fs-layout";

/**
 * What a session of this role reaches, from folders and rules already read:
 * the chat's work folder (the working directory), its record folder's
 * attachments and handoff notes, the folders the chat reaches, the skills,
 * and the temp folders. A chat may change its memories; a task only reads
 * them, and a private chat's sessions only read the memories and the
 * skills, since nothing of a private chat outlives it.
 *
 * The shell builds its layout here because it reads its folders on the main
 * thread and its rules where it runs; everything else calls
 * {@link sessionLayout}.
 */
export function roleLayout({
  chatId,
  folders,
  role,
  rules,
}: {
  chatId: ChatId;
  folders?: Record<string, MountedFolder.Type>;
  role: "chat" | "task";
  rules?: Rules;
}): WorkspaceFsLayout {
  const isPrivate = chatId !== WINDOW_ID && isPrivateChat(chatId);
  return buildWorkspaceFsLayout({
    keepsMemory: role === "chat" && !isPrivate,
    keepsSkills: !isPrivate,
    folders,
    rules,
    chatHostRoot: workDir(chatId),
    // The window keeps no attachments or notes of a chat's.
    ...(chatId !== WINDOW_ID && { recordHostRoot: chatDir(chatId) }),
  });
}

/**
 * What a session reaches as it stands now, held to its chat's rules. A
 * session's refusals that ask first tell it what to ask for. Without a session it is what the chat reaches, which is what a
 * surface the person looks at resolves against.
 */
export async function sessionLayout({
  chatId,
  partId,
  sessionId,
}: {
  chatId: ChatId;
  partId?: StoreId.Part;
  sessionId?: StoreId.Session;
}): Promise<WorkspaceFsLayout> {
  return roleLayout({
    chatId,
    role: sessionId ? (sessionRole(chatId, sessionId) ?? "task") : "chat",
    ...(await chatReach(chatId, sessionId, partId)),
  });
}
