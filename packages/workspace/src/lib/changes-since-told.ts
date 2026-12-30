import { type ChatId } from "../schemas/chat-id";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { type StoreId } from "../schemas/store-id";
import { detectChatAppChanges } from "./chat-app-changes";
import { sessionRole } from "./chat/children";
import { createMemoryPart } from "./create-memory-part";
import { detectDateChange } from "./date-change";
import { detectEnvironmentChange } from "./environment";
import { detectFolderChanges } from "./folder-changes";
import { createFolderSkillsPart } from "./folder-skills";
import { createProjectPart } from "./project-part";
import { type SessionHistory } from "./records/fold";
import { createSchedulePart } from "./schedule-part";
import { createSetupNewsPart } from "./setup-news";
import { goesUnsaid } from "./state-notes";
import { type AvailabilityServices } from "./capabilities/define";
import { type WorkspaceAppsConfig } from "../types";
import { type ModelAccess } from "./model-access/model-access";

/**
 * What changed since the session was last told, for the message that starts
 * its turn, one the person sends or a run of the chat's schedule: the date,
 * the computer, the granted folders and, in a chat's own session, its
 * memory, skills and apps. Worked out from what the session has been told,
 * and each empty where nothing changed. With them go three pictures that every
 * such message holds whole, so a window that starts at the message has them
 * (the `state` cadence): the chat's project, its schedule and the skills in
 * its folders.
 */
export async function changesSinceTold({
  apps,
  chatId,
  createdAt,
  history,
  messageId,
  models,
  services,
  sessionId,
}: {
  apps: Pick<WorkspaceAppsConfig, "connections">;
  chatId: ChatId;
  createdAt: Date;
  history: SessionHistory;
  messageId: StoreId.Message;
  models: ModelAccess;
  services: AvailabilityServices;
  sessionId: StoreId.Session;
}): Promise<SessionMessagePart.Type[]> {
  const parts: (SessionMessagePart.Type | undefined)[] = [];
  const at = { history, messageId, sessionId };

  // The session context states the date the session started and is never
  // rewritten, so a session that ran overnight is corrected here instead.
  parts.push(detectDateChange(at));

  // The session context names the computer it started on and is never
  // rewritten, so a chat that moved to another computer, or whose computer
  // changed under it, is told here instead.
  parts.push(await detectEnvironmentChange({ models, services, ...at }));

  if (sessionRole(chatId, sessionId) === "chat") {
    // The chat's project, or none once it has had one, rides on every message
    // that starts a turn; see the `state` cadence for what the model hears of
    // it.
    const project = await createProjectPart({
      chatId,
      createdAt,
      history: history.messages,
      messageId,
      sessionId,
    });
    if (project && !goesUnsaid(project, history.messages)) {
      parts.push(project);
    }

    // The chat's own schedule, or none once it has had one, on every message
    // that starts a turn; see the `state` cadence.
    const schedule = await createSchedulePart({
      chatId,
      createdAt,
      messageId,
      sessionId,
    });
    if (schedule && !goesUnsaid(schedule, history.messages)) {
      parts.push(schedule);
    }

    // What the agent remembers about the user, told once and again only when
    // it changed since: another chat saved something, or the user forgot one.
    parts.push(await createMemoryPart({ createdAt, ...at }));

    // Skills another chat, the person or a program changed since this
    // session last heard: its catalog was written when it began.
    parts.push(await createSetupNewsPart({ createdAt, ...at }));

    // A chat's apps are listed in its session context, written once; one
    // connected, disconnected, or removed since arrives here.
    parts.push(
      await detectChatAppChanges({
        apps,
        ...at,
      }),
    );
  }

  // Folders added or removed since the session was last told. Runs after any
  // grant for this message, so a folder sent with it is told here, under the
  // name it mounts at.
  parts.push(await detectFolderChanges({ chatId, ...at }));

  // The skills in the chat's folders, which its catalog does not list.
  parts.push(
    await createFolderSkillsPart({ chatId, createdAt, messageId, sessionId }),
  );

  return parts.filter((part) => part !== undefined);
}
