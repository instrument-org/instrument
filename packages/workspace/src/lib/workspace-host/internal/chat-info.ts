import { type } from "@orpc/server";

import { type ChatId } from "../../../schemas/chat-id";
import { waitInChat } from "../../chat/asks";
import { chatStartedWithApp } from "../../chat-info";
import { chatModelURI } from "../../chat-settings";
import { base } from "../../../rpc/base";

/** What main reads of one chat, and its wait for a sign-in in it. */
export const chatInfo = {
  chatModelURI: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => chatModelURI(input.chatId)),
  chatStartedWithApp: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => chatStartedWithApp(input.chatId)),
  /** Waits in the chat for the sign-in to an app that its ask names. */
  waitInChat: base
    .input(
      type<{
        chatId: ChatId;
        hosts?: string[];
        plan?: "grok";
        slug: string;
      }>(),
    )
    .handler(({ input: { chatId, hosts, plan, slug } }) =>
      waitInChat(slug, chatId, {
        ...(hosts && { hosts }),
        ...(plan && { plan }),
      }),
    ),
};
