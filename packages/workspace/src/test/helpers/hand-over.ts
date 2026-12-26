import path from "node:path";

import { AGENT_FILES_LANGUAGE } from "../../constants";
import { thisDevice } from "../../lib/chat/asks";
import { ChatWrites } from "../../lib/chat-writes";
import { sessionOfChat } from "../../lib/record-folders";
import { assistantMessage } from "../../lib/records/test-records";
import { type ChatId } from "../../schemas/chat-id";
import { AbsolutePathSchema } from "../../schemas/paths";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";

/**
 * A reply in the chat's own session, or in `sessionId`, whose files fence
 * names `files`, its turn having made `made` where nothing was.
 */
export async function handOver(
  chat: ChatId,
  files: readonly string[],
  {
    made = [],
    sessionId = sessionOfChat(chat),
  }: { made?: readonly string[]; sessionId?: StoreId.Session } = {},
): Promise<void> {
  if (sessionId === undefined) {
    throw new Error(`${chat} is not a chat.`);
  }
  const createdAt = new Date();
  const messageId = StoreId.newMessageId();
  const metadata = () => ({
    createdAt,
    id: StoreId.newPartId(),
    messageId,
    sessionId,
  });
  const parts: SessionMessagePart.Type[] = [
    {
      metadata: metadata(),
      text: `Here they are.\n\n\`\`\`${AGENT_FILES_LANGUAGE}\n${files.join("\n")}\n\`\`\``,
      type: "text",
    },
    {
      data: {
        device: thisDevice(),
        files: [],
        kind: "original",
        made: made.map((file) => AbsolutePathSchema.parse(path.resolve(file))),
      },
      metadata: metadata(),
      type: "data-fileVersions",
    },
  ];
  (
    await ChatWrites.saveMessage(
      assistantMessage(sessionId, messageId, createdAt, {
        finishedAt: createdAt,
      }),
      chat,
    )
  )._unsafeUnwrap();
  for (const part of parts) {
    (await ChatWrites.savePart(part, chat))._unsafeUnwrap();
  }
}
