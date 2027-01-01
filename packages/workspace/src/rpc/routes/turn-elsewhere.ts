import { eventIterator, type } from "@orpc/server";
import ms from "ms";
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
  type TurnElsewhere,
  turnElsewhere,
} from "../../lib/chat/turns-elsewhere";
import { recordChanges } from "../../lib/record-changes";
import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { TypedError } from "../../lib/errors";
import { atMoment, distinct, liveRead } from "../live-read";
import { base, toORPCError } from "../base";
import { workspacePlaces } from "../../lib/workspace-places";

const ListedModelSchema = z.object({
  /** The connection picked for it there, by that computer's id for it. */
  connection: z.string().optional(),
  id: z.string(),
  name: z.string(),
  provider: z.string(),
});

const TurnElsewhereSchema = z
  .object({
    /** The ask it runs for; none for a turn that computer began by itself. */
    askId: z.string().optional(),
    /** When it was asked, or began, in epoch milliseconds. */
    at: z.number(),
    device: z.string(),
    message: StoreId.MessageSchema,
    model: ListedModelSchema.optional(),
    movedFrom: z.string().optional(),
    /** Still waiting for a computer on an earlier turn of the chat, which a Stop ends too. */
    onEarlierTurn: z.literal(true).optional(),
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
 * How often a turn running on another computer is read again with no record
 * of it moving: it holds the chat only while that computer can be at it,
 * which its `status.json` says and the chat's records do not.
 */
const LOOK_MS = ms("5 seconds");

/** When to read a turn again though none of the chat's records moved. */
function readAgainAt(turn: TurnElsewhere | undefined): number | undefined {
  if (turn === undefined) {
    return undefined;
  }
  if (turn.status === "switching") {
    return turn.at.getTime() + MOVE_WAIT_MS;
  }
  const looksAt =
    turn.askId === undefined || turn.onEarlierTurn || turn.status === "running"
      ? Date.now() + LOOK_MS
      : Infinity;
  const givesUpAt =
    turn.status === "waiting" ? turn.at.getTime() + GIVE_UP_MS : Infinity;
  const next = Math.min(looksAt, givesUpAt);
  return next === Infinity ? undefined : next;
}

/**
 * Where the chat's turn on another computer stands, for its end line, read
 * again as the chat's records move, at the give-up time, when a computer it
 * moved to stops waiting, and every `LOOK_MS` while it hangs on that
 * computer being awake; null when there is nothing to say.
 */
const liveTurnElsewhereRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(eventIterator(TurnElsewhereSchema))
  .handler(async function* ({ context, input, signal }) {
    const again = atMoment(signal);
    yield* distinct(
      liveRead({
        changes: [
          recordChanges(signal, {
            keep: (change) =>
              change.id === input.id &&
              (change.kind === "messages" || change.kind === "session"),
            live: false,
          }),
          again.fires,
        ],
        read: async () => {
          const turn = await turnElsewhere(
            context.services.workspace,
            input.id,
          );
          again.set(readAgainAt(turn));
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
          services: context.services,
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
        stopHere: () => stopTurnAndTasksHere(input.id, context.services),
        workspace: context.services.workspace,
      });
      if (moved && input.device === workspacePlaces().deviceId) {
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
