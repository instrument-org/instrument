import { type ChatId } from "../schemas/chat-id";
import { recordRemoved } from "./record-changes";
import { forgetChat, isChatDeleted, sessionOfChat } from "./record-folders";
import { writingChatRecords } from "./records/chat-records";
import { forgetMessages } from "./workspace-index";

/**
 * What a chat's records folder going takes, once it has: the index forgets
 * the chat, so a write to it is refused rather than making its folder again,
 * its records let go, whatever lists it hears it is gone, and then what was
 * said in it goes from the search index. Called by the
 * trash here and by a look that finds the folder gone (a trash on another
 * device arriving by sync, a delete in a file manager), which also sees the
 * trash here, so a chat the index has already forgotten is left alone and
 * each is said gone once. A deleted chat had its records let go as it was
 * deleted.
 */
export async function chatGone(id: ChatId): Promise<void> {
  if (isChatDeleted(id)) {
    forgetChat(id);
    recordRemoved(id);
  } else if (sessionOfChat(id) !== undefined) {
    forgetChat(id);
    // What it had yet to land has no folder to land in.
    await writingChatRecords()
      ?.close(id)
      .catch(() => undefined);
    recordRemoved(id);
  }
  await forgetMessages(id);
}
