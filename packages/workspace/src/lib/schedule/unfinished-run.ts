import { AIProviderTypeSchema } from "@instrument-org/shared";
import { z } from "zod";

import { ChatIdSchema } from "../../schemas/chat-id";
import { type RunRefusal } from "./run-verdict";

/**
 * A scheduled chat's run that waits on the person, one per chat: what kept
 * it from finishing, and where the run they asked for since stands. Worked
 * out from the chat's records and its schedule, never stored.
 */
export const UnfinishedRunSchema = z.object({
  chatId: ChatIdSchema,
  /** The first run time missed, in epoch ms; for a run that started, the same as `last`. */
  first: z.number(),
  /** The last run time missed; for a run that started, when it stopped, or the run time it was for where it did nothing. */
  last: z.number(),
  /** How many run times the other computer missed, for `otherComputer` alone. */
  missed: z.number().optional(),
  /** Whether it had answered or used a tool before it stopped. */
  partway: z.literal(true).optional(),
  /**
   * Where a run of the chat stands since: waiting its turn (`starting`),
   * under way, or over with a question for the person. Absent while nothing
   * has been asked for, and the run waits on the person to say.
   */
  progress: z.enum(["asking", "running", "starting"]).optional(),
  /** What the model it ran on, or was to, is reached through, for `refused` alone. */
  provider: z.object({ id: z.string(), type: AIProviderTypeSchema }).optional(),
  /**
   * `appClosed`: its times passed with the app closed. `cutOff`: the app
   * closed on it. `failed`: it stopped on an error, its nudges included.
   * `otherComputer`: the computer that runs the schedule let its times pass.
   * `refused`: its model request was refused, or its model isn't there.
   */
  reason: z.enum(["appClosed", "cutOff", "failed", "otherComputer", "refused"]),
  /** What refused it, for `refused` alone; `model` where the chat's model isn't there. */
  refusal: z
    .enum([
      "content",
      "disk",
      "model",
      "payment",
      "plan",
      "sign-in",
      "too-long",
      "unsendable",
      "usage",
    ] satisfies ("model" | RunRefusal)[])
    .optional(),
});

export type UnfinishedRun = z.output<typeof UnfinishedRunSchema>;

/** The dismissal of a chat's run that didn't finish, by its chat, with the time it is skipped through as `about`. */
export function skippedRunKey(chat: string): string {
  return `skipped-run/${chat}`;
}

/** How a run that started and stopped short left off. */
export type StoppedRun = Pick<
  UnfinishedRun,
  "partway" | "provider" | "refusal"
> & {
  /** When it stopped, or the run time it was for where it did nothing, in epoch ms. */
  at: number;
  reason: "cutOff" | "failed" | "refused";
};
