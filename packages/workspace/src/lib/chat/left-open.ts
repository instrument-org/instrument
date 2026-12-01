import { type ChatId } from "../../schemas/chat-id";
import { type LayoutTab } from "../../schemas/group-layout";
import { writingChatRecords } from "../records/chat-records";
import { resolveChat, sessionOfChat } from "../record-folders";

/** A tab the chat's group had open beside the chat, as the chat's records last saw it. */
type LeftOpenTab = Pick<LayoutTab, "address" | "kind" | "title">;

/** What a chat had open beside it, and when its records last saw the group. */
export interface LeftOpen {
  at: Date;
  tabs: LeftOpenTab[];
}

/** The kinds of tab a chat can open again beside itself: a page, a file or a folder. */
const REOPENABLE = new Set<LayoutTab["kind"]>(["file", "folder", "website"]);

/**
 * The pages, files and folders open in a chat's tab group beside it, from
 * the last group layout its own session recorded (`data-groupLayout`, written
 * with a message when the group changed since the one before). Undefined
 * for a chat with no layout or nothing reopenable in it. A tab the agent
 * opened after that message is not in it.
 */
export async function leftOpenOf(
  chatId: ChatId,
): Promise<LeftOpen | undefined> {
  const records = writingChatRecords();
  const sessionId = sessionOfChat(chatId);
  if (
    !records ||
    sessionId === undefined ||
    resolveChat(chatId) === undefined
  ) {
    return undefined;
  }
  let session;
  try {
    session = (await records.read(chatId)).chat.sessions.find(
      (each) => each.id === sessionId,
    );
  } catch {
    return undefined;
  }
  for (const message of (session?.messages ?? []).toReversed()) {
    const part = message.parts.findLast(
      (each) => each.type === "data-groupLayout",
    );
    if (part?.type !== "data-groupLayout") {
      continue;
    }
    const seen = new Set<string>();
    const tabs = part.data.sides
      .flatMap((side) => side.tabs)
      .filter(
        (tab) =>
          tab.isThisChat !== true &&
          REOPENABLE.has(tab.kind) &&
          !seen.has(tab.address) &&
          seen.add(tab.address),
      )
      .map(({ address, kind, title }) => ({ address, kind, title }));
    return tabs.length === 0
      ? undefined
      : { at: new Date(part.metadata.createdAt), tabs };
  }
  return undefined;
}
