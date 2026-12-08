import { ChatIdSchema } from "@instrument-org/workspace/electron";
import { z } from "zod";

import { runScheduledChatNow } from "../../schedules/start-schedules";
import { base } from "../base";

/**
 * The person's Run Now on a scheduled chat: a run starts at once unless the
 * chat is working, and the next run time stays as it was.
 */
const runNow = base
  .input(z.object({ id: ChatIdSchema }))
  .output(z.object({ started: z.boolean() }))
  .handler(async ({ input }) => ({
    started: await runScheduledChatNow(input.id),
  }));

export const schedules = { runNow };
