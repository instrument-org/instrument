import { eventIterator, type } from "@orpc/server";
import { z } from "zod";

import { GIVE_UP_MS } from "../../lib/chat/tasks-elsewhere";
import {
  askTurnAgain,
  runAskedTurnHere,
  turnElsewhere,
} from "../../lib/chat/turns-elsewhere";
import { recordChanges } from "../../lib/record-changes";
import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { TypedError } from "../../lib/errors";
import { atMoment, distinct, liveRead } from "../live-read";
import { base, toORPCError } from "../base";

const ListedModelSchema = z.object({
  id: z.string(),
  name: z.string(),
  provider: z.string(),
});

const TurnElsewhereSchema = z
  .object({
    askId: z.string(),
    /** When it was asked, in epoch milliseconds. */
    at: z.number(),
    device: z.string(),
    message: StoreId.MessageSchema,
    model: ListedModelSchema.optional(),
    reason: z.string().optional(),
    status: z.enum(["refused", "running", "stopping", "unanswered", "waiting"]),
  })
  .nullable();

/**
 * Where the newest turn this computer asked another one to run in the chat
 * stands, for its end line, read again as the chat's records move and at
 * the give-up time; null when there is nothing to say.
 */
const liveTurnElsewhereRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(eventIterator(TurnElsewhereSchema))
  .handler(async function* ({ input, signal }) {
    const givesUp = atMoment(signal);
    yield* distinct(
      liveRead({
        changes: [
          recordChanges(signal, {
            keep: (change) =>
              change.id === input.id &&
              (change.kind === "messages" || change.kind === "session"),
            live: false,
          }),
          givesUp.fires,
        ],
        read: async () => {
          const turn = await turnElsewhere(input.id);
          givesUp.set(
            turn?.status === "waiting"
              ? turn.at.getTime() + GIVE_UP_MS
              : undefined,
          );
          return turn ? { ...turn, at: turn.at.getTime() } : null;
        },
      }),
    );
  });

/** Run here: the turn asked of another computer, run on this one instead. */
const runHereRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(type<{ ran: boolean }>())
  .handler(async ({ context, errors, input }) => {
    try {
      return {
        ran: await runAskedTurnHere({
          chatId: input.id,
          workspaceRef: context.workspaceRef,
        }),
      };
    } catch (error) {
      throw error instanceof TypedError.NotFound ||
        error instanceof TypedError.Storage
        ? toORPCError(error, errors)
        : error;
    }
  });

/** Try again: the turn asked of the same computer once more, on `model` when another was chosen. */
const askAgainRoute = base
  .input(z.object({ id: ChatIdSchema, model: ListedModelSchema.optional() }))
  .output(type<{ asked: boolean }>())
  .handler(async ({ input }) => ({
    asked: await askTurnAgain({
      chatId: input.id,
      ...(input.model ? { model: input.model } : {}),
    }),
  }));

export const turnElsewhereRoutes = {
  askAgain: askAgainRoute,
  liveTurnElsewhere: liveTurnElsewhereRoute,
  runHere: runHereRoute,
};
