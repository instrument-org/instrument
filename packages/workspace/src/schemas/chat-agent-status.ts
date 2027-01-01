import { z } from "zod";

import { StoreId } from "./store-id";
import { ChatIdSchema } from "./chat-id";

const SessionTagSchema = z.enum(["agent.alive", "agent.done", "agent.running"]);

export type SessionTag = z.output<typeof SessionTagSchema>;

export const ChatAgentStatusSchema = z.object({
  sessionActors: z.array(
    z.object({
      sessionId: StoreId.SessionSchema,
      tags: z.array(SessionTagSchema),
      /** Set while its turn waits for room on a full disk to save in, with the disk's drive on Windows. */
      waitsForRoom: z.object({ drive: z.string().optional() }).optional(),
      /** Messages the person sent to go once the turn ends, oldest first; absent when none wait. */
      whenDone: z
        .array(
          z.object({
            createdAt: z.date(),
            /** The draft it was sent from, which says whether it has gone. */
            fromDraft: z.string().optional(),
            id: z.string(),
            prompt: z.string(),
          }),
        )
        .optional(),
    }),
  ),
  chatId: ChatIdSchema,
});

export type ChatAgentStatus = z.output<typeof ChatAgentStatusSchema>;
