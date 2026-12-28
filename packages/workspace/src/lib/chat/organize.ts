import { isEqual as isDeepEqual } from "radashi";

import { type ChatId } from "../../schemas/chat-id";
import { type ChatChange } from "../chat-changes";
import { chatSchedule, setChatSchedule } from "../chat-settings";
import { resolveChat } from "../record-folders";
import {
  archiveChat,
  chatById,
  chatRecordTitle,
  markChatRead,
  markChatUnread,
  renameChat,
  setChatProject,
  setChatStarred,
  unarchiveChat,
} from "./chats";
import { type WorkspaceServices } from "../workspace-services";
import { stopChat, whatStopEnds } from "./stop-chat";
import { closeChatTabs } from "./tab-cap";

/** What archiving a chat did. */
export type ArchivedChat = {
  archived: boolean;
  /** How many cards waiting on the person's answer closed. */
  asksClosed: number;
  /** Whether an agent of the chat was at work and stopped. */
  stoppedWork: boolean;
  tabsClosed: number;
};

/**
 * Puts a chat away, as the person's Archive does, whoever asks. Archiving a
 * chat is being done with it, so whatever of it is at work or waiting on the
 * person stops as Stop stops it, and its agents' tabs go, but for the ones
 * the person used. Answers what it did, without waiting on the window to
 * close the tabs.
 */
export async function archiveChatAndTabs(
  chatId: ChatId,
  services: WorkspaceServices,
): Promise<ArchivedChat> {
  const ends = await whatStopEnds(services.workspace, chatId);
  if (ends.working || ends.asks > 0) {
    await stopChat(chatId, {
      services,
    });
  }
  const archived = await archiveChat(chatId);
  const { browser, tabHost } = services;
  const tabs = closeChatTabs({ browser, chatId, tabHost, trashed: false });
  void tabs.done.catch(() => undefined);
  return {
    archived,
    asksClosed: ends.asks,
    stoppedWork: ends.working,
    tabsClosed: await tabs.closed,
  };
}

/**
 * Sets each change's field back to what it held before, skipping a field
 * that no longer holds what the change set: the person, or another device,
 * has changed it since, and theirs stands. Answers how many went back.
 */
export async function undoChatChanges(
  changes: readonly ChatChange[],
  services: WorkspaceServices,
): Promise<{
  skipped: number;
  undone: number;
  /** The changes that went back. */
  undoneChanges: ChatChange[];
}> {
  const undoneChanges: ChatChange[] = [];
  for (const change of changes) {
    if (await undoChatChange(change, services)) {
      undoneChanges.push(change);
    }
  }
  return {
    skipped: changes.length - undoneChanges.length,
    undone: undoneChanges.length,
    undoneChanges,
  };
}

async function undoChatChange(
  change: ChatChange,
  services: WorkspaceServices,
): Promise<boolean> {
  const chatId = resolveChat(change.chat);
  if (!chatId) {
    return false;
  }
  switch (change.field) {
    case "title": {
      if ((await chatRecordTitle(chatId)) !== change.after) {
        return false;
      }
      // Settled, as every title typed is: the records rank a settled title
      // over one the app may still change, so the title from before cannot
      // go back to being the app's to replace.
      return renameChat(chatId, change.before);
    }
    case "archived": {
      if (
        (await chatById(services.workspace, chatId))?.archived !== change.after
      ) {
        return false;
      }
      return change.before
        ? (await archiveChatAndTabs(chatId, services)).archived
        : unarchiveChat(chatId);
    }
    case "starred": {
      if (
        (await chatById(services.workspace, chatId))?.starred !== change.after
      ) {
        return false;
      }
      return setChatStarred(chatId, change.before);
    }
    case "unread": {
      if (
        (await chatById(services.workspace, chatId))?.unread !== change.after
      ) {
        return false;
      }
      // The person's own press puts the mark back, so it holds as one they
      // set does.
      return change.before
        ? markChatUnread(chatId, { byUser: true })
        : markChatRead(chatId);
    }
    case "project": {
      if (
        ((await chatById(services.workspace, chatId))?.project ?? null) !==
        change.after
      ) {
        return false;
      }
      return setChatProject(chatId, change.before);
    }
    case "created": {
      // Put away rather than deleted, so nothing said in it since is lost;
      // an archived chat runs no schedule.
      const made = await chatById(services.workspace, chatId);
      return (
        made?.archived === false &&
        (await archiveChatAndTabs(chatId, services)).archived
      );
    }
    case "schedule": {
      const read = await chatSchedule(chatId).then(
        (found) => ({ now: found?.schedule ?? null }),
        () => undefined,
      );
      if (!read || !isDeepEqual(read.now, change.after)) {
        return false;
      }
      return (await setChatSchedule(chatId, change.before)).isOk();
    }
  }
}
