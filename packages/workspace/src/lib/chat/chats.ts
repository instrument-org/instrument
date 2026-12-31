import { APP_NAME_SLUG } from "@instrument-org/shared";
import { type Stopper } from "../../schemas/stop-notice";
import { parallel, unique } from "radashi";
import { z } from "zod";

import { publisher } from "../../rpc/publisher";
import { type QuestionAsk } from "../../schemas/chat-state";
import { ScheduleSchema } from "../../schemas/schedule";
import { type Session } from "../../schemas/session";
import { type DeviceId } from "../../schemas/device-id";
import { chatRecords, type SettingChange } from "../records/chat-records";
import { putBackKeptByUnarchive } from "../records/put-back-kept-by-unarchive";
import { SessionMessage } from "../../schemas/session/message";
import { isTypedByUser } from "../typed-by-user";
import { StoreId } from "../../schemas/store-id";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { ChatReads } from "../chat-reads";
import { splitWay } from "../apps/app-ways";
import { listApps } from "../apps/store";
import { ChatWrites } from "../chat-writes";
import { recordChanged } from "../record-changes";
import { cappedTitle } from "../folder-name";
import { isUntitledChatSessionTitle } from "../generate-session-title";
import { type AskState, askStates, movedPastOf } from "./ask-states";
import { cardLine, sortAsks } from "./asks";
import {
  isChatLeaving,
  purgesOfChat,
  resolveChat,
  sessionOfChat,
} from "../record-folders";
import { askOfKind } from "../../schemas/device-ask";
import { ranForAsk } from "../records/recorded-turns";
import { type SessionTurn } from "../records/session-turns";
import { report } from "../reporter";
import {
  type Derived,
  type IndexedMessage,
  indexedByRecords,
  indexMessages,
  kept,
  unkept,
} from "../workspace-index";
import {
  type ChatActivity,
  chatActivity,
  isWorking,
  liveMessages,
} from "./activity";
import { listChatIds } from "./chat-records";
import { listChildTasks } from "./children";
import {
  deviceAskStates,
  isAnyStillDue,
  type TaskOut,
  tasksOutOf,
} from "./tasks-elsewhere";
import { latestStepIn } from "./step-label";
import { type NamedFiles, namedFiles } from "./named-files";
import { type ReplyLink, replyLinks } from "./reply-links";
import { taskBoxLine } from "./task-box-line";
import { shownTitleFrom } from "./shown-title";
import { excerptOf } from "./reply-excerpt";
import { isProject } from "./projects";
import { hasWakeOnItsWay } from "./wake-queue";
import { settleIsNews } from "./settle-is-news";
import {
  closedOnAt,
  isRestartedOn,
  isRestartNote,
  isAppClosedNote,
  isTaskNote,
  lastBeforeClosing,
} from "./wake-event";
import { startsTurn } from "./starts-turn";
import { ChatStatusSchema, chatStatusOf, chatWorks } from "./chat-status";
import {
  type AnsweredAt,
  answeredSince,
  noteAnswers,
  liftedChats,
  noteLimited,
  type UsageLimitStop,
  usageLimitStands,
} from "./usage-limit-lifts";
import { limitedModels } from "../usage-limit-models";
import { usageLimitResetsAt } from "../usage-limit-reset";
import { createWriteQueue } from "../create-write-queue";
import { type Workspace } from "../workspace";

/** How much of the agent's last reply a chat's row shows. */
const LATEST_MAX = 160;

/** How many chats are read at once when the list is built. */
const READ_LIMIT = 8;

export const ChatSchema = z.object({
  /**
   * Whether the chat has been put away. The list still carries it, and
   * the window keeps it out of the inbox.
   */
  archived: z.boolean(),
  /** Whether the user starred it: a mark of the user's own, meaning whatever they mean by it. */
  starred: z.boolean(),
  /** When the chat began: its first message, or the session itself before one. */
  createdAt: z.number(),
  /**
   * What the chat has made and used, read out of what was said in it and
   * out of the tasks filed from it. Best effort: a source that is expensive
   * to read may leave its list empty.
   */
  holds: z.object({
    /** App slugs the chat called, then those the user sent from. */
    apps: z.array(z.string()),
    /**
     * The files its messages show (`namedFiles`), by path, a folder's with a
     * trailing slash: those the user sent, then those the replies handed over,
     * each once, newest last: what the chat made outranks what it was given,
     * so it is what a row shows first.
     */
    files: z.array(z.string()),
    /** Hostnames of pages the user sent, then those the chat and its tasks opened, each once, newest last. */
    sites: z.array(z.string()),
  }),
  /**
   * The chat's own record, which its transcript and its tasks are under, and
   * how the window and the agent name it (its tabs' group, its address, a
   * link to it).
   */
  id: ChatIdSchema,
  /**
   * The one line saying where the chat stands: the step while it works,
   * the question while it waits, the first line of the last reply otherwise.
   */
  latest: z
    .object({
      at: z.number(),
      kind: z.enum(["question", "reply", "step"]),
      text: z.string(),
    })
    .optional(),
  /** The first line of the user's newest message: what a working chat is answering. Absent when that message has no words. */
  lastAsk: z.string().optional(),
  /** When the last reply with words finished, in ms; absent until there is one. */
  lastReplyAt: z.number().optional(),
  /** When the user last sent a message, in ms, the notes the app writes the agent aside, an answer on a card among them; the chat's creation before one is saved. */
  lastUserMessageAt: z.number(),
  /** How long the chat's own conversation is (`conversationLength`): each message the user typed and one reply per turn that said something. */
  messageCount: z.number(),
  /** The step the chat's own turn is on, while it has one; never a task's. */
  ownStep: z.string().optional(),
  /** Whether the chat's own session has a turn under way, whatever its tasks do. */
  ownWorking: z.boolean(),
  /** The words of the user's first message, its text parts joined; empty when it had none or none is saved. */
  firstAsk: z.string(),
  /** The tasks filed from this chat that are at work right now. */
  runningTasks: z.array(
    z.object({
      /** The task's session in the chat's store, which is its id. */
      id: StoreId.SessionSchema,
      step: z.string().optional(),
      title: z.string(),
    }),
  ),
  /** The chat's session, which its transcript is read and its messages are sent through. */
  sessionId: StoreId.SessionSchema,
  /** Where the chat stands, by the one rule in `chatStatusOf`. */
  status: ChatStatusSchema,
  /**
   * When the chat came to stand where `status` says, in ms: the stretch of
   * work began, the question was asked, the turn stopped short, or, while
   * idle, its last reply finished. Absent where nothing recorded says when.
   */
  statusSince: z.number().optional(),
  /**
   * While `status` is `limited`, what stopped the turn: a plan the account
   * does not have (`plan`, Instrument's refusal for a missing or lapsed
   * plan), a plan whose last payment failed (`payment`), or a usage window
   * spent (`usage`). While it is `failed`, `closing` when the app closed on
   * the chat's work rather than anything going wrong with it, and
   * `restarted` when chats restarting did, with the app open throughout.
   */
  stoppedFor: z
    .enum(["closing", "payment", "plan", "restarted", "usage"])
    .optional(),
  /**
   * Whether the chat's last turn stopped at a usage window that a later
   * answer on the same connection, in any chat and from a model the limit
   * covers, shows has come back.
   */
  usageBack: z.literal(true).optional(),
  /** Whether the chat is a branch of another, copied from it up to where it was branched (`data-branchedFrom`). */
  branched: z.literal(true).optional(),
  title: z.string(),
  /**
   * Whether the agent has named the chat. Until it has, `title` is the
   * ask's own first words, which a row need not repeat under the ask.
   */
  titled: z.boolean(),
  /**
   * Whether the title's words are the name the app gave the chat rather than
   * one the user typed, which the window sweeps in when it changes on screen.
   */
  titleByApp: z.boolean(),
  /** The project's id, from the session record; absent when it is filed under none. */
  project: z.string().optional(),
  /** When the chat runs by itself, from its `schedule` setting; absent when it has none. */
  schedule: ScheduleSchema.optional(),
  /** Whether something in the chat has not been looked at: the mark on its session record. */
  unread: z.boolean(),
  /** Whether the user set that mark themselves, which holds until they come back to the chat. */
  unreadByUser: z.boolean(),
  /** When anything last happened in it, in ms. */
  updatedAt: z.number(),
  /**
   * Whether anything of the chat's still moves on this computer, by the same
   * rule, whatever `status` says: a card can wait on the user while a task
   * of its works. What stops with the app or a window reads this, not
   * `status`, which a task on another computer keeps at `working` too.
   */
  working: z.boolean(),
});

export type Chat = z.output<typeof ChatSchema>;

/** One queue per chat for the marks the user puts on its session record. */
const markQueue = createWriteQueue();

/** What every chat of a conversation is read against, loaded once per list. */
interface Shared {
  /** The apps the workspace has, so a hold names only a real one. */
  knownApps: Set<string>;
}

/**
 * Puts a chat away. The list still carries it, marked, and its stamp stays
 * where it was: putting a chat away is not something happening in it.
 */
export async function archiveChat(chatId: ChatId): Promise<boolean> {
  try {
    await putBackKeptByUnarchive(
      chatRecords(),
      chatId,
      sessionOfChat(chatId),
      purgesOfChat(chatId),
    );
  } catch {
    return false;
  }
  return saveArchived(chatId, true);
}

/** One chat, or none for an id that is not a chat's. */
export async function chatById(
  workspace: Workspace,
  chatId: ChatId,
): Promise<Chat | undefined> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return undefined;
  }
  const digest = await chatDigest(workspace, chatId, sessionId);
  if (!digest) {
    return undefined;
  }
  return chatFor(workspace, digest, chatId, await loadShared());
}

/**
 * Whether anything of the chat's is still moving, by the rule its row
 * follows. A chat that is not has settled, and the next move is the user's.
 */
export async function chatIsWorking(
  workspace: Workspace,
  chatId: ChatId,
): Promise<boolean> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return false;
  }
  const digest = await chatDigest(workspace, chatId, sessionId);
  if (!digest) {
    return false;
  }
  const { running } = await chatActivity(workspace, chatId);
  // Whether anything moves does not turn on what waits on the user, so the
  // chat's cards are not read.
  return statusOf(
    workspace,
    chatId,
    digest,
    { running, tasksOut: await isAnyStillDue(digest.tasksOut) },
    [],
  ).moving;
}

/**
 * Where each of the chat's asks stands, every computer's (`askStates`), as
 * of its digest, so a look across every chat reads no chat's records whose
 * files have not changed.
 */
export async function chatAskStatesOf(
  workspace: Workspace,
  chatId: ChatId,
): Promise<AskState[]> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return [];
  }
  return (await chatDigest(workspace, chatId, sessionId))?.asks ?? [];
}

/**
 * Every chat, oldest first.
 *
 * Each chat is a record of its own holding one session, and it is a chat
 * once the user has opened it with a message; one with no such message (made
 * by a send that failed partway, say) is left out.
 */
export async function listChats(workspace: Workspace): Promise<Chat[]> {
  const ids = listChatIds();
  const rows = await listedChats(workspace, ids);
  return ids.flatMap((id) => rows.get(id) ?? []);
}

/**
 * The rows of the chats named, as `listChats` would list them, read against
 * one load of what every row shares: a chat it would leave out has no row.
 * So has one deleted while it is read, which fails no other chat's row.
 * What the live list reads again for the chats a change moved, handing in
 * the apps it keeps (`knownAppSlugs`) rather than reading them each time,
 * and told of each chat's row as it is read (`onRow`, undefined for a chat
 * left out), so it need not wait on a chat whose files are slow to read.
 */
export async function listedChats(
  workspace: Workspace,
  ids: readonly ChatId[],
  knownApps?: Set<string>,
  onRow?: (chatId: ChatId, row: Chat | undefined) => void,
): Promise<Map<ChatId, Chat>> {
  const shared = knownApps === undefined ? await loadShared() : { knownApps };
  const rowOf = async (chatId: ChatId) => {
    const sessionId = isChatLeaving(chatId) ? undefined : sessionOfChat(chatId);
    const digest =
      sessionId && (await chatDigest(workspace, chatId, sessionId));
    return digest
      ? await chatFor(workspace, digest, chatId, shared)
      : undefined;
  };
  const read = (among: readonly ChatId[]) =>
    parallel({ limit: READ_LIMIT }, among, async (chatId) => {
      const row = await rowOf(chatId).catch((error: unknown) => {
        if (resolveChat(chatId) === undefined) {
          return undefined;
        }
        throw error;
      });
      onRow?.(chatId, row);
      return row;
    });
  const listed = new Map(
    (await read(ids)).flatMap((row): [ChatId, Chat][] =>
      row === undefined ? [] : [[row.id, row]],
    ),
  );
  // A chat stopped at a usage limit, read before a chat that answered on the
  // same connection since, is read again with that answer known.
  for (const row of await read(liftedChats(ids))) {
    if (row) {
      listed.set(row.id, row);
    }
  }
  return listed;
}

/**
 * Why `listChats` leaves a chat with a session out, or none when it lists it.
 * A chat whose digest is kept answers from it without opening its store.
 */
export async function chatReadProblem(
  workspace: Workspace,
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<"unreadable-messages" | "unreadable-session" | undefined> {
  if (await chatDigest(workspace, chatId, sessionId)) {
    return undefined;
  }
  const session = await ChatReads.session({ chatId, sessionId });
  return session.isErr() ? "unreadable-session" : "unreadable-messages";
}

/** Takes the unread mark off a chat: the user has looked at it, or said they have. */
export async function markChatRead(chatId: ChatId): Promise<boolean> {
  return saveMark(chatId, (session) =>
    session.unreadAt === undefined
      ? undefined
      : { field: "unread", value: null },
  );
}

/**
 * Puts the unread mark on a chat: the chat settling with something new, or
 * the user marking it unread. Any chat can carry one, whatever it holds. A
 * mark already on keeps its date, and one the user set stays theirs, so the
 * chat settling under it cannot make it one that clears on sight.
 */
export async function markChatUnread(
  chatId: ChatId,
  { byUser }: { byUser: boolean },
): Promise<boolean> {
  return saveMark(chatId, (session) => {
    const value = byUser || session.unreadByUser ? "marked" : "new";
    const was =
      session.unreadAt === undefined
        ? undefined
        : session.unreadByUser === true
          ? "marked"
          : "new";
    return was === value ? undefined : { field: "unread", value };
  });
}

/**
 * Marks a chat unread each time it settles (`startChatSettle`), whether on
 * a reply, a question, an error, or a wake that never started its turn,
 * unless the person's own Stop settled it. A chat the user is looking at as
 * it settles is marked too; the window takes the mark off again at once.
 */
export function startChatUnreadOnSettle(): void {
  void (async () => {
    for await (const settle of publisher.subscribe("chat.settled")) {
      try {
        if (settleIsNews(settle)) {
          await markChatUnread(settle.id, { byUser: false });
        }
      } catch (error) {
        report(error);
      }
    }
  })();
}

/** Whether each chat was last seen working, by `chatIsWorking`. */
const seenWorking = new Map<ChatId, boolean>();

/**
 * Who stopped the chat's own turn that ended last, or the wake that waited to
 * start one behind another computer's, when a stop ended it, or the app when
 * its quit stopped any of the chat's sessions. A task the person or the chat
 * stopped says nothing of the chat's own reply.
 */
const lastStopper = new Map<ChatId, Stopper | undefined>();

/** The chats whose own session this computer wrote a message in since they last settled. */
const writtenSinceSettle = new Set<ChatId>();

/** The check each chat has under way, so its checks run one at a time. */
const settleChecks = new Map<ChatId, Promise<void>>();

/**
 * Publishes `chat.settled` each time a chat stops working: its agent, every
 * task filed from it, those due from other computers included, and every
 * wake on its way to it are done, by `chatIsWorking`, the one rule for
 * whether a chat works. Read again as each
 * of its sessions ends, and as its agents or its wakes move, so a wake that
 * gives up without starting a turn settles the chat too. A turn that leaves
 * something of the chat's still working waits for the one that settles it.
 * What hears it (the unread mark, the retitle, the completion notification)
 * asks nothing more about whether the chat is at rest.
 *
 * Published only when this computer wrote something in the chat's own
 * session since it last settled, which a wake to a task that gave up does
 * not leave, and never when the app's quit settled it: neither is news to
 * anyone. Nor does a task run here for another computer's chat, whose
 * messages arrive from there: that computer wakes the chat with what the
 * task found, and says when the chat is done.
 */
export function startChatSettle(workspace: Workspace): void {
  publisher.subscribe("session.done", ({ id, notice, sessionId }) => {
    // The session was at work until now, whatever the agents say yet.
    seenWorking.set(id, true);
    if (sessionId === sessionOfChat(id)) {
      lastStopper.set(id, notice?.by);
    } else if (notice?.by === "app") {
      lastStopper.set(id, "app");
    }
    checkSettled(workspace, id);
  });
  publisher.subscribe("wake.stopped", ({ by, id, sessionId }) => {
    if (sessionId === sessionOfChat(id)) {
      lastStopper.set(id, by);
    }
  });
  publisher.subscribe("record.changed", ({ arrived, id, kind, message }) => {
    if (kind === "removed") {
      seenWorking.delete(id);
      movingWithTasksOut.delete(id);
      lastStopper.delete(id);
      writtenSinceSettle.delete(id);
      return;
    }
    if (
      kind === "messages" &&
      message &&
      !arrived &&
      !message.removed &&
      message.sessionId === sessionOfChat(id)
    ) {
      writtenSinceSettle.add(id);
      return;
    }
    if (kind !== "agent") {
      return;
    }
    // Starting work needs no reading; only stopping may settle the chat.
    if (mayBeWorking(workspace, id)) {
      seenWorking.set(id, true);
    } else if (seenWorking.get(id)) {
      checkSettled(workspace, id);
    }
  });
}

/**
 * Whether the chat may be working, by the rule `chatStatusOf` follows, read
 * without the chat's records: any agent of the chat's alive stands in for
 * both its own turn and a task at work.
 */
export function mayBeWorking(workspace: Workspace, chatId: ChatId): boolean {
  const alive = isWorking(workspace, chatId);
  return chatWorks({
    ownTurn: alive,
    tasksAtWork: alive,
    wakeOnItsWay: hasWakeOnItsWay(chatId),
  });
}

/** Whether each chat with tasks out was moving when last looked at, by `chatIsWorking`. */
const movingWithTasksOut = new Map<ChatId, boolean>();

/**
 * Looks again at a chat with tasks on other computers, whose going to sleep,
 * waking or quitting no record of the chat says: its row is read again, and
 * the chat settled if that was the last of it, once whether it moves has
 * changed.
 */
export async function lookAtTasksOut(
  workspace: Workspace,
  chatId: ChatId,
): Promise<void> {
  const moving = await chatIsWorking(workspace, chatId);
  if (movingWithTasksOut.get(chatId) !== moving) {
    movingWithTasksOut.set(chatId, moving);
    recordChanged(chatId, "agent");
  }
}

function checkSettled(workspace: Workspace, chatId: ChatId) {
  const check = (settleChecks.get(chatId) ?? Promise.resolve())
    .then(async () => {
      if (await chatIsWorking(workspace, chatId)) {
        seenWorking.set(chatId, true);
        return;
      }
      // Settled already by a check before this one, or started again since
      // this one read the chat.
      if (!seenWorking.get(chatId) || mayBeWorking(workspace, chatId)) {
        return;
      }
      seenWorking.set(chatId, false);
      const sessionId = sessionOfChat(chatId);
      if (!sessionId) {
        return;
      }
      const by = lastStopper.get(chatId);
      lastStopper.delete(chatId);
      const written = writtenSinceSettle.delete(chatId);
      if (!written || by === "app") {
        return;
      }
      publisher.publish("chat.settled", {
        id: chatId,
        ...(by ? { by } : {}),
        sessionId,
      });
    })
    .catch((error: unknown) => {
      report(error);
    });
  settleChecks.set(chatId, check);
  void check.finally(() => {
    if (settleChecks.get(chatId) === check) {
      settleChecks.delete(chatId);
    }
  });
}

/**
 * Names a chat the way the user typed it, which settles its title: the
 * app never renames a chat the user has named.
 */
export async function renameChat(
  chatId: ChatId,
  title: string,
): Promise<boolean> {
  return saveMark(chatId, () => ({
    field: "title",
    value: { auto: false, text: cappedTitle(title) },
  }));
}

/**
 * A chat's title as its record has it, which is a placeholder until the chat
 * is named; none for an id that is not a chat's.
 */
export async function chatRecordTitle(
  chatId: ChatId,
): Promise<string | undefined> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return undefined;
  }
  const session = await ChatReads.session({ chatId, sessionId });
  return session.isOk() ? session.value.title : undefined;
}

/** Stars a chat, or takes the star off. The stamp stays where it was, as with putting a chat away. */
export async function setChatStarred(
  chatId: ChatId,
  starred: boolean,
): Promise<boolean> {
  return saveMark(chatId, (session) =>
    (session.starredAt !== undefined) === starred
      ? undefined
      : { field: "starred", value: starred },
  );
}

/**
 * Files a chat under a project, by id, or under none with `null`. An id the
 * workspace has no project for files it under none, so the record never
 * names a project that was never made.
 */
export async function setChatProject(
  chatId: ChatId,
  projectId: null | string,
): Promise<boolean> {
  const known = projectId !== null && (await isProject(projectId));
  const project = known && projectId ? projectId : null;
  return saveMark(chatId, (session) =>
    (session.project ?? null) === project
      ? undefined
      : { field: "project", value: project },
  );
}

/**
 * Records that the user stopped the chat's own turn at `at`, the moment they
 * pressed Stop, as a `stop` record in its session's log: the chat reads as
 * stopped until a turn starts after it. A user's stop already there from
 * that moment on (the turn's own, saved as it ended) is that stop, and
 * nothing more is written (`ChatRecords.stopped` checks that as it writes).
 * `endsTurn` is false where what it stopped was a question left waiting,
 * with no turn of the chat at work here.
 */
export async function markChatStopped(
  chatId: ChatId,
  at: Date,
  { endsTurn = true }: { endsTurn?: boolean } = {},
): Promise<boolean> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return false;
  }
  const written = await ChatWrites.stopped(chatId, sessionId, "person", at, {
    endsTurn,
  });
  return written.isOk();
}

/** Records that the app is done naming a chat, leaving any rename after it to the user. */
export async function settleChatTitle(chatId: ChatId): Promise<boolean> {
  return saveMark(chatId, (session) =>
    session.titleSettledAt === undefined
      ? { field: "title", value: { auto: false, text: session.title } }
      : undefined,
  );
}

/** Brings a chat back into the inbox. */
export async function unarchiveChat(chatId: ChatId): Promise<boolean> {
  return saveArchived(chatId, false);
}

/**
 * The hosts a session of the chat has visited, held until its session is
 * written: the browser records a visit there and announces nothing.
 */
const filedHosts = indexedByRecords<string[]>("task_hosts");

/**
 * What a chat's row is made from that its own store holds: its session
 * record and what its messages say, boiled down to what the row reads. Kept
 * in the workspace index, so a chat whose store has not changed since the
 * last launch draws its row without its transcript being read.
 */
interface ChatDigest {
  /** The apps its shell calls reached, as each call recorded them (`data-stepFacts`). */
  calledApps: string[];
  lastAsk: string;
  lastMessageAt?: number;
  lastReplyAt?: number;
  lastUserMessageAt?: number;
  /** The files its messages show (`namedFiles`). */
  files: NamedFiles;
  /** The web pages its replies linked to. */
  links: ReplyLink[];
  messageCount: number;
  /** Whether the chat's last turn ended in an error with nothing said after it. */
  failed: boolean;
  /** Whether the app closed on the chat's last turn, or on the tasks it left at work, with nothing sent since. */
  closedOn: boolean;
  /** Whether that closing was chats restarting, with the app open throughout (`isRestartedOn`, or `isRestartNote` for the note on its tasks). */
  restartedOn: boolean;
  /** Whether that error was a usage limit, which `failed` then leaves out. */
  limited: boolean;
  /** While `limited` for a spent usage window: when, on what, and when it resets. */
  limit?: UsageLimitStop;
  /** When a reply last finished without an error on each connection's models. */
  answeredAt: AnsweredAt;
  /**
   * Whether that limit was Instrument's refusal for a plan rather than a
   * spent window, and whether the plan was missing or its payment failed.
   */
  planRefusal?: "payment" | "plan";
  /** The words of the user's first message, its text parts joined. */
  firstAsk: string;
  /** When the user's first message was sent; absent before one is saved. */
  firstAskedAt?: Date;
  /** Whether the chat was branched from another (`data-branchedFrom`). */
  branched: boolean;
  sent: ReturnType<typeof sentHeld>;
  session: Session.Chat;
  /** The chat's tasks, every one it has started. */
  tasks: StoreId.Session[];
  /** The tasks this computer asked others to run and is still to hear the end of (`tasksOutOf`). */
  tasksOut: TaskOut[];
  /** The last reply with words: when it finished and its first line. */
  spoken?: { at: number; text: string };
  /** The question the chat's last reply left with the person (`data-replyQuestion`), and when that reply finished; none once anything starts another turn. */
  replyQuestion?: { at: number; text: string };
  /** Where each of the chat's asks stood when the digest was read (`askStates`). */
  asks: AskState[];
  /** The step the chat's current turn is on, from its own calls since the newest message that started a turn. */
  stepInTurn?: string;
  /** Whether the user stopped the chat's own turn, and no turn has started since. */
  stopped: boolean;
  /** When the chat's last turn ended in an error, or the app closed on it, in ms. */
  stoppedShortAt?: number;
  /** When the chat's newest stretch of work began, in ms (`workBeganAt`). */
  workBeganAt?: number;
  /**
   * The chat's own turn its records leave open: the device it is on, and
   * when that device last started a part of it, in ms. Absent once the turn
   * ended, was stopped or came to rest on a card, or before one began.
   */
  openTurn?: { device: DeviceId; heardAt: number };
}

/**
 * The app slugs a message's words name: the composer writes an app picked
 * from its menu as a link into the app, `[Notion](instrument://app/notion)`.
 */
function appsMentionedIn(text: string): string[] {
  return [
    ...text.matchAll(
      new RegExp(`\\]\\(${APP_NAME_SLUG}://app/([\\w.:-]+)\\)`, "g"),
    ),
  ].flatMap((match) => (match[1] ? [match[1]] : []));
}

/** The apps the chat's shell calls reached, oldest first, as each call recorded them. */
function appsCalledIn(messages: SessionMessage.WithParts[]): string[] {
  return messages.flatMap((message) =>
    message.parts.flatMap((part) =>
      part.type === "data-stepFacts"
        ? part.data.apps.map((row) => row.app)
        : [],
    ),
  );
}

/**
 * Everything the chat waits on the user for, each with when it was asked,
 * oldest first: its open cards and questions.
 */
function asksOf(
  cards: (AskState["ask"] | QuestionAsk)[],
): { at: number; text: string }[] {
  return cards.map((card) => ({
    at: card.askedAt.getTime(),
    text: cardLine(card),
  }));
}

/**
 * `given` with what is also in `made` taken out, ahead of `made`: in a list
 * read newest last, what the chat was given sits behind what it made.
 */
function behind(given: string[], made: string[]): string[] {
  return [...given.filter((item) => !made.includes(item)), ...made];
}

async function chatFor(
  workspace: Workspace,
  digest: ChatDigest,
  chatId: ChatId,
  shared: Shared,
): Promise<Chat> {
  const { session } = digest;
  noteAnswers(digest.answeredAt);
  const { running: filed } = await chatActivity(workspace, chatId);
  const runningTasks = filed.map((task) => ({
    id: task.sessionId,
    ...(task.step ? { step: task.step } : {}),
    title: task.title,
  }));

  const tasksOut = await isAnyStillDue(digest.tasksOut);
  const {
    ask: anyAsk,
    ownWorking,
    status,
    working,
  } = statusOf(workspace, chatId, digest, { running: filed, tasksOut }, [
    ...asksOf(
      sortAsks(
        // A sign-in waits on the person while an app on it does, and a
        // question once the turn that asked it is over.
        digest.asks.flatMap(({ ask, live }) =>
          live &&
          !(ask.kind === "question" && ask.held) &&
          (ask.kind !== "sign-in" ||
            ask.apps.some((app) => app.standing === "waiting"))
            ? [ask]
            : [],
        ),
      ),
    ),
    // Opening the chat shows the person the question, which has no card to
    // answer, so it waits only while they haven't.
    ...(digest.replyQuestion && session.unreadAt !== undefined
      ? [digest.replyQuestion]
      : []),
  ]);
  const ask = status === "working" ? undefined : anyAsk;
  noteLimited(chatId, status === "limited" ? digest.limit : undefined);
  const usageBack =
    digest.limited &&
    digest.limit !== undefined &&
    status !== "limited" &&
    answeredSince(digest.limit);

  const statusSince = statusSinceOf({
    ask,
    digest,
    isUnderWay: ownWorking || runningTasks.length > 0 || tasksOut,
    status,
  });

  const [lead] = runningTasks;
  // A turn under way names its step from what it holds in memory, where a
  // call whose input is still arriving is; the written step stands for it
  // otherwise, and a turn that has ended names none.
  const ownStep = ownWorking
    ? (latestStepIn(await liveMessages({ chatId, sessionId: session.id })) ??
      digest.stepInTurn)
    : undefined;
  const boxLine =
    status === "working" && ownStep === undefined && lead
      ? await taskBoxLine({
          chatId,
          lead: lead.id,
          running: new Set(runningTasks.map((task) => task.id)),
          sessionId: session.id,
        })
      : undefined;
  const latest = latestFor({
    ask,
    digest,
    // The chat's own turn names its step first, as the line under its title
    // does; then how many of the tasks boxed together are done; then a task
    // at work, its step or else its name.
    step: ownStep ?? boxLine ?? lead?.step ?? lead?.title,
    status,
  });

  const { sent } = digest;
  const made = {
    apps: knownAmong(digest.calledApps, shared.knownApps),
    sites: await sitesHeld(chatId, [session.id, ...digest.tasks]),
  };

  const createdAt = (digest.firstAskedAt ?? session.createdAt).getTime();
  return {
    archived: session.archivedAt !== undefined,
    createdAt,
    holds: {
      apps: [
        ...made.apps,
        ...knownAmong(sent.apps, shared.knownApps).filter(
          (slug) => !made.apps.includes(slug),
        ),
      ],
      files: [...digest.files.made, ...digest.files.sent]
        .map((file) => file.path)
        .toReversed(),
      sites: behind(sent.sites, made.sites),
    },
    id: chatId,
    starred: session.starredAt !== undefined,
    ...(digest.lastAsk ? { lastAsk: digest.lastAsk } : {}),
    ...(latest ? { latest } : {}),
    ...(digest.lastReplyAt === undefined
      ? {}
      : { lastReplyAt: digest.lastReplyAt }),
    lastUserMessageAt: digest.lastUserMessageAt ?? createdAt,
    messageCount: digest.messageCount,
    ...(ownStep ? { ownStep } : {}),
    ownWorking,
    ...(status === "limited" && {
      stoppedFor: digest.planRefusal ?? ("usage" as const),
    }),
    ...(status === "failed" &&
      digest.closedOn && {
        stoppedFor: digest.restartedOn
          ? ("restarted" as const)
          : ("closing" as const),
      }),
    ...(usageBack && { usageBack }),
    ...(digest.branched && { branched: true as const }),
    firstAsk: digest.firstAsk,
    runningTasks,
    sessionId: session.id,
    status,
    ...(statusSince !== undefined && { statusSince }),
    // The words it was started with, until its first message is saved.
    title: shownTitleFrom(
      session.title,
      digest.firstAsk || (session.startedAs ?? ""),
    ),
    titleByApp: session.titleByApp === true,
    titled: !isUntitledChatSessionTitle(session.title),
    ...(session.project ? { project: session.project } : {}),
    ...(session.schedule ? { schedule: session.schedule } : {}),
    unread: session.unreadAt !== undefined,
    unreadByUser: session.unreadByUser === true,
    // When anything last happened: the session's own stamp moves when a turn
    // starts, so a reply landing later and the line it is peeked by count too.
    updatedAt: Math.max(
      (session.updatedAt ?? session.createdAt).getTime(),
      digest.lastReplyAt ?? 0,
      latest?.at ?? 0,
    ),
    working,
  };
}

/** Each chat's digest, kept until its own session changes. */
const chatDigests = indexedByRecords<ChatDigest | undefined>("chat_digests");

/** A chat's digest, or none when its record or its messages cannot be read. */
export function chatDigest(
  workspace: Workspace,
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<ChatDigest | undefined> {
  const derive = async (): Promise<Derived<ChatDigest | undefined>> => {
    const session = await ChatReads.chatSession({ chatId, sessionId });
    if (session.isErr()) {
      return unkept(undefined);
    }
    // Written records alone: the digest is kept under a stamp of the files,
    // which the running turn's memory never moves, and what a row shows of
    // that turn (its step) is read beside it in `chatFor`.
    const messages = await ChatReads.transcript({
      chatId,
      live: false,
      sessionId,
    });
    const stop = await ChatReads.stopped({ chatId, sessionId });
    const asks = await ChatReads.asks({ chatId, sessionId });
    const tasks = (await listChildTasks(chatId)).map((task) => task.id);
    const turns = (await ChatReads.turns({ chatId, sessionId })).unwrapOr([]);
    const openTurn = messages.isOk()
      ? await openTurnOf(chatId, sessionId, messages.value, turns)
      : undefined;
    // Not of a chat removed while they were read.
    if (messages.isOk() && sessionOfChat(chatId) !== undefined) {
      indexMessages(chatId, saidIn(messages.value));
    }
    return messages.isOk() && stop.isOk() && asks.isOk()
      ? kept({
          ...digestOf(session.value, messages.value, stop.value, turns),
          files: await namedFiles(chatId, messages.value),
          links: replyLinks(messages.value),
          ...(openTurn && { openTurn }),
          tasks,
          tasksOut: await tasksOutOf(chatId, sessionId),
          asks: askStates({
            ...asks.value,
            movedPast: movedPastOf(messages.value, stop.value),
            now: Date.now(),
          }),
        })
      : unkept(undefined);
  };
  return chatDigests(chatId, sessionId, derive, {
    isSettled: () => !mayBeWorking(workspace, chatId),
  });
}

/**
 * What the person and the agent said to each other, as the index searches
 * it: neither the notes the app wrote nor the context it gave the agent.
 */
function saidIn(messages: SessionMessage.WithParts[]): IndexedMessage[] {
  return messages.flatMap((message) => {
    if (
      message.role !== "assistant" &&
      !(message.role === "user" && isTypedByUser(message))
    ) {
      return [];
    }
    const markdown = textOf(message);
    return markdown === ""
      ? []
      : [
          {
            at: message.metadata.createdAt.getTime(),
            id: message.id,
            markdown,
          },
        ];
  });
}

function digestOf(
  session: Session.Chat,
  messages: SessionMessage.WithParts[],
  /** The session's newest stop, whatever came after it. */
  stop: { at: Date; by: Stopper } | undefined,
  turns: readonly SessionTurn[],
): Omit<ChatDigest, "asks" | "files" | "links" | "tasks" | "tasksOut"> {
  // Every chat is listed: the first thing the user sent opens it, whether
  // words, files, or an ask marked on a file.
  const root = messages.find(
    (message): message is SessionMessage.UserWithParts =>
      message.role === "user",
  );
  const lastAssistant = messages.findLast(
    (message) => message.role === "assistant",
  );
  const lastUser = messages.findLast((message) => message.role === "user");
  // The newest message that started a turn of the chat's own, which every
  // reading of where its turn stands is measured from.
  const lastOpener = messages.findLast(startsTurn);
  // A note the app wrote is kept as a user message too; everything else the
  // user sent, asks on a file alone included.
  const lastUserMessage = messages.findLast(
    (message) => message.role === "user" && isTypedByUser(message),
  );
  const spoken = messages.findLast(
    (message) => message.role === "assistant" && hasWords(message),
  );
  const replies = messages.filter(
    (message): message is SessionMessage.AssistantWithParts =>
      message.role === "assistant" &&
      message.metadata.finishedAt !== undefined &&
      hasWords(message),
  );
  // Only this turn's calls, so a new turn never names the last one's step.
  const stepInTurn = latestStepIn(
    messages.slice(lastOpener ? messages.lastIndexOf(lastOpener) + 1 : 0),
  );
  const lastMessageAt = messages.at(-1)?.metadata.createdAt.getTime();
  const lastReplyAt = replies.at(-1)?.metadata.finishedAt?.getTime();
  // Whether the last thing the agent did, after the newest message that
  // started a turn, ended in an error: a turn that never got its reply out.
  // A retry that went on to answer, or anything sent after that starts a
  // turn, leaves it behind. A reply cut off is an error only when its
  // request timed out: one the app closed on is told apart below, any other
  // stop was asked for, and one cut off before the reason was kept says
  // nothing either way.
  const endsLastTurn =
    lastAssistant !== undefined &&
    messages.lastIndexOf(lastAssistant) >
      (lastOpener ? messages.lastIndexOf(lastOpener) : -1);
  const error = lastAssistant?.metadata.error;
  const replyQuestion = endsLastTurn
    ? lastAssistant.parts.findLast((part) => part.type === "data-replyQuestion")
    : undefined;
  const endedInError =
    endsLastTurn &&
    (error === undefined
      ? lastAssistant.metadata.finishReason === "error"
      : error.kind !== "aborted" || error.reason === "timeout");
  const last = messages.at(-1);
  const reached = lastBeforeClosing(messages);
  const closedOn =
    !endedInError &&
    ((reached !== undefined && closedOnAt(reached) !== undefined) ||
      (last !== undefined && isAppClosedNote(last)));
  const restartedOn =
    closedOn &&
    (reached !== undefined && closedOnAt(reached) !== undefined
      ? isRestartedOn(reached)
      : last !== undefined && isRestartNote(last));
  // A plan or usage window that ran out stopped the turn without anything
  // going wrong, so it is told apart from a failure.
  const limited =
    endedInError &&
    error !== undefined &&
    "classification" in error &&
    error.classification === "usage-limit";
  const failed = endedInError && !limited;
  // The app closing on tasks alone has no time here: the note of it is
  // written at the next launch.
  const stoppedShortAt = endedInError
    ? (lastAssistant.metadata.finishedAt ?? lastAssistant.metadata.createdAt)
    : reached && closedOnAt(reached);
  const began = workBeganAt(messages, turns);
  // Instrument refusing a turn for want of a plan reads as a usage limit to
  // the provider error classifier; its own code tells the two apart.
  const planRefusal =
    limited && "responseBody" in error
      ? planRefusalOf(error.responseBody)
      : undefined;
  const limit: UsageLimitStop | undefined =
    limited && !planRefusal
      ? {
          at: lastAssistant.metadata.createdAt.getTime(),
          ...limitedModelsOf(lastAssistant, error),
          ...providerConfigOf(lastAssistant),
          ...resetOf(error, lastAssistant.metadata.createdAt),
        }
      : undefined;
  // The user's Stop, rather than what it left behind: a turn stopped before
  // it began left only the message no turn took up, and one stopped between
  // steps left nothing at all. Try again starts a turn on the same message,
  // so only the turn's begin says it came after the Stop.
  const stopped =
    stop?.by === "person" &&
    (lastOpener === undefined || stop.at >= lastOpener.metadata.createdAt) &&
    !turns.some(({ at }) => at > stop.at);
  return {
    branched: messages.some(
      (message) =>
        message.role === "user" &&
        message.parts.some((part) => part.type === "data-branchedFrom"),
    ),
    calledApps: appsCalledIn(messages),
    closedOn,
    failed,
    restartedOn,
    lastAsk: lastUser ? firstLine(textOf(lastUser)) : "",
    ...(lastMessageAt !== undefined && { lastMessageAt }),
    ...(lastReplyAt !== undefined && { lastReplyAt }),
    ...(lastUserMessage && {
      lastUserMessageAt: lastUserMessage.metadata.createdAt.getTime(),
    }),
    limited,
    ...(limit && { limit }),
    answeredAt: answeredAtOf(messages),
    messageCount: conversationLength(messages),
    ...(planRefusal && { planRefusal }),
    firstAsk: root ? askedIn(root) : "",
    ...(root && { firstAskedAt: root.metadata.createdAt }),
    sent: sentHeld(messages),
    session,
    ...(spoken?.role === "assistant" && {
      spoken: {
        at: (spoken.metadata.finishedAt ?? spoken.metadata.createdAt).getTime(),
        text: firstLine(textOf(spoken)),
      },
    }),
    ...(replyQuestion &&
      lastAssistant && {
        replyQuestion: {
          at: (
            lastAssistant.metadata.finishedAt ??
            lastAssistant.metadata.createdAt
          ).getTime(),
          text: replyQuestion.data.question,
        },
      }),
    ...(stepInTurn !== undefined && { stepInTurn }),
    stopped,
    ...(stoppedShortAt && { stoppedShortAt: stoppedShortAt.getTime() }),
    ...(began && { workBeganAt: began.getTime() }),
  };
}

/**
 * When the chat's newest stretch of work began: the newest message that
 * started a turn, past those that are only news of its tasks, since the tasks
 * were at work until they came. Try again starts another turn on the same
 * message, so the stretch is from the message's last turn, and one tried
 * again begins a stretch even on news of a task.
 */
function workBeganAt(
  messages: readonly SessionMessage.WithParts[],
  turns: readonly SessionTurn[],
): Date | undefined {
  const turnsOf = (message: SessionMessage.WithParts) =>
    turns.filter((turn) => turn.message === message.id);
  const opener = messages.findLast(
    (message) =>
      startsTurn(message) &&
      (!isTaskNote(message) || turnsOf(message).length > 1),
  );
  return opener && (turnsOf(opener).at(-1)?.at ?? opener.metadata.createdAt);
}

/** The chat's own turn its records leave open (`ChatDigest.openTurn`), read from every device's log. */
async function openTurnOf(
  chatId: ChatId,
  sessionId: StoreId.Session,
  messages: readonly SessionMessage.WithParts[],
  turns: readonly SessionTurn[],
): Promise<ChatDigest["openTurn"]> {
  const last = messages.at(-1);
  const started = messages.findLast(startsTurn);
  if (last === undefined || started?.role !== "user") {
    return undefined;
  }
  // A turn asked of another computer is that computer's from the ask,
  // before anything it writes arrives, and one moved on from a computer
  // that stopped partway is the next one's.
  const states = await deviceAskStates(chatId, sessionId);
  const ran = states.find(({ ask }) => ask.id === started.metadata.turnAsk);
  const message =
    (ran && askOfKind(ran.ask, "turn")?.turn.message) ?? started.id;
  const asked = states.findLast(
    (state) =>
      askOfKind(state.ask, "turn")?.turn.message === message &&
      (state.status === "taken" || state.status === "pending"),
  );
  const turn = asked
    ? turns.findLast(
        (each) =>
          ranForAsk(each, asked.ask.id) && each.device === asked.ask.device,
      )
    : turns.at(-1);
  const device = asked?.ask.device ?? turn?.device;
  if (device === undefined || (turn && turn.standing !== "atWork")) {
    return undefined;
  }
  const heardAt = Math.max(
    last.metadata.createdAt.getTime(),
    ...last.parts.map((part) => part.metadata.createdAt.getTime()),
  );
  return { device, heardAt };
}

/**
 * The chat's own turn while another of the person's computers runs it, as
 * the records that computer wrote last said: which computer, and when it
 * last started a part of the turn. None while this computer runs the turn,
 * or once the turn ended or came to rest on a card. A computer that lost
 * power mid-turn leaves its turn open in the records, so how long ago it
 * was last heard from is the measure of whether it still runs.
 */
export async function chatTurnElsewhere(
  workspace: Workspace,
  chatId: ChatId,
): Promise<ChatDigest["openTurn"]> {
  const sessionId = sessionOfChat(chatId);
  if (sessionId === undefined || hasOwnTurn(workspace, chatId)) {
    return undefined;
  }
  const open = (await chatDigest(workspace, chatId, sessionId))?.openTurn;
  return open?.device === chatRecords().device ? undefined : open;
}

/** The connection a reply ran on, by its provider config id. */
function providerConfigOf(message: SessionMessage.WithParts) {
  const providerConfigId =
    message.role === "assistant"
      ? message.metadata.aiGatewayModel?.params.providerConfigId
      : undefined;
  return providerConfigId === undefined ? {} : { providerConfigId };
}

/**
 * The models a Claude account's usage refusal was about, where it was not
 * every one on the account. Only Claude's plans limit some models apart.
 */
function limitedModelsOf(message: SessionMessage.WithParts, error: object) {
  const model =
    message.role === "assistant" ? message.metadata.aiGatewayModel : undefined;
  if (model?.params.provider !== "claude-account") {
    return {};
  }
  const models = limitedModels(
    "responseBody" in error ? error.responseBody : undefined,
    model.canonicalId,
  );
  return models ? { models } : {};
}

/** When a usage refusal said its limit resets, in ms. */
function resetOf(error: object, refusedAt: Date) {
  const resetsAt =
    "responseBody" in error
      ? usageLimitResetsAt(error.responseBody, refusedAt)
      : undefined;
  return resetsAt === undefined ? {} : { resetsAt: resetsAt.getTime() };
}

/**
 * When the latest reply that finished without an error began, on each
 * connection's models. Its start, not its end: a reply already under way when another
 * chat was refused says nothing about the usage coming back.
 */
function answeredAtOf(messages: SessionMessage.WithParts[]): AnsweredAt {
  const answeredAt: AnsweredAt = {};
  for (const message of messages) {
    if (
      message.role !== "assistant" ||
      message.metadata.error ||
      message.metadata.finishedAt === undefined
    ) {
      continue;
    }
    const { aiGatewayModel: asked, aiGatewayModelServed: served } =
      message.metadata;
    if (asked) {
      const byModel = (answeredAt[asked.params.providerConfigId] ??= {});
      const { canonicalId } = served ?? asked;
      byModel[canonicalId] = Math.max(
        byModel[canonicalId] ?? 0,
        message.metadata.createdAt.getTime(),
      );
    }
  }
  return answeredAt;
}

function filedHostsOf(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<string[]> {
  return filedHosts(chatId, sessionId, async () => {
    const sites = await ChatReads.sites({ chatId, sessionId });
    return sites.isOk() ? kept(sites.value) : unkept([]);
  });
}

/**
 * The first line with words, cut to what a row can show. Fenced blocks are
 * skipped whole: a reply that opens with the files it hands over is read by
 * its words, and one that is only that fence by what it wrote.
 */
function firstLine(text: string): string {
  return excerptOf(text, LATEST_MAX);
}

/**
 * The messages a person sees in a chat: each one they typed, and one reply
 * for each message or turn the agent answered with words, however many steps
 * it took to get there. A turn's steps are each an assistant message, so a
 * raw count reads as steps rather than conversation.
 */
function conversationLength(
  messages: readonly SessionMessage.WithParts[],
): number {
  let count = 0;
  let answered = true;
  for (const message of messages) {
    if (message.role === "user") {
      const typed = isTypedByUser(message);
      if (typed) {
        count += 1;
      }
      if (typed || startsTurn(message)) {
        answered = false;
      }
    } else if (message.role === "assistant" && !answered && hasWords(message)) {
      answered = true;
      count += 1;
    }
  }
  return count;
}

function hasWords(message: SessionMessage.WithParts): boolean {
  return message.parts.some(
    (part) => part.type === "text" && part.text.trim() !== "",
  );
}

/**
 * The apps `slugs` name, each once, a further way counting as its app: those
 * the workspace has, when it has any.
 */
function knownAmong(slugs: string[], known: Set<string>): string[] {
  const apps = unique(slugs.map((slug) => splitWay(slug).app));
  return known.size === 0 ? apps : apps.filter((slug) => known.has(slug));
}

/**
 * The slugs of the apps this workspace has, for telling a real app apart from
 * a word that looked like one. Empty when the workspace has no apps
 * yet, in which case nothing is known and nothing is filtered.
 */
export async function knownAppSlugs(): Promise<Set<string>> {
  const { apps } = await listApps();
  return new Set(apps.map((app) => app.slug));
}

function latestFor({
  ask,
  digest,
  status,
  step,
}: {
  ask: undefined | { at: number; text: string };
  digest: ChatDigest;
  status: Chat["status"];
  /** What a working chat is on: the step its own turn or a task at work names. */
  step: string | undefined;
}): Chat["latest"] {
  if (status === "working") {
    if (step && digest.lastMessageAt !== undefined) {
      return { at: digest.lastMessageAt, kind: "step", text: step };
    }
    // Working with no step to name yet, as right after a message is sent:
    // the row keeps the last thing said rather than going blank under the
    // title, which would shrink it.
  }
  if (ask) {
    return { at: ask.at, kind: "question", text: ask.text };
  }
  // The last reply with words in it, since a turn can end on a tool call
  // with nothing said, and the row wants the last thing the agent told them.
  return digest.spoken && { ...digest.spoken, kind: "reply" };
}

/** When a chat came to stand where it does (`Chat.statusSince`). */
function statusSinceOf({
  ask,
  digest,
  isUnderWay,
  status,
}: {
  ask: undefined | { at: number };
  digest: ChatDigest;
  /** Whether a turn or a task is at work, rather than only a wake on its way. */
  isUnderWay: boolean;
  status: Chat["status"];
}): number | undefined {
  switch (status) {
    case "failed":
    case "limited": {
      return digest.stoppedShortAt;
    }
    case "idle": {
      return digest.spoken?.at;
    }
    case "stopped": {
      return undefined;
    }
    case "waiting": {
      return ask?.at;
    }
    case "working": {
      // A wake on its way may start a stretch no message has recorded yet.
      return isUnderWay ? digest.workBeganAt : undefined;
    }
  }
}

async function loadShared(): Promise<Shared> {
  return { knownApps: await knownAppSlugs() };
}

/** Each item once, where it last appeared. */
function newestLast(items: string[]): string[] {
  const seen = new Set<string>();
  for (const item of items) {
    seen.delete(item);
    seen.add(item);
  }
  return [...seen];
}

/** Puts the chat away, or brings it back. */
async function saveArchived(
  chatId: ChatId,
  archived: boolean,
): Promise<boolean> {
  return saveMark(chatId, (session) =>
    (session.archivedAt !== undefined) === archived
      ? undefined
      : { field: "archived", value: archived },
  );
}

/**
 * Writes a mark of the user's as one of the chat's session settings,
 * announcing the change so the live list re-reads. `mark` reads the session
 * as it stands for what the mark depends on, and names only the setting it
 * changes, so a mark landing meanwhile on another setting stands; none when
 * the session already has it. Marks on one chat queue behind each other.
 */
function saveMark(
  chatId: ChatId,
  mark: (session: Session.Chat) => SettingChange | undefined,
): Promise<boolean> {
  return markQueue(chatId, async () => {
    const sessionId = sessionOfChat(chatId);
    if (!sessionId) {
      return false;
    }
    const session = await ChatReads.chatSession({ chatId, sessionId });
    if (session.isErr()) {
      return false;
    }
    const change = mark(session.value);
    if (!change) {
      return true;
    }
    const saved = await ChatWrites.setting(chatId, sessionId, change);
    return saved.isOk();
  });
}

/**
 * The apps and sites the user sent with their messages: the page or app that
 * went with each as the thing in view, a page chipped beside it, and the apps
 * they named in their words. The rest of the window's tabs go with a message
 * too, for the agent to name, but only as a list, and a tab someone opened and
 * left is nothing they sent. Files are `namedFiles`' to say.
 */
function sentHeld(messages: SessionMessage.WithParts[]) {
  const apps: string[] = [];
  const sites: string[] = [];
  for (const message of messages) {
    if (message.role !== "user") {
      continue;
    }
    for (const part of message.parts) {
      if (part.type === "text") {
        apps.push(...appsMentionedIn(part.text));
      }
      if (part.type !== "data-viewContext") {
        continue;
      }
      const viewed = part.data;
      if (viewed.app) {
        apps.push(viewed.app.slug);
      }
      const page =
        viewed.page?.url ??
        (viewed.screen === "browser" ? viewed.url : undefined);
      const host = page === undefined ? "" : webHostOf(page);
      if (host !== "") {
        sites.push(host);
      }
      // A page chipped beside the thing in view went with the message too.
      for (const chip of viewed.attached ?? []) {
        const chipHost = chip.kind === "page" ? webHostOf(chip.url) : "";
        if (chipHost !== "" && chipHost !== host) {
          sites.push(chipHost);
        }
      }
    }
  }
  return {
    apps: unique(apps),
    sites: newestLast(sites),
  };
}

/**
 * The hostnames the chat's work touched: every host its sessions' `sites`
 * records hold (pages `instrument window show` opened and pages its browser
 * commands reached), the chat's own session first, then each task's, newest
 * last. One small read per session, rather than its transcript.
 */
async function sitesHeld(
  chatId: ChatId,
  sessions: StoreId.Session[],
): Promise<string[]> {
  const hosts: string[] = [];
  for (const sessionId of sessions) {
    hosts.push(...(await filedHostsOf(chatId, sessionId)));
  }
  return unique(hosts);
}

/** A message's words, its non-empty text parts joined. */
function askedIn(message: SessionMessage.WithParts): string {
  return message.parts
    .flatMap((part) => (part.type === "text" && part.text ? [part.text] : []))
    .join("\n");
}

function textOf(message: SessionMessage.WithParts): string {
  return message.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
}

/** The host of a web page's address; empty for a blank page, a file, or no address at all. */
function webHostOf(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.hostname
      : "";
  } catch {
    return "";
  }
}

/**
 * Where a chat stands by `chatStatusOf`, read from its digest, the tasks
 * running in it, and what it waits on the user for (`asksOf`), with what its
 * line says it waits on the user for.
 */
function statusOf(
  workspace: Workspace,
  chatId: ChatId,
  digest: ChatDigest,
  {
    running,
    tasksOut,
  }: { running: ChatActivity["running"]; tasksOut: boolean },
  asks: { at: number; text: string }[],
) {
  const askedAt = asks.length
    ? Math.max(...asks.map((ask) => ask.at))
    : undefined;
  return {
    ask: asks[0],
    ...chatStatusOf({
      askedAt,
      failed: digest.failed || digest.closedOn,
      limited:
        digest.limited &&
        (digest.limit === undefined ||
          usageLimitStands(digest.limit, Date.now())),
      ownTurn: hasOwnTurn(workspace, chatId),
      spokeAt: digest.lastUserMessageAt ?? 0,
      stopped: digest.stopped,
      tasksAtWork: running.length > 0,
      tasksOut,
      wakeOnItsWay: hasWakeOnItsWay(chatId),
    }),
  };
}

/**
 * Whether the chat's own session has a turn this moment. Its agent is alive
 * from the moment a message reaches the session, which a sender does as it
 * writes the message, until the turn that message starts has ended.
 */
function hasOwnTurn(workspace: Workspace, chatId: ChatId): boolean {
  const sessionId = sessionOfChat(chatId);
  return sessionId !== undefined && isWorking(workspace, chatId, sessionId);
}

/**
 * Whether a refused request's body is Instrument's `subscription-required`,
 * which is not a usage window running out: `payment` when the account's plan
 * is held up by a failed payment, `plan` when it has no plan or trial that
 * covers the request.
 */
export function planRefusalOf(responseBody: unknown) {
  if (typeof responseBody !== "string") {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(responseBody);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("error" in parsed) ||
      typeof parsed.error !== "object" ||
      parsed.error === null ||
      !("code" in parsed.error) ||
      parsed.error.code !== "subscription-required"
    ) {
      return undefined;
    }
    return "reason" in parsed.error && parsed.error.reason === "payment-failed"
      ? ("payment" as const)
      : ("plan" as const);
  } catch {
    return undefined;
  }
}
