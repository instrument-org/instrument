import { call, eventIterator } from "@orpc/server";
import { z } from "zod";

import { recordChanges } from "../../../lib/record-changes";
import { changedMessageBatches } from "../../../lib/changed-message-batches";
import { getChatInfo } from "../../../lib/chat-info";
import { RECORDS_READ_PROMPTLY_MS } from "../../../lib/chat-reads";
import { TypedError } from "../../../lib/errors";
import { readWithin } from "../../../lib/workspace-files";
import { getChatState, rateReply } from "../../../lib/chat-record";
import { chatDir } from "../../../lib/record-folders";
import {
  getUsageSummary,
  UsageSummarySchema,
} from "../../../lib/usage-summary";
import { StoreId } from "../../../schemas/store-id";
import { ChatInfoSchema } from "../../../schemas/chat-info";
import { ChatIdSchema } from "../../../schemas/chat-id";
import {
  ReplyRatingSchema,
  StoredChatStateSchema,
} from "../../../schemas/chat-state";
import { base, toORPCError } from "../../base";
import { liveRead } from "../../live-read";
import { liveChatActivity } from "./activity";
import { agentStatus } from "./agent-status";
import { chatBackgroundProcesses } from "./background-processes";
import { chatFiles, liveChatFiles } from "./files";
import { chatMarkdown } from "./export";
import { liveChatFolders, liveChatLeftOpen } from "./folders";
import { liveVideosInTheMaking } from "./videos";

/**
 * Where the user left off in a chat: the tabs its sessions drive, each with
 * its driver.
 */
const state = base
  .input(z.object({ id: ChatIdSchema }))
  .output(StoredChatStateSchema)
  .handler(({ input }) => getChatState(chatDir(input.id)));

/** The person sent feedback rating one reply: kept so its rate button shows the answer. */
const rateReplyRoute = base
  .input(
    z.object({
      id: ChatIdSchema,
      messageId: StoreId.MessageSchema,
      rating: ReplyRatingSchema,
    }),
  )
  .output(z.void())
  .handler(async ({ input }) => {
    await rateReply(chatDir(input.id), input.messageId, input.rating);
  });

const info = base
  .input(z.object({ id: ChatIdSchema }))
  .output(ChatInfoSchema)
  .handler(async ({ context, errors, input }) => {
    // The window waits on this to open the chat, so records that won't read
    // (kept in the cloud by a stuck sync engine) fail it rather than leave
    // it waiting; trying again waits on the same read.
    const result = await readWithin(
      getChatInfo(context.services.models, input.id),
      RECORDS_READ_PROMPTLY_MS,
      () =>
        new TypedError.Storage(
          `Chat ${input.id}'s records did not read in time`,
        ),
    );
    if (result.isErr()) {
      throw toORPCError(result.error, errors);
    }

    return result.value;
  });

const live = {
  /** The replies rated from this device, again on every write to its state. */
  ratedReplies: base
    .input(z.object({ id: ChatIdSchema }))
    .output(eventIterator(StoredChatStateSchema.shape.ratedReplies))
    .handler(async function* ({ input, signal }) {
      yield* liveRead({
        changes: [
          recordChanges(signal, {
            keep: (change) => change.id === input.id && change.kind === "state",
            live: false,
          }),
        ],
        read: async () => (await getChatState(chatDir(input.id))).ratedReplies,
      });
    }),
  info: base
    .input(z.object({ id: ChatIdSchema }))
    .output(eventIterator(ChatInfoSchema))
    .handler(async function* ({ context, input, signal }) {
      yield* liveRead({
        changes: [
          recordChanges(signal, {
            keep: (change) =>
              change.id === input.id &&
              // The title is on the chat's session row, where a rename writes it.
              (change.kind === "settings" ||
                change.kind === "session" ||
                change.kind === "removed"),
            live: false,
          }),
        ],
        read: () => call(info, input, { context, signal }),
      });
    }),
};

/** A record's spend across its sessions, or one session's: a task's, say. */
const UsageOfSchema = z.object({
  id: ChatIdSchema,
  sessionId: StoreId.SessionSchema.optional(),
});

const usageSummary = base
  .input(UsageOfSchema)
  .output(UsageSummarySchema)
  .handler(async ({ input, signal }) =>
    getUsageSummary(input.id, {
      signal,
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    }),
  );

const liveUsageSummary = base
  .input(UsageOfSchema)
  .output(eventIterator(UsageSummarySchema))
  .handler(async function* ({ context, input, signal }) {
    // Coalesce this chat's message/part events so a streaming turn recomputes
    // the (whole-chat) summary once per batch instead of once per event.
    const batches = changedMessageBatches({ ...input, live: true }, signal);
    try {
      yield call(usageSummary, input, { context, signal });
      for await (const _batch of batches) {
        yield call(usageSummary, input, { context, signal });
      }
    } finally {
      await batches.return();
    }
  });

/**
 * What is read of one chat beside its list row: its settings (`info`), its
 * state, the folders it reaches, the files its agents name, its background processes and its spend,
 * its agents alive, plus how many are alive across chats. Spread into `chats`.
 */
export const chatRoutes = {
  agentStatus,
  backgroundProcesses: chatBackgroundProcesses,
  files: chatFiles,
  info,
  markdown: chatMarkdown,
  rateReply: rateReplyRoute,
  live: {
    ...live,
    activity: liveChatActivity,
    files: liveChatFiles,
    videosInTheMaking: liveVideosInTheMaking,
    folders: liveChatFolders,
    leftOpen: liveChatLeftOpen,
    usageSummary: liveUsageSummary,
  },
  state,
};
