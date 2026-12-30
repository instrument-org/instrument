import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { splitWay } from "../apps/app-ways";
import { ChatReads } from "../chat-reads";
import { sessionOfChat } from "../record-folders";
import {
  type Derived,
  indexedByRecords,
  kept,
  unkept,
} from "../workspace-index";
import { chatDigest, mayBeWorking } from "./chats";
import { listChatIds } from "./chat-records";
import { type Workspace } from "../workspace";

/** A time a chat used an app: a call to it that went through, or its browser on a site. */
export type ChatAppUse = { at: number } & ({ app: string } | { host: string });

/** What each session used, kept in the index so only a chat that changed is read again. */
const sessionUses = indexedByRecords<ChatAppUse[]>("app_uses");

/**
 * What the chats and their tasks used since `since` (epoch ms), as each step
 * recorded it (`data-stepFacts`): the apps whose calls went through, a
 * further way counting as its app, and the sites their browser reached, each
 * once a day in each session. A call that failed is no use of its app.
 * Chats are read one after another, and one that can't be read adds nothing.
 */
export async function appUseInChats(
  workspace: Workspace,
  since: number,
): Promise<ChatAppUse[]> {
  const used: ChatAppUse[] = [];
  for (const chatId of listChatIds()) {
    const sessionId = sessionOfChat(chatId);
    const digest =
      sessionId && (await chatDigest(workspace, chatId, sessionId));
    if (!digest || (digest.lastMessageAt ?? 0) < since) {
      continue;
    }
    for (const session of [sessionId, ...digest.tasks]) {
      used.push(
        ...(await usesOf(workspace, chatId, session)).filter(
          ({ at }) => at >= since,
        ),
      );
    }
  }
  return used;
}

function usesOf(
  workspace: Workspace,
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<ChatAppUse[]> {
  const derive = async (): Promise<Derived<ChatAppUse[]>> => {
    const messages = await ChatReads.transcript({
      chatId,
      live: false,
      sessionId,
    });
    if (messages.isErr()) {
      return unkept([]);
    }
    const uses = new Map<string, ChatAppUse>();
    for (const part of messages.value.flatMap(({ parts }) => parts)) {
      if (part.type !== "data-stepFacts") {
        continue;
      }
      const at = part.metadata.createdAt.getTime();
      const day = part.metadata.createdAt.toDateString();
      for (const { app: named, calls, failed } of part.data.apps) {
        const { app } = splitWay(named);
        if (calls > failed) {
          uses.set(`${day} app ${app}`, { app, at });
        }
      }
      for (const host of part.data.hosts) {
        uses.set(`${day} host ${host}`, { at, host });
      }
    }
    return kept([...uses.values()]);
  };
  return sessionUses(chatId, sessionId, derive, {
    isSettled: () => !mayBeWorking(workspace, chatId),
  });
}
