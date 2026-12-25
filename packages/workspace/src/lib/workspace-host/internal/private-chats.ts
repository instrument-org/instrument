import { base } from "../../../rpc/base";
import { type ChatId } from "../../../schemas/chat-id";

/** Which chats are private, as main reads them from the host. */
export const privateChats = {
  /**
   * The ids of the private chats: whole now, then again each time they
   * change, until main stops following. This build makes no private chat,
   * so the one answer is none.
   */
  live: base.handler(async function* ({ signal }) {
    const none: ChatId[] = [];
    yield none;
    await new Promise<void>((resolve) => {
      if (signal === undefined || signal.aborted) {
        resolve();
        return;
      }
      signal.addEventListener(
        "abort",
        () => {
          resolve();
        },
        { once: true },
      );
    });
  }),
};
