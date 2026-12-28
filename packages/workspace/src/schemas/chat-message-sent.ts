import { z } from "zod";

import { ChatIdSchema } from "./chat-id";

/** A message `instrument chats send` put in another chat during a bash call. */
export const ChatMessageSentSchema = z.object({
  chat: ChatIdSchema,
  text: z.string(),
  /** The chat's title when it was sent. */
  title: z.string(),
});

export type ChatMessageSent = z.output<typeof ChatMessageSentSchema>;
