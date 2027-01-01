import {
  AIGatewayModelURI,
  ModelChoiceSchema,
} from "@instrument-org/ai-gateway";
import { call, eventIterator, ORPCError, type } from "@orpc/server";
import { max } from "radashi";
import { z } from "zod";

import { TypedError } from "../../lib/errors";
import { recordAction } from "../../lib/actions/log";
import { modelWords } from "../../lib/actions/model-words";
import { type ActionInput } from "../../lib/actions/schema";
import { chatTitle } from "../../lib/chat-info";
import { ChatWrites } from "../../lib/chat-writes";
import { cappedTitle } from "../../lib/folder-name";
import { projectDetails } from "../../lib/chat/projects";
import { isWorking, ownMessages } from "../../lib/chat/activity";
import {
  taskRanOn,
  unstartedTasks,
  workingElsewhere,
} from "../../lib/chat/tasks-elsewhere";
import { latestStepIn } from "../../lib/chat/step-label";
import { readTaskSlices } from "../../lib/chat/read-task-slices";
import { branchChat } from "../../lib/chat/branch-chat";
import { chatErrorsForAgentText } from "../../lib/chat/chat-errors-for-agent";
import { ensureChat, listChatIds } from "../../lib/chat/chat-records";
import { findMessages } from "../../lib/workspace-index";
import {
  chatModelChoice,
  chatModelURI,
  scheduledModelHere,
  setChatComputer,
  setChatModel,
  setChatModelChoice,
} from "../../lib/chat-settings";
import { DeviceIdSchema } from "../../schemas/device-id";
import {
  type MessageCardState,
  messageCardStates,
} from "../../lib/message-card-states";
import { type UntoldEdits, untoldEdits } from "../../lib/untold-edits";
import { ChatReads } from "../../lib/chat-reads";
import { createWriteQueue } from "../../lib/create-write-queue";
import { messageAtFence } from "../../lib/message-card-sends";
import {
  isSendablePrompt,
  PROMPTS_SENT_KEY,
  promptSentAt,
  promptsSentOf,
} from "../../lib/prompt-card";
import { ChangesCardSchema, markCardUndone } from "../../lib/chat/card-undone";
import {
  chatById,
  markChatRead,
  markChatUnread,
  renameChat,
  setChatStarred,
  setChatProject,
  settleChatTitle,
  unarchiveChat,
} from "../../lib/chat/chats";
import { archiveChatAndTabs, undoChatChanges } from "../../lib/chat/organize";
import {
  type ChatTask,
  ChatTaskSchema,
  listChildTasks,
} from "../../lib/chat/children";
import { chatRow, ChatRowSchema } from "../../lib/chat/chat-row";
import { liveChatRows, refreshChatRow } from "../../lib/chat/live-chat-list";
import { retitleChat } from "../../lib/chat/retitle";
import { changesTo } from "../../lib/live-changes";
import {
  changeChatSchedule,
  keepScheduleStop,
  ScheduleChangeSchema,
} from "../../lib/schedule/change-schedule";
import {
  runMissedRuns,
  runScheduledChatNow,
  skipUnfinishedRuns,
  unfinishedRuns,
} from "../../lib/schedule/run-schedules";
import { UnfinishedRunSchema } from "../../lib/schedule/unfinished-run";
import { ScheduleSchema } from "../../schemas/schedule";
import { TaskStatusKindSchema, taskStatus } from "../../lib/chat/task-status";
import { answerQuestionAsk, declineSignInAsk } from "../../lib/chat/drive-asks";
import { openAsksOf, openAsksUntil } from "../../lib/chat/open-asks";
import { AskSchema, SignInAskSchema } from "../../schemas/chat-state";
import {
  computerName,
  computerOf,
  signInOfCall,
  thisDevice,
} from "../../lib/chat/asks";
import { SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { recordChanges } from "../../lib/record-changes";
import {
  chatOfSession,
  isChatLeaving,
  resolveChat,
  sessionOfChat,
} from "../../lib/record-folders";
import { deleteChat, putBackDeletedChat } from "../../lib/delete-chat";
import {
  offerAgain,
  offerUndoOf,
  removeForGood,
} from "../../lib/remove-deleted-chats";
import { takeUndoOffer, undoOfferStands } from "../../lib/undo-offers";
import {
  FileVersionHistorySchema,
  fileVersionHistory,
  restoreFileVersion,
  RestoreRefusal,
  UndoableReplySchema,
  undoableReplies,
  undoReplyFiles,
} from "../../lib/chat/file-version-history";
import { StoreId } from "../../schemas/store-id";
import { ChecklistTickSchema } from "../../schemas/checklist-tick";
import { MessageCardEditSchema } from "../../schemas/message-card-edit";
import { ChatIdSchema, type ChatId } from "../../schemas/chat-id";
import { type ListedAt } from "../../lib/chat/chat-list-events";
import { chatRoutes } from "./chat";
import { message } from "./message";
import { base, toORPCError } from "../base";
import { atMoment, distinct, liveRead, where } from "../live-read";
import { turnElsewhereRoutes } from "./turn-elsewhere";
import { publisher } from "../publisher";
import {
  chatNextMessages,
  watchNextMessage,
} from "../../lib/chat/next-message";
import { type Workspace } from "../../lib/workspace";

/** A task the chat started, as its tasks screen lists it. */
const ChildTaskSchema = ChatTaskSchema.extend({
  /** The other computer it runs or last ran on; absent for one of this computer's, and for one with no log here, whose line names it. */
  computer: z.string().optional(),
  /** Where it stands and the line the list says about it. */
  status: z.object({
    kind: TaskStatusKindSchema,
    line: z.string(),
    summary: z.string().optional(),
  }),
  /**
   * Its own log cut into the stretches its cards in the chat stand for, oldest
   * first: from its start, and from each message the chat sent it after
   * (`TaskSlice`).
   */
  slices: z.array(
    z.object({
      apps: z.array(z.string()).optional(),
      endedAt: z.date(),
      failed: z.literal(true).optional(),
      files: z.array(z.string()).optional(),
      from: StoreId.MessageSchema,
      handedOn: z.literal(true).optional(),
      line: z.string().optional(),
      projects: z.array(z.string()).optional(),
      readsHealth: z.literal(true).optional(),
      sites: z.array(z.string()).optional(),
      startedAt: z.date(),
    }),
  ),
  /** The label of its newest step of its own, when it gave one. */
  step: z.string().optional(),
  /**
   * Whether a stop has something to end: an agent at work, here or on
   * another computer, or a wait on a card it ran into, which the stop
   * takes it off.
   */
  stoppable: z.boolean(),
  /**
   * It was asked of another computer and its log is not here: it has not
   * started there, or not yet. Nothing of it opens.
   */
  unstarted: z.literal(true).optional(),
  /** Whether an agent of its is at work, or it waits to start on another computer. */
  working: z.boolean(),
});

export type ChildTask = z.output<typeof ChildTaskSchema>;

/** The tasks a chat created, newest activity first. */
async function childTasks(
  workspace: Workspace,
  id: ChatId,
): Promise<ChildTask[]> {
  const tasks = await listChildTasks(id);
  const rows = await Promise.all(
    tasks.map((task) => childTaskRow(workspace, id, task)),
  );
  const unstarted = (await unstartedTasks(id)).map(
    ({ task, ...standing }) =>
      ({
        ...task,
        ...standing,
        slices: [],
        // What a card says while the task waits to start there.
        ...(standing.working && { step: standing.status.line }),
        unstarted: true,
      }) satisfies ChildTask,
  );
  return [...rows, ...unstarted].sort(
    (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime(),
  );
}

/** One task's row, read from its own transcript and the chat's cards. */
async function childTaskRow(
  workspace: Workspace,
  id: ChatId,
  task: ChatTask,
): Promise<ChildTask> {
  const ref = { sessionId: task.id, chatId: id };
  const running = isWorking(workspace, id, task.id);
  // Another computer's task is at work there, and its Stop asks that
  // computer to stop it.
  const working = running || (await workingElsewhere(workspace, id, task.id));
  const messages = await ownMessages(ref);
  const step = latestStepIn(messages, task.title);
  const ranOn = await taskRanOn(id, task.id);
  const isOther = ranOn && (await computerOf(ranOn)) !== thisDevice();
  return {
    ...task,
    ...(isOther && { computer: await computerName(ranOn) }),
    slices: await readTaskSlices(ref, { messages, working }),
    status: await taskStatus({
      ...ref,
      isRunning: working,
      title: task.title,
    }),
    ...(step ? { step } : {}),
    stoppable: working || (await openAsksOf(id, task.id)).length > 0,
    working,
  };
}

/**
 * A chat's tasks, then again after each burst of changes to what a row
 * shows: its title, its status and its step are in the chat's store and the
 * cards in its state, and whether it works is its session's agent. A change
 * to a running turn's memory alone moves only the step of the task it is
 * to (a call still being typed), so only that task's row is read again, and
 * one to the chat's own turn reads nothing.
 */
async function* liveChildTasks(
  workspace: Workspace,
  chatId: ChatId,
  signal: AbortSignal | undefined,
): AsyncGenerator<ChildTask[]> {
  const own = sessionOfChat(chatId);
  let whole = false;
  const named = new Set<StoreId.Session>();
  // Heard at publish, ahead of the batch that carries it, so the batch that
  // wakes the loop finds every session its changes named.
  const changes = recordChanges(signal, {
    keep: (change) => {
      if (change.id !== chatId || change.kind === "settings") {
        return false;
      }
      if (change.live && change.message) {
        if (change.message.sessionId === own) {
          return false;
        }
        named.add(change.message.sessionId);
      } else {
        whole = true;
      }
      return true;
    },
    // A task's row shows its step and last words as they stream in.
    live: true,
  });
  let tasks = await childTasks(workspace, chatId);
  yield tasks;
  for await (const _batch of changes) {
    const readAll = whole;
    const moved = new Set(named);
    whole = false;
    named.clear();
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by the keep callback while the batch was awaited
    tasks = readAll
      ? await childTasks(workspace, chatId)
      : await Promise.all(
          tasks.map((row) => {
            if (!moved.has(row.id)) {
              return Promise.resolve(row);
            }
            const {
              slices: _slices,
              status: _status,
              step: _step,
              stoppable: _stoppable,
              unstarted: _unstarted,
              working: _working,
              ...task
            } = row;
            return childTaskRow(workspace, chatId, task);
          }),
        );
    yield tasks;
  }
}

/**
 * A chat's tasks once, as the live list's first answer. The id must be a
 * chat's: nothing lists every chat's tasks.
 */
const childTasksRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(ChildTaskSchema.array())
  .handler(async ({ context, errors, input }) => {
    const chatId = resolveChat(input.id);
    if (!chatId) {
      throw errors.NOT_FOUND({ message: "That chat is not there any more." });
    }
    return await childTasks(context.services.workspace, chatId);
  });

/** A chat's tasks, re-read whenever one of them may have changed. */
const liveChildTasksRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(eventIterator(ChildTaskSchema.array()))
  .handler(async function* ({ context, errors, input, signal }) {
    const chatId = resolveChat(input.id);
    if (!chatId) {
      throw errors.NOT_FOUND({ message: "That chat is not there any more." });
    }
    yield* distinct(liveChildTasks(context.services.workspace, chatId, signal));
  });

/**
 * Each task's title, by its session, for a tab that names one: re-read only
 * when a session's header or settings move, which is where a title is
 * written, so a turn's messages never wake it.
 */
const liveTaskTitlesRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(
    eventIterator(
      z.array(z.object({ id: StoreId.SessionSchema, title: z.string() })),
    ),
  )
  .handler(async function* ({ errors, input, signal }) {
    const chatId = resolveChat(input.id);
    if (!chatId) {
      throw errors.NOT_FOUND({ message: "That chat is not there any more." });
    }
    yield* distinct(
      liveRead({
        changes: [
          recordChanges(signal, {
            keep: (change) =>
              change.id === chatId &&
              (change.kind === "session" || change.kind === "removed"),
            live: false,
          }),
        ],
        read: async () =>
          (await listChildTasks(chatId)).map(({ id, title }) => ({
            id,
            title,
          })),
      }),
    );
  });

/**
 * Where the live chat list stands once a request is in its rows: the run of
 * the list and its revision, or none when no list is read.
 */
export const ListedAtSchema = z
  .object({ epoch: z.string(), rev: z.number() })
  .nullable();

/** What was done to one chat, and what it was renamed from or moved or changed to. */
type ChatChange =
  Extract<ActionInput, { id: string; thing: "chat" }> extends infer Change
    ? Change extends unknown
      ? Omit<Change, "id" | "kind" | "name" | "thing">
      : never
    : never;

/**
 * Records a change the person made to a chat, under the title given; a chat
 * with no title to read is passed over.
 */
function recordChatChange(
  chatId: ChatId,
  title: string | undefined,
  change: ChatChange,
) {
  if (title !== undefined) {
    recordAction({
      ...change,
      id: chatId,
      kind: "change",
      name: title,
      thing: "chat",
    });
  }
}

/**
 * Acts on the chat an id names; an id that is no chat's does nothing, and
 * an act that answers `false`, for a change that was not saved, throws.
 * Answers with where the live chat list stands once it has read the chat's
 * row again after the act, changed or not, which is what a window waits for
 * before it takes back what it painted ahead of the request.
 */
async function whenChat(
  id: ChatId,
  act: (chatId: ChatId) => Promise<boolean>,
): Promise<ListedAt | null> {
  const chatId = resolveChat(id);
  if (chatId && !(await act(chatId))) {
    throw new TypedError.Storage("The change to the chat was not saved");
  }
  return await refreshChatRow(chatId ?? id);
}

/** One chat as the list shows it, or none for an id that is not a chat's. */
const chatByIdRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(ChatRowSchema.optional())
  .handler(async ({ context, input }) => {
    const chat = await chatById(context.services.workspace, input.id);
    return chat && chatRow(chat);
  });

/**
 * The chats among `chatIds` the words were said in, newest first, each with
 * the words around the newest message that says them (`findMessages`). A chat
 * left out of `chatIds` takes no place from those in it.
 */
const findMessagesRoute = base
  .input(
    z.object({
      chatIds: ChatIdSchema.array(),
      /** Every chat found, where none is given. */
      limit: z.number().int().positive().max(50).optional(),
      words: z.string().max(200),
    }),
  )
  .output(
    z.array(
      z.object({
        at: z.number(),
        chatId: ChatIdSchema,
        excerpt: z.array(z.object({ isMatch: z.boolean(), text: z.string() })),
      }),
    ),
  )
  .handler(({ input }) => {
    const known = new Set(listChatIds());
    return findMessages(input.words, {
      chatIds: new Set(input.chatIds.filter((id) => known.has(id))),
      limit: input.limit ?? Infinity,
    });
  });

/**
 * The chats, oldest first: every row, then the rows each change moved and
 * the chats gone, numbered so a reader that misses one starts over. See
 * `liveChatRows`.
 */
const liveChatRowsRoute = base
  .output(
    eventIterator(
      z.discriminatedUnion("kind", [
        z.object({
          epoch: z.string(),
          kind: z.literal("snapshot"),
          rev: z.number(),
          rows: ChatRowSchema.array(),
        }),
        z.object({
          epoch: z.string(),
          from: z.number(),
          kind: z.literal("patch"),
          removed: ChatIdSchema.array(),
          rev: z.number(),
          upserts: ChatRowSchema.array(),
        }),
      ]),
    ),
  )
  .handler(async function* ({ context, signal }) {
    for await (const event of liveChatRows(
      context.services.workspace,
      signal,
    )) {
      yield event.kind === "snapshot"
        ? { ...event, rows: event.rows.map(chatRow) }
        : { ...event, upserts: event.upserts.map(chatRow) };
    }
  });

/** Takes a chat's unread mark off: the user has looked at it, or said so. */
const readChatRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(ListedAtSchema)
  .handler(async ({ input }) => {
    return await whenChat(input.id, markChatRead);
  });

/** Marks a chat unread by the user's hand, which holds until they come back to it. */
const unreadChatRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(ListedAtSchema)
  .handler(async ({ input }) => {
    return await whenChat(input.id, (chatId) =>
      markChatUnread(chatId, { byUser: true }),
    );
  });

/**
 * Puts a chat away: out of the inbox, still in the list, marked, and
 * stopped (`archiveChatAndTabs`).
 */
const archiveChatRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(ListedAtSchema)
  .handler(async ({ context, input }) => {
    return await whenChat(input.id, async (chatId) => {
      const wasArchived =
        (await chatById(context.services.workspace, chatId))?.archived === true;
      const { archived } = await archiveChatAndTabs(chatId, context.services);
      if (archived && !wasArchived) {
        recordChatChange(chatId, await chatTitle(chatId), { did: "archived" });
      }
      return archived;
    });
  });

/** Stars a chat, or takes the star off. */
const starChatRoute = base
  .input(z.object({ id: ChatIdSchema, starred: z.boolean() }))
  .output(ListedAtSchema)
  .handler(async ({ input }) => {
    return await whenChat(input.id, (chatId) =>
      setChatStarred(chatId, input.starred),
    );
  });

/** Brings a chat back into the inbox. */
const unarchiveChatRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(ListedAtSchema)
  .handler(async ({ context, input }) => {
    return await whenChat(input.id, async (chatId) => {
      const wasArchived =
        (await chatById(context.services.workspace, chatId))?.archived === true;
      const unarchived = await unarchiveChat(chatId);
      if (unarchived && wasArchived) {
        recordChatChange(chatId, await chatTitle(chatId), {
          did: "unarchived",
        });
      }
      return unarchived;
    });
  });

/**
 * Names a chat again from where it stands now, on the user's ask, as
 * often as they ask; answers with the title it has afterward and where the
 * live chat list stands once its row shows it, or nothing when there was
 * nothing to name it from. A name the user asked for settles the title the
 * same as one they typed.
 */
const retitleChatRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(z.object({ listed: ListedAtSchema, title: z.string().optional() }))
  .handler(async ({ context, input }) => {
    const sessionId = sessionOfChat(input.id);
    if (!sessionId) {
      return { listed: null };
    }
    const title = await retitleChat({
      id: input.id,
      models: context.services.models,
      sessionId,
      workspace: context.services.workspace,
    });
    if (title === undefined) {
      return { listed: null };
    }
    await settleChatTitle(input.id);
    return { listed: await refreshChatRow(input.id), title };
  });

/** Names a chat as the user typed it. */
const renameChatRoute = base
  .input(z.object({ id: ChatIdSchema, title: z.string().trim().min(1) }))
  .output(ListedAtSchema)
  .handler(async ({ input }) => {
    return await whenChat(input.id, async (chatId) => {
      // The title as it is stored, which a long one is cut to.
      const title = cappedTitle(input.title);
      const from = await chatTitle(chatId);
      const renamed = await renameChat(chatId, input.title);
      if (renamed && from !== title) {
        recordChatChange(chatId, title, {
          did: "renamed",
          ...(from === undefined ? {} : { from }),
        });
      }
      return renamed;
    });
  });

/**
 * Takes back what a turn's `chats` commands did, from its note's entries:
 * each field goes back to what it held before, but for one changed since.
 */
const undoChatChangesRoute = base
  .input(
    z.object({
      /** The card the Undo is on, which is marked undone. */
      card: ChangesCardSchema.optional(),
      changes: z.array(SessionMessageDataPart.ChatChangeSchema),
    }),
  )
  .output(z.object({ skipped: z.number(), undone: z.number() }))
  .handler(async ({ context, input }) => {
    const { undoneChanges, ...outcome } = await undoChatChanges(
      input.changes,
      context.services,
    );
    // Recorded before the card is marked, which can fail with the chats
    // already back.
    if (undoneChanges.length > 0) {
      const titles = await Promise.all(
        [...new Set(undoneChanges.map((change) => change.chat))].map(
          async (chat) => (await chatTitle(chat)) ?? "a chat",
        ),
      );
      recordAction({
        did: "undone",
        kind: "change",
        name: titles.join(", "),
        thing: "chat",
      });
    }
    if (input.card) {
      await markCardUndone(input.card, outcome);
    }
    return outcome;
  });

/**
 * The person's change to a chat's schedule from its line or its row, which
 * answers with the schedule before it, for the Undo of a Stop or a move.
 */
const changeScheduleRoute = base
  .input(z.object({ change: ScheduleChangeSchema, id: ChatIdSchema }))
  .output(z.object({ before: ScheduleSchema.nullable() }))
  .handler(async ({ context, input }) => {
    const chatId = resolveChat(input.id);
    if (!chatId) {
      return { before: null };
    }
    const changed = await changeChatSchedule(chatId, input.change);
    // A Stop stays in the chat as history, unless a turn is writing there.
    if (
      input.change.kind === "stop" &&
      changed.before &&
      !isWorking(context.services.workspace, chatId)
    ) {
      await keepScheduleStop(chatId, changed.before);
    }
    await refreshChatRow(chatId);
    return changed;
  });

/**
 * The person's Run Now on a scheduled chat, or Run Once on This Computer on
 * one another computer runs (`runScheduledChatNow`): a run starts here at once
 * unless the chat is working, and the next run time stays as it was.
 */
const runScheduleNowRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(z.object({ started: z.boolean() }))
  .handler(async ({ input }) => ({
    started: await runScheduledChatNow(input.id),
  }));

/**
 * The scheduled chats with a run that didn't finish, at most one each: missed,
 * cut off, failed or refused, with where the run asked for since stands
 * (`UnfinishedRun`). Read again as they run, are skipped on any computer, and
 * their schedules change.
 */
const liveUnfinishedRunsRoute = base
  .output(eventIterator(z.array(UnfinishedRunSchema)))
  .handler(async function* ({ signal }) {
    yield* distinct(
      liveRead({
        changes: [
          publisher.subscribe("schedule.unfinishedRuns", { signal }),
          changesTo("dismissal.changed", signal),
        ],
        read: () => unfinishedRuns(),
      }),
    );
  });

/** The person's yes to running what these chats didn't finish, one run each, their starts at least a minute apart. */
const runMissedRoute = base
  .input(z.object({ ids: z.array(ChatIdSchema) }))
  .output(z.void())
  .handler(({ input }) => runMissedRuns(input.ids));

/** The person's no to it: these chats wait on them no more, and run at their next times. */
const skipUnfinishedRoute = base
  .input(z.object({ ids: z.array(ChatIdSchema) }))
  .output(z.void())
  .handler(({ input }) => skipUnfinishedRuns(input.ids));

/**
 * A computer a chat's records name by its device: whether it is this one, and
 * the name it goes by. One with this computer's own name, as a computer set up
 * from its backup may have, is "another computer", since the name would read
 * as this one.
 */
const computerRoute = base
  .input(z.object({ device: DeviceIdSchema }))
  .output(z.object({ here: z.boolean(), name: z.string() }))
  .handler(async ({ input }) => {
    const here = input.device === thisDevice();
    const name = await computerName(input.device);
    const isNamedAsThis = !here && name === (await computerName(thisDevice()));
    return { here, name: isNamedAsThis ? "another computer" : name };
  });

/** Files a chat under a project, or under none with `null`. */
const setChatProjectRoute = base
  .input(z.object({ id: ChatIdSchema, project: z.string().nullable() }))
  .output(ListedAtSchema)
  .handler(async ({ context, input }) => {
    return await whenChat(input.id, async (chatId) => {
      const before =
        (await chatById(context.services.workspace, chatId))?.project ?? null;
      if (!(await setChatProject(chatId, input.project))) {
        return false;
      }
      // Read back, since a project that is none any more files it under none.
      const after =
        (await chatById(context.services.workspace, chatId))?.project ?? null;
      if (after === before) {
        return true;
      }
      const project =
        after === null ? undefined : (await projectDetails(after))?.name;
      recordChatChange(chatId, await chatTitle(chatId), {
        did: "moved",
        ...(project === undefined ? {} : { to: project }),
      });
      return true;
    });
  });

/**
 * Picks the model the chat runs on, and what is asked of it, from its next
 * turn on: the one it starts itself, such as a task's event waking it, as
 * well as the one a send starts.
 */
const setChatModelRoute = base
  .input(
    z.object({
      id: ChatIdSchema,
      /** What was chosen for the model, `null` for its defaults; left out, the chat's stands. */
      modelChoice: ModelChoiceSchema.nullable().optional(),
      modelURI: AIGatewayModelURI.Schema,
    }),
  )
  .output(z.void())
  .handler(async ({ context, errors, input }) => {
    const before = await chatModelURI(context.services.models, input.id);
    const modelSet = await setChatModel(
      context.services.models,
      input.id,
      input.modelURI,
    );
    if (modelSet.isErr()) {
      throw toORPCError(modelSet.error, errors);
    }
    if (before !== input.modelURI) {
      recordChatChange(input.id, await chatTitle(input.id), {
        did: "model changed",
        to: modelWords(input.modelURI),
      });
    }
    if (input.modelChoice !== undefined) {
      const chosen = await setChatModelChoice(input.id, input.modelChoice);
      if (chosen.isErr()) {
        throw toORPCError(chosen.error, errors);
      }
    }
  });

/** The models of the chats given whose schedules run on this computer (`scheduledModelHere`), the rest left out. */
const scheduledModelsRoute = base
  .input(z.object({ ids: z.array(ChatIdSchema) }))
  .output(
    z.array(
      z.object({
        id: ChatIdSchema,
        isChosenHere: z.boolean(),
        modelURI: AIGatewayModelURI.Schema,
      }),
    ),
  )
  .handler(async ({ context, input }) => {
    const read = await Promise.all(
      input.ids.map(async (id) => {
        const model = await scheduledModelHere(context.services.models, id);
        return model && { id, ...model };
      }),
    );
    return read.filter((each) => each !== undefined);
  });

/**
 * Keeps the computer the person picked for the chat's messages, which its
 * composer on this computer opens on from then on; `null` is this one.
 */
const setChatComputerRoute = base
  .input(z.object({ device: DeviceIdSchema.nullable(), id: ChatIdSchema }))
  .output(z.void())
  .handler(async ({ errors, input }) => {
    const set = await setChatComputer(input.id, input.device);
    if (set.isErr()) {
      throw toORPCError(set.error, errors);
    }
  });

/**
 * A chat's record, made before the window shows it, so the window never asks
 * for a chat that is not there yet, and named for the words it opens with.
 * The window picks the session its conversation will have, which is what
 * makes asking again safe: the same session answers with the same chat.
 * A chat made with a project is filed under it before the window shows it,
 * answering with where the list stands once its row has the project.
 */
const ensureChatRoute = base
  .input(
    z.object({
      firstWords: z.string().optional(),
      /** The project the chat is filed under from the start. */
      project: z.string().optional(),
      sessionId: StoreId.SessionSchema,
    }),
  )
  .output(z.object({ id: ChatIdSchema, listed: ListedAtSchema.optional() }))
  .handler(async ({ input }) => {
    const id = await ensureChat(input.sessionId, input.firstWords);
    if (input.project === undefined) {
      return { id };
    }
    await setChatProject(id, input.project);
    return { id, listed: await refreshChatRow(id) };
  });

/** One Send at a time per reply, so a second press waits and finds the first. */
const promptSends = createWriteQueue();

/**
 * Starts a new chat from a prompt card in a reply, named by its place among
 * the reply's message fences: the words the card shows, edited or not, as its
 * first message, filed under this chat's project and run on this chat's
 * model, then written onto the reply's part as sent, which every device
 * reads. A card already sent answers with the chat it started and starts
 * nothing, so a second press, here or on another device that has read the
 * first, opens that chat.
 */
const sendPromptRoute = base
  .input(
    z.object({
      body: z.string().min(1),
      fence: z.number().int().nonnegative(),
      id: ChatIdSchema,
      messageId: StoreId.MessageSchema,
      partId: StoreId.PartSchema,
      sessionId: StoreId.SessionSchema,
    }),
  )
  .output(
    z.object({
      chat: ChatIdSchema,
      listed: ListedAtSchema,
      sessionId: StoreId.SessionSchema.nullable(),
    }),
  )
  .handler(({ context, errors, input }) =>
    promptSends(input.partId, async () => {
      const chatId = resolveChat(input.id);
      if (!chatId) {
        throw errors.NOT_FOUND({ message: `${input.id} is not a chat` });
      }
      const ids = {
        chatId,
        messageId: input.messageId,
        partId: input.partId,
        sessionId: input.sessionId,
      };
      const read = await ChatWrites.updatePart(ids, (part) => part);
      if (read.isErr()) {
        throw toORPCError(read.error, errors);
      }
      const part = read.value;
      const { fence } = input;
      const prompt =
        part?.type === "text" ? messageAtFence(part.text, fence) : undefined;
      if (part === undefined || !prompt || !isSendablePrompt(prompt)) {
        throw errors.NOT_FOUND({ message: "The reply has no such prompt" });
      }
      const sent = promptSentAt(part.metadata, fence);
      if (sent) {
        return {
          chat: sent.chat,
          listed: null,
          sessionId: sessionOfChat(sent.chat) ?? null,
        };
      }
      const modelURI = await chatModelURI(context.services.models, chatId);
      if (!modelURI) {
        throw errors.NOT_FOUND({
          message: "The chat has no model to send with",
        });
      }
      const settings = await ChatReads.settings({
        chatId,
        sessionId: sessionOfChat(chatId) ?? input.sessionId,
      });
      const project = settings.isOk()
        ? (settings.value.project?.value ?? undefined)
        : undefined;
      const sessionId = StoreId.newSessionId();
      const started = await ensureChat(sessionId, input.body);
      await call(
        message.create,
        {
          id: started,
          modelChoice: (await chatModelChoice(chatId)) ?? null,
          modelURI,
          prompt: input.body,
          ...(project ? { project } : {}),
        },
        { context },
      );
      const mark = {
        at: new Date().toISOString(),
        // Only words the person changed, which the card then shows.
        ...(input.body !== prompt.body && { body: input.body }),
        chat: started,
        fence,
      };
      const written = await ChatWrites.updatePart(ids, (current) =>
        current.type === "text" &&
        promptSentAt(current.metadata, fence) === undefined
          ? {
              ...current,
              metadata: {
                ...current.metadata,
                [PROMPTS_SENT_KEY]: [...promptsSentOf(current.metadata), mark],
              },
            }
          : current,
      );
      if (written.isErr()) {
        throw toORPCError(written.error, errors);
      }
      return {
        chat: started,
        listed: await refreshChatRow(started),
        sessionId,
      };
    }),
  );

/**
 * A new chat with a chat's conversation up to one of its replies, `upTo`
 * being that reply's last message: see `branchChat`.
 */
const branchChatRoute = base
  .input(
    z.object({
      id: ChatIdSchema,
      upTo: StoreId.MessageSchema,
      /** The edited message whose earlier version the reply is in. */
      version: StoreId.MessageSchema.optional(),
    }),
  )
  .output(z.object({ id: ChatIdSchema, listed: ListedAtSchema }))
  .handler(async ({ context, errors, input }) => {
    const chatId = resolveChat(input.id);
    if (!chatId) {
      throw errors.NOT_FOUND({ message: `${input.id} is not a chat` });
    }
    const id = await branchChat({
      chatId,
      models: context.services.models,
      personData: context.services.personData,
      trash: context.services.trash,
      upTo: input.upTo,
      version: input.version,
      workspace: context.services.workspace,
    });
    // Where the list stands with the new chat in it, so a window can wait
    // for its row before opening it.
    return { id, listed: await refreshChatRow(id) };
  });

/**
 * A chat's session, which its transcript is read and its messages are sent
 * through, or none for an id that is no chat's.
 */
const chatSessionRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(z.object({ sessionId: StoreId.SessionSchema.nullable() }))
  .handler(({ input }) => {
    const chatId = resolveChat(input.id);
    return { sessionId: (chatId && sessionOfChat(chatId)) ?? null };
  });

/**
 * The versions a chat kept of a file, or of the file a path is a copy of,
 * newest first; null when it kept none.
 */
const fileVersionsRoute = base
  .input(z.object({ id: ChatIdSchema, path: z.string() }))
  .output(FileVersionHistorySchema.nullable())
  .handler(({ input }) =>
    fileVersionHistory({ chatId: input.id, path: input.path }),
  );

/**
 * Puts a version the chat kept back over its file, keeping what it replaces;
 * returns that copy, for Undo, and when the file was written.
 */
const restoreFileVersionRoute = base
  .input(z.object({ copy: z.string(), file: z.string(), id: ChatIdSchema }))
  .output(z.object({ modifiedAt: z.number(), replaced: z.string().optional() }))
  .handler(({ input }) =>
    restoreFileVersion({
      chatId: input.id,
      copy: input.copy,
      file: input.file,
    }).catch((error: unknown) => {
      throw error instanceof RestoreRefusal
        ? new ORPCError("CANNOT_RESTORE", { message: error.message })
        : error;
    }),
  );

/** The errors behind one reply, whole, as the text the person pastes to another agent. */
const errorsForAgent = base
  .input(
    z.object({
      errors: z.array(
        z.object({
          messageId: StoreId.MessageSchema,
          partId: StoreId.PartSchema.optional(),
          title: z.string(),
        }),
      ),
      id: ChatIdSchema,
      sessionId: StoreId.SessionSchema,
    }),
  )
  .output(z.string())
  .handler(({ input }) => chatErrorsForAgentText(input));

/**
 * The chat's replies Undo would change a file for, each with the files it
 * puts back and the names of those it leaves.
 */
const undoableRepliesRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(z.array(UndoableReplySchema))
  .handler(({ input }) => undoableReplies({ chatId: input.id }));

/**
 * Puts back the files a reply changed as they were before its turn, naming
 * the ones it put back.
 */
const undoReplyFilesRoute = base
  .input(z.object({ id: ChatIdSchema, messageId: StoreId.MessageSchema }))
  .output(z.object({ restored: z.array(z.string()) }))
  .handler(({ input }) =>
    undoReplyFiles({ chatId: input.id, messageId: input.messageId }),
  );

/**
 * The chat a session is, or none: for an address that names a chat by its
 * session, as a link in an older reply does.
 */
const chatOfSessionRoute = base
  .input(z.object({ sessionId: StoreId.SessionSchema }))
  .output(z.object({ id: ChatIdSchema.nullable() }))
  .handler(({ input }) => ({ id: chatOfSession(input.sessionId) ?? null }));

/**
 * Deletes chats, each with every task it started: they are out of every list
 * as this answers, and their work stops after it. Answers which were deleted
 * and which could not be, with one Undo for all of them, and where the live
 * chat list stands once they have left it. The Undo is the window's to hold
 * open (`undoOffer`), and once it is over the chats are removed for good.
 * Made again on the next run where the one it reached ended under it: a chat
 * that run had deleted is left as it is, and the Undo is for it too.
 */
const deleteChatsRoute = base
  .input(
    z.object({
      ids: ChatIdSchema.array().min(1),
    }),
  )
  .output(
    z.object({
      deleted: ChatIdSchema.array(),
      failed: ChatIdSchema.array(),
      listed: ListedAtSchema,
      /** The Undo's id; none where nothing was deleted. */
      offer: z.string().optional(),
    }),
  )
  .handler(async ({ context, errors, input }) => {
    const tried = await Promise.all(
      input.ids.map(async (id) => {
        // Read before it goes, when its title is the list's to give.
        const title = await chatTitle(id);
        const result = await deleteChat({ id, services: context.services });
        if (result.isOk()) {
          recordChatChange(id, title, { did: "trashed" });
        }
        return { id, result };
      }),
    );
    const failed = tried.filter(({ result }) => result.isErr());
    const deleted = tried
      .filter(({ result }) => result.isOk())
      .map(({ id }) => id);
    const first = failed[0]?.result;
    if (deleted.length === 0 && first?.isErr() === true) {
      throw toORPCError(first.error, errors);
    }
    return {
      deleted,
      failed: failed.map(({ id }) => id),
      listed: await refreshRows(input.ids),
      offer: offerUndoOf(deleted, context.services),
    };
  });

/** Reads chats' rows again, and answers with where the live chat list stands once it has. */
async function refreshRows(ids: readonly ChatId[]) {
  const listed = await Promise.all(ids.map((id) => refreshChatRow(id)));
  return max(
    listed.filter((at) => at !== null),
    ({ rev }) => rev,
  );
}

/** An Undo by its id, with the chats the window shows it for. */
const UndoOfferSchema = z.object({
  chats: ChatIdSchema.array(),
  offer: z.string(),
});

/**
 * Stands for as long as an Undo can be pressed, and is over as it ends. The
 * window that shows the Undo reads this until its toast goes, which is what
 * ends it (`lib/undo-offers.ts`). A window's read goes on in the next run of
 * the workspace's process, which offers it again (`offerAgain`).
 */
const liveUndoOfferRoute = base
  .input(UndoOfferSchema)
  .output(eventIterator(z.object({ stands: z.literal(true) })))
  .handler(async function* ({ context, input, signal }) {
    offerAgain(input.offer, input.chats, context.services);
    yield* undoOfferStands(input.offer, signal);
  });

/**
 * Restores the chats an Undo is for, with their tasks, and answers with where
 * the live chat list stands once they are in it again. Those that could not
 * be restored are named, and the Undo stands for them still. One that is
 * listed counts as restored, by a run that ended before it could say so.
 */
const undoDeleteRoute = base
  .input(UndoOfferSchema)
  .output(z.object({ failed: ChatIdSchema.array(), listed: ListedAtSchema }))
  .handler(async ({ context, errors, input }) => {
    offerAgain(input.offer, input.chats, context.services);
    const taken = await takeUndoOffer(input.offer, async (id) => {
      const result = await putBackDeletedChat(id);
      if (result.isOk()) {
        recordChatChange(id, await chatTitle(id), { did: "put back" });
      }
    });
    const failed = input.chats.filter(
      (id) => isChatLeaving(id) || resolveChat(id) === undefined,
    );
    if (!taken && failed.length > 0) {
      throw errors.NOT_FOUND({ message: "That can’t be undone any more." });
    }
    return { failed, listed: await refreshRows(input.chats) };
  });

const ChatDeletionSchema = z.discriminatedUnion("did", [
  z.object({
    by: z.enum(["elsewhere", "here"]),
    chat: ChatIdSchema,
    did: z.literal("deleted"),
  }),
  z.object({ chat: ChatIdSchema, did: z.enum(["back", "removed"]) }),
]);

/**
 * Each step in any chat's deletion as it happens, here or on another of the
 * person's computers, for the windows to close its tabs and bring them back.
 */
const liveDeletionsRoute = base
  .output(eventIterator(ChatDeletionSchema))
  .handler(async function* ({ signal }) {
    yield* publisher.subscribe("chat.deletion", { signal });
  });

/**
 * Takes a chat with nothing in it away for good, with no Undo: one a first
 * send made before failing (`unsent`), or whose only message the person took
 * back. Answers with where the live chat list stands once the chat has left
 * it.
 */
const discardChatRoute = base
  .input(
    z.object({
      id: ChatIdSchema,
      /** Made by the window, which takes it away on its own. */
      unsent: z.boolean().optional(),
    }),
  )
  .output(ListedAtSchema)
  .handler(async ({ context, errors, input }) => {
    const { id } = input;
    const title = input.unsent === true ? undefined : await chatTitle(id);
    const result = await deleteChat({
      id,
      isDiscard: true,
      services: context.services,
    });
    if (result.isErr()) {
      throw toORPCError(result.error, errors);
    }
    removeForGood(id, context.services);
    recordChatChange(id, title, { did: "trashed" });
    return await refreshChatRow(id);
  });

/**
 * The chat's open asks, as its cards draw them, oldest first, read again
 * whenever the chat's state moves: what its agent's work ran into, and the
 * questions it asked.
 */
const liveAsksRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(eventIterator(AskSchema.array()))
  .handler(async function* ({ input, signal }) {
    // An answer still waiting for the computer that asked reads as given
    // while away once it goes stale, with no record changing then.
    const stale = atMoment(signal);
    yield* distinct(
      liveRead({
        changes: [
          recordChanges(signal, {
            keep: (change) =>
              change.id === input.id &&
              (change.kind === "messages" || change.kind === "session"),
            // A card and its answers are session records; a question is in
            // the transcript, written once its call is. Nothing is read
            // from a running turn's memory.
            live: false,
          }),
          stale.fires,
        ],
        read: async () => {
          const { asks, staleAt } = await openAsksUntil(input.id);
          stale.set(staleAt);
          return asks;
        },
      }),
    );
  });

/**
 * The task list items ticked or unticked in the chat's replies, from any
 * device, read again whenever the chat's records move.
 */
const liveTicksRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(eventIterator(ChecklistTickSchema.array()))
  .handler(async function* ({ input, signal }) {
    yield* distinct(
      liveRead({
        changes: [
          recordChanges(signal, {
            keep: (change) =>
              change.id === input.id && change.kind === "session",
            live: false,
          }),
        ],
        read: async () => {
          const sessionId = sessionOfChat(input.id);
          if (!sessionId) {
            return [];
          }
          const ticks = await ChatReads.ticks({ chatId: input.id, sessionId });
          return ticks.isOk()
            ? ticks.value.map(({ at: _at, ...tick }) => tick)
            : [];
        },
      }),
    );
  });

/**
 * An item of a task list in one of the chat's replies ticked or unticked.
 * Never wakes the chat: the next message the person sends tells the agent
 * what changed (`checklist-ticks.ts`).
 */
const tickRoute = base
  .input(ChecklistTickSchema.extend({ id: ChatIdSchema }))
  .output(z.void())
  .handler(async ({ errors, input }) => {
    const { id, ...tick } = input;
    const sessionId = sessionOfChat(id);
    if (!sessionId) {
      throw errors.NOT_FOUND({ message: "That chat is not there any more." });
    }
    const written = await ChatWrites.tick(id, sessionId, tick);
    if (written.isErr()) {
      throw toORPCError(written.error, errors);
    }
  });

/**
 * The message cards in the chat's replies that stand edited, from any device,
 * each as it now reads, read again whenever the chat's records move. A card
 * put back as the agent wrote it is not among them.
 */
const liveCardEditsRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(eventIterator(SessionMessageDataPart.EditedMessageSchema.array()))
  .handler(async function* ({ input, signal }) {
    yield* distinct(
      liveRead({
        changes: [
          recordChanges(signal, {
            keep: (change) =>
              change.id === input.id && change.kind === "session",
            live: false,
          }),
        ],
        read: async () => {
          const sessionId = sessionOfChat(input.id);
          if (!sessionId) {
            return [];
          }
          const edits = await ChatReads.cardEdits({
            chatId: input.id,
            sessionId,
          });
          return edits.isOk()
            ? edits.value.flatMap(({ card, words }) =>
                words ? [{ ...words, card }] : [],
              )
            : [];
        },
      }),
    );
  });

/**
 * Where each message card in the chat's replies stands, once a button on it
 * was pressed or it was marked done (`messageCardStates`), read again whenever
 * a turn begins or ends, and as a message before the newest is written to,
 * which is how a card is marked done partway through the turn that sends it.
 * What the running turn writes is of its own reply, and reading the whole
 * chat for each piece of it is slow in a long one. The window holds only a
 * chat's last turns, so a press is read here.
 */
const liveCardStatesRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(eventIterator(type<MessageCardState[]>()))
  .handler(async function* ({ input, signal }) {
    let newest: StoreId.Message | undefined;
    yield* distinct(
      liveRead({
        changes: [
          recordChanges(signal, {
            keep: (change) =>
              change.id === input.id &&
              (change.kind === "session" ||
                (change.kind === "messages" &&
                  change.message !== undefined &&
                  newest !== undefined &&
                  change.message.id < newest)),
            live: false,
          }),
        ],
        read: async () => {
          const sessionId = sessionOfChat(input.id);
          if (!sessionId) {
            return [];
          }
          const history = await ChatReads.history({
            chatId: input.id,
            sessionId,
          });
          if (history.isErr()) {
            return [];
          }
          newest = history.value.messages.at(-1)?.id;
          return messageCardStates(history.value).cards;
        },
      }),
    );
  });

/**
 * What the person changed in the chat's replies that the next message is the
 * first to tell the agent of, read again whenever the chat's records move.
 * The window holds only a chat's last turns, so what was told is read here.
 */
const liveUntoldEditsRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(eventIterator(type<UntoldEdits>()))
  .handler(async function* ({ input, signal }) {
    yield* distinct(
      liveRead({
        changes: [
          recordChanges(signal, {
            keep: (change) =>
              change.id === input.id && change.kind === "session",
            live: false,
          }),
        ],
        read: async () => {
          const nothing: UntoldEdits = { cards: [], ticks: [] };
          const sessionId = sessionOfChat(input.id);
          if (!sessionId) {
            return nothing;
          }
          const of = { chatId: input.id, sessionId };
          const ticks = await ChatReads.ticks(of).unwrapOr([]);
          const cardEdits = await ChatReads.cardEdits(of).unwrapOr([]);
          if (ticks.length === 0 && cardEdits.length === 0) {
            return nothing;
          }
          const history = await ChatReads.history(of);
          return history.isOk()
            ? untoldEdits({
                cardEdits,
                history: history.value,
                ticks,
              })
            : nothing;
        },
      }),
    );
  });

/**
 * A message card in one of the chat's replies edited by Done, or put back by
 * Revert. Never wakes the chat: whatever starts its next turn tells the agent
 * how the card now reads (`untoldCardEdits`).
 */
const cardEditRoute = base
  .input(MessageCardEditSchema.extend({ id: ChatIdSchema }))
  .output(z.void())
  .handler(async ({ errors, input }) => {
    const { id, ...edit } = input;
    const sessionId = sessionOfChat(id);
    if (!sessionId) {
      throw errors.NOT_FOUND({ message: "That chat is not there any more." });
    }
    const written = await ChatWrites.cardEdit(id, sessionId, edit);
    if (written.isErr()) {
      throw toORPCError(written.error, errors);
    }
  });

/**
 * The sign-in a `connect_app` call put up, read again as the chat's records
 * move: which computer asked it, where signing in happens, and its rows as
 * that computer last wrote them, still up or not, and which of the call's
 * rows a later card asks for. None for a call that raised no ask.
 */
const liveSignInRoute = base
  .input(z.object({ id: ChatIdSchema, partId: StoreId.PartSchema }))
  .output(
    eventIterator(
      SignInAskSchema.extend({
        askedAgain: z.array(
          z.object({
            hosts: z.array(z.string()).optional(),
            plan: z.literal("grok").optional(),
            slug: z.string(),
          }),
        ),
        live: z.boolean(),
      }).nullable(),
    ),
  )
  .handler(async function* ({ input, signal }) {
    yield* distinct(
      liveRead({
        changes: [
          recordChanges(signal, {
            keep: (change) =>
              change.id === input.id &&
              (change.kind === "messages" || change.kind === "session"),
            // Read from the asks' records alone, never a running turn's memory.
            live: false,
          }),
        ],
        read: () => signInOfCall(input.id, input.partId),
      }),
    );
  });

/**
 * The messages this computer suggests the chat's person send next, likeliest
 * first, read again when they are made and as the chat's records move, which
 * is how a sent message or a new turn takes them away. Empty while nothing
 * is suggested.
 */
const liveNextMessagesRoute = base
  .input(z.object({ id: ChatIdSchema }))
  .output(eventIterator(z.array(z.string()).readonly()))
  .handler(async function* ({ context, input, signal }) {
    // A window reading this shows the chat, which is what asks for them.
    const unwatch = watchNextMessage(input.id);
    try {
      yield* distinct(
        liveRead({
          changes: [
            recordChanges(signal, {
              keep: (change) =>
                change.id === input.id && change.kind === "messages",
              // A message written takes them away; a running turn's memory
              // moves nothing they show.
              live: false,
            }),
            where(
              publisher.subscribe("chat.nextMessage", { signal }),
              (event) => event.id === input.id,
            ),
          ],
          read: async () =>
            context.hasStarted
              ? chatNextMessages(context.services.workspace, input.id)
              : [],
        }),
      );
    } finally {
      unwatch();
    }
  });

/**
 * Not now to a sign-in card, from any device: the computer that asked
 * turns down every app on it still waiting and wakes the chat once. Signing
 * in itself happens on that computer alone, where its sign-ins and keys
 * are, so another device offers only this (`drive-asks.ts`).
 */
const declineSignInRoute = base
  .input(z.object({ askId: z.string(), id: ChatIdSchema }))
  .output(z.void())
  .handler(async ({ context, input }) => {
    await declineSignInAsk(input.id, input.askId, context.services);
  });

/**
 * The person's answers to a card the chat put up with `choose`: for each
 * question a choice, their own words, or a skip, from any device. The
 * computer that asked writes them onto the call, which the card draws, and
 * wakes the chat once with every answer, or joins its turn at the next step
 * if it is still going (`drive-asks.ts`).
 */
const answerQuestionRoute = base
  .input(
    z.object({
      answer: SessionMessageDataPart.QuestionCardAnswerSchema,
      askId: z.string(),
      id: ChatIdSchema,
    }),
  )
  .output(z.void())
  .handler(async ({ context, input }) => {
    await answerQuestionAsk(
      input.id,
      input.askId,
      input.answer,
      context.services,
    );
  });

/**
 * What the person did with the agent's offer to send the team a problem:
 * sent it or put it away. Written onto the call for the card to draw, and
 * never wakes the chat, so the agent never hears how it went.
 */
const settleFeedbackOfferRoute = base
  .input(
    z.object({
      id: ChatIdSchema,
      messageId: StoreId.MessageSchema,
      outcome: z.enum(["sent", "dismissed"]),
      partId: StoreId.PartSchema,
      sessionId: StoreId.SessionSchema,
    }),
  )
  .output(z.void())
  .handler(async ({ errors, input }) => {
    const written = await ChatWrites.updatePart(
      {
        chatId: input.id,
        messageId: input.messageId,
        partId: input.partId,
        sessionId: input.sessionId,
      },
      (part) =>
        part.type === "tool-offer_feedback" &&
        part.state === "output-available" &&
        part.output.offered &&
        part.output.outcome === undefined
          ? { ...part, output: { ...part.output, outcome: input.outcome } }
          : part,
    );
    if (written.isErr()) {
      throw toORPCError(written.error, errors);
    }
  });

/**
 * The window picture the agent's offer to send the team a problem attaches,
 * read back from its blob: the conversation the card is drawn from reads no
 * bytes. Nothing for an offer without a picture or one whose file is gone.
 */
const feedbackPictureRoute = base
  .input(
    z.object({
      id: ChatIdSchema,
      messageId: StoreId.MessageSchema,
      partId: StoreId.PartSchema,
      sessionId: StoreId.SessionSchema,
    }),
  )
  .output(z.object({ base64Data: z.string(), mimeType: z.string() }).nullable())
  .handler(async ({ errors, input }) => {
    const read = await ChatReads.history({
      chatId: input.id,
      sessionId: input.sessionId,
    }).andThen(({ own }) =>
      ChatReads.withBytes({
        chatId: input.id,
        messages: own.flatMap((offer) =>
          offer.id === input.messageId
            ? [
                {
                  ...offer,
                  parts: offer.parts.filter(
                    (part) => part.metadata.id === input.partId,
                  ),
                },
              ]
            : [],
        ),
      }),
    );
    if (read.isErr()) {
      throw toORPCError(read.error, errors);
    }
    const part = read.value[0]?.parts[0];
    if (
      part?.type !== "tool-offer_feedback" ||
      part.state !== "output-available" ||
      !part.output.offered ||
      part.output.picture === undefined
    ) {
      return null;
    }
    const { base64Data, mimeType } = part.output.picture;
    return { base64Data, mimeType };
  });

/**
 * What the person did with the card asking how the chat went: sent feedback
 * or closed it. Written onto the card for it to draw, and never wakes the
 * chat, so the agent never hears how it went.
 */
const settleRatingCardRoute = base
  .input(
    z.object({
      id: ChatIdSchema,
      messageId: StoreId.MessageSchema,
      outcome: z.enum(["sent", "dismissed"]),
      partId: StoreId.PartSchema,
      sessionId: StoreId.SessionSchema,
    }),
  )
  .output(z.void())
  .handler(async ({ errors, input }) => {
    const written = await ChatWrites.updatePart(
      {
        chatId: input.id,
        messageId: input.messageId,
        partId: input.partId,
        sessionId: input.sessionId,
      },
      (part) =>
        part.type === "data-ratingCard" && part.data.outcome === undefined
          ? { ...part, data: { outcome: input.outcome } }
          : part,
    );
    if (written.isErr()) {
      throw toORPCError(written.error, errors);
    }
  });

export const chats = {
  ...chatRoutes,
  askAgain: turnElsewhereRoutes.askAgain,
  answerQuestion: answerQuestionRoute,
  declineSignIn: declineSignInRoute,
  feedbackPicture: feedbackPictureRoute,
  settleFeedbackOffer: settleFeedbackOfferRoute,
  settleRatingCard: settleRatingCardRoute,
  archive: archiveChatRoute,
  branch: branchChatRoute,
  byId: chatByIdRoute,
  cardEdit: cardEditRoute,
  delete: deleteChatsRoute,
  discard: discardChatRoute,
  ensure: ensureChatRoute,
  findMessages: findMessagesRoute,
  fileVersions: fileVersionsRoute,
  live: {
    ...chatRoutes.live,
    asks: liveAsksRoute,
    cardEdits: liveCardEditsRoute,
    cardStates: liveCardStatesRoute,
    deletions: liveDeletionsRoute,
    nextMessages: liveNextMessagesRoute,
    signIn: liveSignInRoute,
    rows: liveChatRowsRoute,
    tasks: liveChildTasksRoute,
    taskTitles: liveTaskTitlesRoute,
    ticks: liveTicksRoute,
    turnElsewhere: turnElsewhereRoutes.liveTurnElsewhere,
    undoOffer: liveUndoOfferRoute,
    unfinishedRuns: liveUnfinishedRunsRoute,
    untoldEdits: liveUntoldEditsRoute,
  },
  changeSchedule: changeScheduleRoute,
  runMissed: runMissedRoute,
  runScheduleNow: runScheduleNowRoute,
  scheduledModels: scheduledModelsRoute,
  skipUnfinished: skipUnfinishedRoute,
  computer: computerRoute,
  ofSession: chatOfSessionRoute,
  read: readChatRoute,
  rename: renameChatRoute,
  moveTurn: turnElsewhereRoutes.move,
  runHere: turnElsewhereRoutes.runHere,
  startMovedTurn: turnElsewhereRoutes.startNow,
  sendPrompt: sendPromptRoute,
  restoreFileVersion: restoreFileVersionRoute,
  retitle: retitleChatRoute,
  session: chatSessionRoute,
  setComputer: setChatComputerRoute,
  setModel: setChatModelRoute,
  setProject: setChatProjectRoute,
  star: starChatRoute,
  tasks: childTasksRoute,
  tick: tickRoute,
  unarchive: unarchiveChatRoute,
  errorsForAgent,
  undoableReplies: undoableRepliesRoute,
  undoChanges: undoChatChangesRoute,
  undoDelete: undoDeleteRoute,
  undoReplyFiles: undoReplyFilesRoute,
  unread: unreadChatRoute,
};
