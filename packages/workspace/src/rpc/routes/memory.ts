import { eventIterator } from "@orpc/server";
import { z } from "zod";

import {
  listMemorySources,
  MemorySourceSchema,
} from "../../lib/memory/sources";
import {
  forgetMemories,
  listMemoriesAtHand,
  memoryDir,
  MemorySchema,
  putBackMemories,
  readMemory,
} from "../../lib/memory/store";
import {
  readMemoryCleanUpSince,
  writeMemoryCleanUpSince,
} from "../../lib/memory/memory-records";
import { refreshChatRow } from "../../lib/chat/live-chat-list";
import { turnUpdateMemories } from "../../lib/schedule/update-memories";
import { publisher } from "../publisher";
import { ListedAtSchema } from "./chats";
import { ChangesCardSchema, markCardUndone } from "../../lib/chat/card-undone";
import { undoMemoryChanges } from "../../lib/memory/undo-memory-changes";
import { changesTo } from "../../lib/live-changes";
import { base } from "../base";
import { liveRead } from "../live-read";
import { recordAction } from "../../lib/actions/log";

const MemoryFolderSchema = z.object({
  /** When memories start counting toward the offer to clean them up, in ms since the epoch; 0 when never set. */
  cleanUpSince: z.number(),
  /** Where the files are, for a viewer that opens the folder. */
  dir: z.string(),
  memories: MemorySchema.array(),
  /** Memories whose files are not on this computer to read yet, by name. */
  notAtHand: z.string().array(),
  /** Memories whose files can't be read, by name. */
  unreadable: z.string().array(),
});

/** What the conversation remembers about the user: the folder, and every memory in it newest first. */
async function readMemoryFolder() {
  const dir = memoryDir();
  const [{ memories, notAtHand, unreadable }, cleanUpSince] = await Promise.all(
    [listMemoriesAtHand(dir), readMemoryCleanUpSince(dir)],
  );
  return { cleanUpSince, dir, memories, notAtHand, unreadable };
}

/** The memory folder, re-read whenever a memory is saved, corrected, or forgotten. */
const liveListMemoryRoute = base
  .output(eventIterator(MemoryFolderSchema))
  .handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [changesTo("memory.changed", signal)],
      read: readMemoryFolder,
    });
  });

/**
 * Sets when memories start counting toward the Memory page's offer to clean
 * them up: dismissing the offer, or starting a clean-up.
 */
const setCleanUpSinceRoute = base
  .input(z.object({ since: z.number() }))
  .handler(async ({ input }) => {
    await writeMemoryCleanUpSince(memoryDir(), input.since);
    publisher.publish("memory.changed", null);
  });

/** The coding agents on this computer whose memory is there to import. */
const listMemorySourcesRoute = base
  .output(MemorySourceSchema.array())
  .handler(() => listMemorySources());

/** The file a memory is in, by its name, or null when no memory has that name. */
const locateMemoryRoute = base
  .input(z.object({ name: z.string() }))
  .output(z.string().nullable())
  .handler(
    async ({ input }) =>
      (await readMemory(memoryDir(), input.name))?.path ?? null,
  );

/** A memory moved to the Trash, and what puts it back from there. */
const ForgottenMemorySchema = z.object({
  at: z.number(),
  chat: MemorySchema.shape.chat,
  name: z.string(),
  putBack: z.string(),
});

/**
 * Moves the named memories to the Trash. Names with no memory are passed
 * over. Answers the names of those moved, and what `putBack` takes to bring
 * them back, or null when any of them can't come back from the Trash.
 */
const forgetMemoryRoute = base
  .input(z.object({ names: z.array(z.string()).min(1) }))
  .output(
    z.object({
      forgotten: z.string().array(),
      putBack: ForgottenMemorySchema.array().nullable(),
    }),
  )
  .handler(async ({ context, input }) => {
    // Each recorded as it goes, so one the Trash refused leaves the rest.
    const forgotten = await forgetMemories(memoryDir(), input.names, {
      onForgotten: (name) => {
        recordAction({
          did: "forgotten",
          kind: "change",
          name,
          thing: "memory",
        });
      },
      trash: context.services.trash,
    });
    const putBack = forgotten.flatMap(({ at, chat, name, putBack: id }) =>
      id === null ? [] : [{ at, ...(chat ? { chat } : {}), name, putBack: id }],
    );
    return {
      forgotten: forgotten.map(({ name }) => name),
      putBack:
        putBack.length === forgotten.length && putBack.length > 0
          ? putBack
          : null,
    };
  });

/** Brings memories back from the Trash, by what forgetting them answered. */
const putBackMemoriesRoute = base
  .input(z.object({ memories: ForgottenMemorySchema.array().min(1) }))
  .handler(async ({ context, input }) => {
    await putBackMemories(memoryDir(), input.memories, {
      onPutBack: (name) => {
        recordAction({
          did: "put back",
          kind: "change",
          name,
          thing: "memory",
        });
      },
      trash: context.services.trash,
    });
  });

/**
 * Puts back what a turn's `instrument memory` commands saved or forgot,
 * where each memory still says what the turn left, and marks the card
 * undone.
 */
const undoMemoryChangesRoute = base
  .input(
    z.object({
      /** The card the Undo is on, which is marked undone. */
      card: ChangesCardSchema.optional(),
      changes: z.array(
        z.object({
          memory: z.object({
            after: z.string().nullable(),
            before: z.string().nullable(),
          }),
          name: z.string(),
        }),
      ),
    }),
  )
  .output(z.object({ skipped: z.number(), undone: z.number() }))
  .handler(async ({ context, input }) => {
    const { undoneNames, ...outcome } = await undoMemoryChanges(
      context.services.trash,
      input.changes,
    );
    // Recorded before the card is marked, which can fail with the memories
    // already back.
    if (undoneNames.length > 0) {
      recordAction({
        did: "undone",
        kind: "change",
        name: undoneNames.join(", "),
        thing: "memory",
      });
    }
    if (input.card) {
      await markCardUndone(input.card, outcome, { cardOf: "memory" });
    }
    return outcome;
  });

/**
 * Turns the weekly Update memories chat on or off (`turnUpdateMemories`), and
 * answers with where the live chat list stands once its row shows it;
 * `needsModel` where there is no chat and no model to make one on.
 */
const setWeeklyUpdatesRoute = base
  .input(z.object({ on: z.boolean() }))
  .output(z.object({ listed: ListedAtSchema, needsModel: z.boolean() }))
  .handler(async ({ context, input }) => {
    const chatId = await turnUpdateMemories(input.on, context.services);
    return {
      listed: chatId === undefined ? null : await refreshChatRow(chatId),
      needsModel: input.on && chatId === undefined,
    };
  });

export const memory = {
  forget: forgetMemoryRoute,
  live: { list: liveListMemoryRoute },
  locate: locateMemoryRoute,
  putBack: putBackMemoriesRoute,
  setCleanUpSince: setCleanUpSinceRoute,
  setWeeklyUpdates: setWeeklyUpdatesRoute,
  sources: listMemorySourcesRoute,
  undoChanges: undoMemoryChangesRoute,
};
