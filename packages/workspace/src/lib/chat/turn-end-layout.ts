import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { ChatWrites } from "../chat-writes";
import { sameLayout } from "../group-layout-parts";
import { sessionRole } from "./children";
import { type TabHost } from "../tab-host";
import { layoutNow } from "./window-tab";

/** How long a turn's end waits for the window to read the chat's tab group: a window answers in milliseconds. */
const TURN_END_LAYOUT_TIMEOUT_MS = 1000;

/**
 * Keeps the tab group the chat works in as its own turn ends, on the reply
 * (`data-turnEndLayout`), where it differs from the last layout the log has:
 * the tabs Instrument opened during the turn, which no send recorded. Nothing
 * for a task's session, and nothing when no window answers.
 */
export async function keepTurnEndLayout({
  chatId,
  messages,
  sessionId,
  tabHost,
}: {
  chatId: ChatId;
  messages: readonly SessionMessage.WithParts[];
  sessionId: StoreId.Session;
  tabHost: Pick<TabHost, "tabs">;
}): Promise<void> {
  if (sessionRole(chatId, sessionId) !== "chat") {
    return;
  }
  const reply = messages.findLast((message) => message.role === "assistant");
  if (reply === undefined) {
    return;
  }
  const read = await layoutNow(tabHost, chatId, TURN_END_LAYOUT_TIMEOUT_MS);
  if (read === undefined) {
    return;
  }
  const last = messages
    .flatMap((message) => message.parts)
    .findLast(
      (part) =>
        part.type === "data-groupLayout" || part.type === "data-turnEndLayout",
    );
  if (
    (last?.type === "data-groupLayout" ||
      last?.type === "data-turnEndLayout") &&
    sameLayout(last.data, read.layout)
  ) {
    return;
  }
  const saved = await ChatWrites.savePart(
    {
      data: read.layout,
      metadata: {
        createdAt: new Date(),
        id: StoreId.newPartId(),
        messageId: reply.id,
        sessionId,
      },
      type: "data-turnEndLayout",
    },
    chatId,
  );
  if (saved.isErr()) {
    throw saved.error;
  }
}
