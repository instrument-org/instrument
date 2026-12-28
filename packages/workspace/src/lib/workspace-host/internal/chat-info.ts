import { type } from "@orpc/server";

import { type ChatId } from "../../../schemas/chat-id";
import { chatStartedWithApp } from "../../chat-info";
import { chatModelURI } from "../../chat-settings";
import { base } from "../../../rpc/base";

/** What main reads of one chat. */
export const chatInfo = {
  chatModelURI: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ context, input }) =>
      chatModelURI(context.services.models, input.chatId),
    ),
  chatStartedWithApp: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => chatStartedWithApp(input.chatId)),
};
