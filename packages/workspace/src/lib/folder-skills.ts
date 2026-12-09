import path from "node:path";

import { type ChatId } from "../schemas/chat-id";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { chatFolderSkills } from "./chat/chat-skills";
import { renderSkillCatalog } from "./skill-catalog";
import { type SkillInfo } from "./skills";
import { getWorkspaceConfig } from "./workspace-config";
import { shellPath } from "./workspace-fs-layout";

/**
 * The skills in the chat's folders, on every message sent in it; see the
 * `state` cadence for what the model hears of them. The session's catalog
 * lists the skills on this computer as it began, and a chat's folders come
 * and go with its project and what is attached, so these are told apart.
 * Nothing where they cannot be read just now, which is never mistaken for
 * none.
 */
export async function createFolderSkillsPart({
  chatId,
  createdAt,
  messageId,
  sessionId,
}: {
  chatId: ChatId;
  createdAt: Date;
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
}): Promise<SessionMessagePart.Type | undefined> {
  try {
    return {
      data: folderSkillsData(await chatFolderSkills(chatId)),
      metadata: { createdAt, id: StoreId.newPartId(), messageId, sessionId },
      type: "data-folderSkills",
    };
  } catch (error) {
    getWorkspaceConfig().captureException(error);
    return undefined;
  }
}

/**
 * What the note lists of a chat's folder skills: the catalog's budget and
 * degradation, so a folder with hundreds of skills costs what the catalog
 * does, and for each folder whose skills did not all fit, where the rest
 * are, as a project's instructions past their budget name their file.
 */
export function folderSkillsData(
  skills: SkillInfo[],
  budget?: number,
): SessionMessageDataPart.FolderSkillsDataPart {
  const listed = skills.filter((skill) => skill.modelInvocable);
  const catalog = renderSkillCatalog(listed, budget);
  const shown = new Set(catalog.entries.map((entry) => entry.name));
  const more = new Map<string, number>();
  for (const skill of listed) {
    if (!shown.has(skill.id)) {
      const folder = shellPath(path.dirname(skill.skillDir));
      more.set(folder, (more.get(folder) ?? 0) + 1);
    }
  }
  return {
    skills: catalog.entries,
    ...(more.size > 0 && {
      more: [...more].map(([folder, count]) => ({ count, folder })),
    }),
    ...(catalog.shortened > 0 && { shortened: catalog.shortened }),
  };
}
