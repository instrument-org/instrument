import { eventIterator, type } from "@orpc/server";
import { z } from "zod";

import { stopTurnAndTasksHere } from "../../lib/chat/ask-actions";
import { MOVE_WAIT_MS } from "../../lib/chat/moved-turn";
import { answerAsksSoon } from "../../lib/chat/wake";
import { DeviceIdSchema } from "../../schemas/device-id";
import { GIVE_UP_MS } from "../../lib/chat/tasks-elsewhere";
import {
  askTurnAgain,
  moveTurn,
  runAskedTurnHere,
  startMovedTurnNow,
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
    movedFrom: z.string().optional(),
    reason: z.string().optional(),
    status: z.enum([
      "refused",
      "running",
      "stopping",
      "switching",
      "unanswered",
      "waiting",
    ]),
  })
  .nullable();

/**
 * Where the newest turn this computer asked another one to run in the chat
 * stands, for its end line, read again as the chat's records move, at the
 * give-up time, and when a computer it moved to stops waiting; null when
 * there is nothing to say.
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
              : turn?.status === "switching"
                ? turn.at.getTime() + MOVE_WAIT_MS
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
  .handler(async ({ input }) => {
    const asked = await askTurnAgain({
      chatId: input.id,
      ...(input.model ? { model: input.model } : {}),
    });
    if (asked) {
      // One moved to this computer is asked of it again.
      answerAsksSoon(input.id);
    }
    return { asked };
  });

/**
 * The chat's turn moved to another computer, or to this one, on `model`
 * as that computer lists it (`moveTurn`).
 */
const moveRoute = base
  .input(
    z.object({
      device: DeviceIdSchema,
      id: ChatIdSchema,
      model: ListedModelSchema.optional(),
    }),
  )
  .output(type<{ moved: boolean }>())
  .handler(async ({ context, errors, input }) => {
    try {
      const moved = await moveTurn({
        chatId: input.id,
        device: input.device,
        ...(input.model ? { model: input.model } : {}),
        stopHere: () => stopTurnAndTasksHere(input.id, context.workspaceRef),
      });
      if (moved && input.device === context.workspaceConfig.deviceId) {
        answerAsksSoon(input.id);
      }
      return { moved };
    } catch (error) {
      throw error instanceof TypedError.NotFound ||
        error instanceof TypedError.Storage
        ? toORPCError(error, errors)
        : error;
    }
  });

/** Run now: the turn moved to a computer that waits for the one before it, started without waiting. */
const startNowRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(type<{ started: boolean }>())
  .handler(async ({ input }) => {
    const started = await startMovedTurnNow(input.id);
    if (started) {
      answerAsksSoon(input.id);
    }
    return { started };
  });

export const turnElsewhereRoutes = {
  askAgain: askAgainRoute,
  liveTurnElsewhere: liveTurnElsewhereRoute,
  move: moveRoute,
  runHere: runHereRoute,
  startNow: startNowRoute,
};
