import { z } from "zod";

import { answerRunAsk, stopRunAsk } from "../../lib/chat/drive-asks";
import { ChatIdSchema } from "../../schemas/chat-id";
import { base } from "../base";

/**
 * What a run card asks: Run or Don’t run from any device, and Stop while
 * its command runs, on the computer that runs it.
 */

const CardInput = z.object({ askId: z.string(), id: ChatIdSchema });

/** Run or Don’t run. */
const answer = base
  .input(CardInput.extend({ decision: z.enum(["declined", "run"]) }))
  .output(z.void())
  .handler(async ({ context, input }) => {
    await answerRunAsk(
      input.id,
      input.askId,
      input.decision,
      context.workspaceRef,
    );
  });

/** Stop, while the card's command runs here. */
const stop = base
  .input(CardInput)
  .output(z.void())
  .handler(({ input }) => {
    stopRunAsk(input.askId);
  });

export const runCards = { answer, stop };
