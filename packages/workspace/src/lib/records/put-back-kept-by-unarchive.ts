import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { type ChatRecords } from "./chat-records";
import { isKeptByUnarchive } from "./deletion";

/**
 * Writes the `putBack` of a chat about to be archived that was deleted on
 * another computer and is listed only by the person having unarchived it,
 * before the delete got here. Archived with no `putBack`, it would be a
 * deleted chat, which nobody chose.
 */
export async function putBackKeptByUnarchive(
  records: Pick<ChatRecords, "catchUp" | "putBack" | "read">,
  chat: ChatId,
  session: StoreId.Session | undefined,
): Promise<void> {
  if (session === undefined) {
    return;
  }
  await records.catchUp(chat);
  const { sessions } = (await records.read(chat)).chat;
  const own = sessions.find(({ id }) => id === session);
  if (own && isKeptByUnarchive(own)) {
    await records.putBack(chat, session);
  }
}
