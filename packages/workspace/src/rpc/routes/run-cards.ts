import { z } from "zod";

import { answerRunAsk } from "../../lib/chat/drive-asks";
import { ChatIdSchema } from "../../schemas/chat-id";
import { base } from "../base";

/**
 * What a run card asks: its action (`run`) or Not now (`declined`), from
 * any device. Its command stops with the chat's Stop.
 */
const answer = base
  .input(
    z.object({
      askId: z.string(),
      decision: z.enum(["declined", "run"]),
      id: ChatIdSchema,
    }),
  )
  .output(z.void())
  .handler(async ({ context, input }) => {
    await answerRunAsk(
      input.id,
      input.askId,
      input.decision,
      context.workspaceRef,
    );
  });

export const runCards = { answer };
