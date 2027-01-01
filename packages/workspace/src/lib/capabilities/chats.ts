import { chatAddressOf, withoutUnseen } from "@instrument-org/shared";
import ms from "ms";
import { parallel, sleep } from "radashi";
import { z } from "zod";

import { FOLDER_VARIABLES, PROJECT_FILE_NAME } from "../../constants";
import {
  CHATS_ARE_THE_CHATS,
  CHATS_COMMAND,
  THIS_CHAT_LEFT_OUT,
} from "../../model-text/commands/chats-command";
import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { recordChatChange } from "../chat-changes";
import { ChatReads } from "../chat-reads";
import { cappedTitle } from "../folder-name";
import {
  type Chat,
  chatById,
  chatIsWorking,
  chatRecordTitle,
  chatTurnElsewhere,
  listChats,
  markChatRead,
  markChatUnread,
  mayBeWorking,
  renameChat,
  setChatProject,
  setChatStarred,
  unarchiveChat,
} from "../chat/chats";
import {
  type ChatLiveness,
  chatLiveness,
  type WindowsAnswer,
} from "../chat/chat-liveness";
import { computerWith, listComputers } from "../computers";
import { workspacePlaces } from "../workspace-places";
import { writeDismissals } from "../dismissals";
import { offerFilingTurnsDown, projectOfferKey } from "../project-offer";
import { ChatStateSchema, chatStateOf, day } from "../chat/chat-state";
import { type ArchivedChat, archiveChatAndTabs } from "../chat/organize";
import {
  filedProjectFolder,
  folderReach,
  reachedProjectFolders,
} from "../chat/folder-reach";
import {
  type ListedProject,
  listProjects,
  type Project,
} from "../chat/projects";
import {
  chatLatestWords,
  chatStandingWords,
} from "../../model-text/notes/chat-state-model-text";
import { PROJECTS_COMMAND } from "../../model-text/commands/projects-command";
import { hasSomethingToStop, stopChat } from "../chat/stop-chat";
import { readTabs } from "../chat/window-tab";
import { clipLine } from "../chat/call-label";
import { listChatIds } from "../chat/chat-records";
import { shownTitleFrom } from "../chat/shown-title";
import { resolveChat, sessionOfChat } from "../record-folders";
import { transcriptMessage } from "../transcript/transcript-message";
import { turnsOf } from "../transcript/turns-of";
import { shellPath } from "../shell-path";
import { formatAge } from "../shell-commands/task-list-output";
import { type WorkspaceServices } from "../workspace-services";
import { nextRunTimes } from "../schedule/run-times";
import { runTimeWords } from "../schedule/run-time-words";
import { type Schedule } from "../../schemas/schedule";
import { TASK_COMMAND } from "../../model-text/commands/task-command";
import { type CapabilityContext, defineCapability } from "./define";
import { NO_PROJECT, projectsInUse } from "./projects";
import { type Workspace } from "../workspace";
import {
  type Derived,
  indexedByRecords,
  kept,
  unkept,
} from "../workspace-index";

const NAME = CHATS_COMMAND.name;

/** Organizing the person's chats is the chat's, from what a task reports. */
const CHATS = { roleRefusal: CHATS_ARE_THE_CHATS, roles: ["chat"] } as const;

const ListedChat = ChatStateSchema.extend({
  /** When it runs by itself: the schedule's name, its next run, and the computer that runs it where that is another. */
  schedule: z
    .object({
      computer: z.string().optional(),
      name: z.string(),
      next_run: z.string().optional(),
      paused: z.boolean(),
    })
    .optional(),
  /** The day it began, YYYY-MM-DD. */
  began: z.string(),
  id: z.string(),
  /**
   * Its own turn as another of the user's computers runs it: that
   * computer's name, and when it last started a part of the turn. Listed
   * for a turn heard from within the hour.
   */
  elsewhere: z.object({ computer: z.string(), heard_at: z.date() }).optional(),
  /** Whether it has a name yet; one without shows its opening words. */
  named: z.boolean(),
  /** Its tab is up in a tab group a window on this computer shows. */
  on_screen: z.boolean(),
  /** Its tab is in a tab group in a window on this computer. */
  open: z.boolean(),
  /** The project it is filed under, by name. */
  project: z.string().optional(),
  /** When the user last brought it on screen on this computer, while they share what they do with chats. */
  seen_at: z.date().optional(),
  /** Set on the chat running the command, so a request about another chat never lands on it. */
  this_chat: z.literal(true).optional(),
  title: z.string(),
});

/**
 * What a list ends with about the chats it says no place for: that they are
 * closed, or why that can't be said.
 */
function placesLine(
  chats: readonly Pick<
    z.output<typeof ListedChat>,
    "on_screen" | "open" | "this_chat"
  >[],
  windows: WindowsAnswer,
): string {
  switch (windows) {
    case "none": {
      return "\nNo window is open on this computer, so none of them is open in a tab.";
    }
    case "read": {
      return chats.some(
        (chat) => !chat.on_screen && !chat.open && !chat.this_chat,
      )
        ? "\nOne that says neither on screen nor open in a tab group is closed."
        : "";
    }
    case "unanswered": {
      return "\nThe window did not answer in time, so which of them are open in a tab is not known.";
    }
  }
}

/** How many chats a list shows unless asked for every one. */
const CHATS_LIST_WINDOW = 25;

/**
 * How recently another computer last started a part of a chat's turn for
 * the list to call it working there: past the longest a step runs without
 * a new part. Later, the list says when it was last heard from.
 */
const ELSEWHERE_WORKING_MS = ms("10 minutes");

/** How long after another computer was last heard from a chat's turn there is listed at all. */
const ELSEWHERE_LISTED_MS = ms("1 hour");

/** A chat's turn on another computer, by its computer's name, while heard from within the hour. */
async function elsewhereOf(
  workspace: Workspace,
  chatIds: readonly ChatId[],
): Promise<Map<ChatId, { computer: string; heardAt: number }>> {
  const found = new Map<ChatId, { computer: string; heardAt: number }>();
  const now = Date.now();
  const turns = await Promise.all(
    chatIds.map(async (chatId) => ({
      chatId,
      turn: await chatTurnElsewhere(workspace, chatId),
    })),
  );
  const heard = turns.filter(
    ({ turn }) =>
      turn !== undefined && now - turn.heardAt < ELSEWHERE_LISTED_MS,
  );
  if (heard.length === 0) {
    return found;
  }
  const computers = await listComputers();
  for (const { chatId, turn } of heard) {
    if (turn !== undefined) {
      found.set(chatId, {
        computer:
          computers.find((each) => each.device === turn.device)?.name ??
          "another computer",
        heardAt: turn.heardAt,
      });
    }
  }
  return found;
}

/** Whether another computer was heard from recently enough to call the chat working there. */
function workingElsewhere(elsewhere: { heardAt: number } | undefined): boolean {
  return (
    elsewhere !== undefined &&
    Date.now() - elsewhere.heardAt < ELSEWHERE_WORKING_MS
  );
}

/**
 * Where a chat comes in a list, liveliest first: at work, then up on
 * screen, then open in a tab group, then the rest; within each, the one the
 * user last looked at or that last moved first.
 */
function livelinessOf(
  chat: Pick<Chat, "updatedAt" | "working">,
  liveness: ChatLiveness,
  elsewhere: { heardAt: number } | undefined,
): [number, number] {
  const tier =
    chat.working || workingElsewhere(elsewhere)
      ? 0
      : liveness.onScreen
        ? 1
        : liveness.open
          ? 2
          : 3;
  return [tier, Math.max(chat.updatedAt, liveness.seenAt ?? 0)];
}

/** What a change came to for one chat: done, or why not. */
const Outcome = z.object({
  failed: z.boolean(),
  id: z.string(),
  said: z.string(),
});
type Outcome = z.output<typeof Outcome>;

const Outcomes = z.array(Outcome);

/** Each chat's line: what was done on stdout, each failure on stderr, exit 1 when any failed. */
function renderOutcomes(outcomes: readonly Outcome[]) {
  const failed = outcomes.filter((each) => each.failed);
  return {
    exitCode: failed.length > 0 ? 1 : 0,
    stderr: failed.map((each) => `${NAME}: ${each.said}\n`).join(""),
    stdout:
      outcomes.length === 0
        ? "No chat to change.\n"
        : outcomes
            .filter((each) => !each.failed)
            .map((each) => `${each.said}\n`)
            .join(""),
  };
}

function outcomesText(outcomes: readonly Outcome[]) {
  return outcomes.map((each) => each.said).join("\n");
}

function namedProjects(projects: readonly Project[]): string {
  return projects.length === 0
    ? "There are no projects yet."
    : `The projects: ${projects.map((project) => project.name).join(", ")}.`;
}

/** The project a word names, by its name whatever its case, or by its id. */
function projectNamed<T extends Project>(
  projects: readonly T[],
  word: string,
): T | undefined {
  const lowered = word.toLowerCase();
  return projects.find(
    (project) => project.id === word || project.name.toLowerCase() === lowered,
  );
}

/** How many lines of a project's instructions the chat filing itself under it is shown. */
const INSTRUCTIONS_LINES_SHOWN = 5;

/**
 * What the chat running the command is told when it files itself under a
 * project, since the project's note reaches it only with the next message:
 * the project's folder, or that it is not on this computer, how its
 * instructions begin, and the folders granted under it.
 */
function filedHere(
  project: ListedProject,
  granted: string[],
  primary: string | undefined,
): string {
  const folders =
    granted.length > 0
      ? `\nFolders granted under it, open to you from your next command: ${granted.join(", ")}.`
      : "";
  if (primary === undefined) {
    return `This chat's project folder is not on this computer, so $${FOLDER_VARIABLES.project} is not set.${folders}`;
  }
  const folder = shellPath(primary);
  const file = project.instructionsFile ?? PROJECT_FILE_NAME;
  const lines = withoutUnseen(project.instructions ?? "")
    .trim()
    .split("\n");
  const instructions = project.instructionsNotRead
    ? `Its ${file} could not be read just now; it may still be downloading from the cloud.`
    : lines.length === 0 || lines[0] === ""
      ? `It has no ${PROJECT_FILE_NAME}.`
      : `Its ${file}, which every chat under it follows, begins:\n${lines.slice(0, INSTRUCTIONS_LINES_SHOWN).join("\n")}${lines.length > INSTRUCTIONS_LINES_SHOWN ? `\n[The rest is in ${folder}/${file}.]` : ""}`;
  return `This chat's project folder is ${folder}/, $${FOLDER_VARIABLES.project} from your next command. ${instructions}${folders}`;
}

const WHICH_CHATS = `which chats? ${NAME} list names them.`;

const ids = z.array(z.string(), { error: WHICH_CHATS }).min(1, WHICH_CHATS);

/**
 * Runs one change over each chat named, in order: a chat that is not there,
 * or whose change answers that it could not be made, fails its own line and
 * the rest go on.
 */
async function eachChat(
  workspace: Workspace,
  named: readonly string[],
  change: (chat: Chat) => Promise<string | { couldNot: string }>,
): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  for (const id of new Set(named)) {
    // An id is read off the records folder's names, so one that is not a
    // chat's is a slip to say, never a shape to refuse.
    const chatId = resolveChat(id as ChatId);
    const chat = chatId && (await chatById(workspace, chatId));
    const came = chat
      ? await change(chat)
      : { couldNot: `no chat with the id ${id}. ${NAME} list names them.` };
    outcomes.push(
      typeof came === "string"
        ? { failed: false, id, said: came }
        : { failed: true, id, said: came.couldNot },
    );
  }
  return outcomes;
}

/** On screen, open in a tab group, or when the user last looked at it, and its turn on another computer, in the words a list says it with. */
function livenessWords(
  chat: Pick<
    z.output<typeof ListedChat>,
    "elsewhere" | "on_screen" | "open" | "seen_at"
  >,
): string[] {
  const elsewhere =
    chat.elsewhere === undefined
      ? []
      : workingElsewhere({ heardAt: chat.elsewhere.heard_at.getTime() })
        ? [`working on ${chat.elsewhere.computer}`]
        : [
            `was working on ${chat.elsewhere.computer}, last heard from ${formatAge(Date.now() - chat.elsewhere.heard_at.getTime())} ago`,
          ];
  return [...elsewhere, ...placeWords(chat)];
}

/** On screen, open in a tab group, or when the user last looked at it. */
function placeWords(
  chat: Pick<z.output<typeof ListedChat>, "on_screen" | "open" | "seen_at">,
): string[] {
  if (chat.on_screen) {
    return ["on screen"];
  }
  const seen =
    chat.seen_at === undefined
      ? []
      : [`seen ${formatAge(Date.now() - chat.seen_at.getTime())} ago`];
  return chat.open ? ["open in a tab group", ...seen] : seen;
}

/** A chat's schedule as a list gives it. */
function scheduleOf(
  { name, paused, rule, runsOn }: Schedule,
  computers: Awaited<ReturnType<typeof listComputers>>,
): z.output<typeof ListedChat>["schedule"] {
  const [next] = nextRunTimes(rule, Date.now(), 1);
  const computer = computerWith(computers, runsOn);
  const isElsewhere = !computer?.here && runsOn !== workspacePlaces().deviceId;
  return {
    ...((isElsewhere || computers.length > 1) && {
      computer: computer?.name ?? "another computer",
    }),
    name,
    ...(next !== undefined && { next_run: runTimeWords(next, rule.timeZone) }),
    paused,
  };
}

/** A chat's schedule in the words its line of a list ends with. */
function scheduleText({ schedule }: z.output<typeof ListedChat>): string {
  if (!schedule) {
    return "";
  }
  const when = schedule.paused
    ? "paused"
    : schedule.next_run === undefined
      ? "no run left"
      : `next ${schedule.next_run}`;
  return `  schedule: ${schedule.name}, ${when}${schedule.computer === undefined ? "" : `, on ${schedule.computer}`}`;
}

/** Where a chat stands and its latest line, after its title. */
function standingText(chat: z.output<typeof ListedChat>): string {
  const words = [...chatStandingWords(chat), ...livenessWords(chat)];
  const latest = chatLatestWords(chat);
  return `${words.length === 0 ? "" : `  (${words.join(", ")})`}${latest === "" ? "" : `  latest: ${latest}`}`;
}

export const chatsList = defineCapability({
  input: z.object({
    archived: z
      .boolean()
      .default(false)
      .describe("the chats put away, in place of the ones in the inbox"),
    project: z
      .string()
      .optional()
      .describe(`only the chats under this project, or "${NO_PROJECT}"`),
    scheduled: z
      .boolean()
      .default(false)
      .describe(
        "only the chats on a schedule, all of them, each with its next run",
      ),
    unnamed: z
      .boolean()
      .default(false)
      .describe("only the chats that have no name yet"),
    unread: z
      .boolean()
      .default(false)
      .describe("only the unread chats, with any others asked for beside it"),
    waiting: z
      .boolean()
      .default(false)
      .describe("only the chats waiting on the user, in the same way"),
    working: z
      .boolean()
      .default(false)
      .describe("only the chats still working, in the same way"),
    all: z
      .boolean()
      .default(false)
      .describe(`every match, past the liveliest ${CHATS_LIST_WINDOW}`),
  }),
  name: "chats.list",
  output: z.object({
    chats: z.array(ListedChat),
    /** Matched but left out past the window. */
    omitted: z.number(),
    /** Whether the windows said which chats are open. */
    windows: z.enum(["none", "read", "unanswered"]),
  }),
  async run(
    { all, archived, project, scheduled, unnamed, unread, waiting, working },
    ctx,
  ) {
    const projects = await listProjects();
    const names = new Map(projects.map((each) => [each.id, each.name]));
    let under: null | string | undefined;
    if (project !== undefined && project !== NO_PROJECT) {
      const found = projectNamed(projects, project);
      if (!found) {
        throw new Error(
          `no project named "${project}". ${namedProjects(projects.filter((each) => each.retired !== true))}`,
        );
      }
      under = found.id;
    } else if (project === NO_PROJECT) {
      under = null;
    }
    const asked = (chat: Chat) =>
      !(unread || waiting || working) ||
      (unread && chat.unread) ||
      (waiting && chat.status === "waiting") ||
      (working && chat.working);
    const [listed, { of: livenessOf, windows }] = await Promise.all([
      listChats(ctx.services.workspace),
      chatLiveness({
        askedBy: ctx.chatId,
        preferences: ctx.services.preferences,
        tabHost: ctx.services.tabHost,
      }),
    ]);
    const filtered = listed.filter(
      (chat) =>
        chat.archived === archived &&
        (!unnamed || !chat.titled) &&
        (!scheduled || chat.schedule !== undefined) &&
        asked(chat) &&
        (under === undefined || (chat.project ?? null) === under),
    );
    const elsewhereByChat = await elsewhereOf(
      ctx.services.workspace,
      filtered.filter((chat) => !chat.working).map((chat) => chat.id),
    );
    const matched = filtered
      .map((chat) => {
        const liveness = livenessOf(chat.id);
        const elsewhere = elsewhereByChat.get(chat.id);
        return {
          chat,
          elsewhere,
          liveness,
          rank: livelinessOf(chat, liveness, elsewhere),
        };
      })
      .toSorted((a, b) => a.rank[0] - b.rank[0] || b.rank[1] - a.rank[1]);
    const computers = matched.some(({ chat }) => chat.schedule !== undefined)
      ? await listComputers()
      : [];
    const shown =
      all || scheduled ? matched : matched.slice(0, CHATS_LIST_WINDOW);
    return {
      chats: shown.map(({ chat, elsewhere, liveness }) => {
        const name = chat.project && names.get(chat.project);
        return {
          ...chatStateOf(chat),
          began: day(chat.createdAt),
          ...(elsewhere && {
            elsewhere: {
              computer: elsewhere.computer,
              heard_at: new Date(elsewhere.heardAt),
            },
          }),
          id: chat.id,
          named: chat.titled,
          on_screen: liveness.onScreen,
          open: liveness.open,
          ...(name ? { project: name } : {}),
          ...(liveness.seenAt === undefined
            ? {}
            : { seen_at: new Date(liveness.seenAt) }),
          ...(chat.schedule
            ? { schedule: scheduleOf(chat.schedule, computers) }
            : {}),
          ...(chat.id === ctx.chatId ? { this_chat: true as const } : {}),
          title: chat.title,
        };
      }),
      omitted: matched.length - shown.length,
      windows,
    };
  },
  summary:
    "The user's chats, liveliest first: each one's id, the day it began and the day it was last active, its project, its title, whether it is working, waiting on the user or unread, whether it is on screen or open in a tab group on this computer and when the user last looked at it there, whether another of the user's computers is running it, and its latest line.",
  surfaces: {
    cli: {
      help: `A chat's id is also its folder's name under $INSTRUMENT_CHATS, where what
was said in it can be read. A chat that began and was last active on the same
day was never come back to. The latest line is the one its row shows: the step it
is on while it works, its question while it waits, else its last reply. What
needs the user is list --unread --waiting. The liveliest ${CHATS_LIST_WINDOW} come first:
working here or on another of the user's computers, then on screen, then open
in a tab group, then the closed ones by when the user last looked at or moved them;
--all lists every match. A turn another computer last wrote to over 10 minutes
ago reads as when it was last heard from: that computer may have quit or slept.`,
      words: ["chats", "list"],
    },
    script: {},
  },
  text: ({ chats, omitted, windows }) =>
    chats.length === 0
      ? "No chats match."
      : `${omitted > 0 ? `${chats.length} of ${chats.length + omitted} chats` : `${chats.length} ${chats.length === 1 ? "chat" : "chats"}`}, liveliest first (id, began, last active, title, where it stands, latest line):\n${chats
          .map(
            (chat) =>
              `  ${chat.id}  ${chat.began}  ${chat.last_activity}  ${chat.project ? `[${chat.project}]  ` : ""}${chat.title}${chat.named ? "" : "  (unnamed)"}${chat.this_chat ? "  (this chat)" : standingText(chat)}${scheduleText(chat)}`,
          )
          .join(
            "\n",
          )}${omitted > 0 ? `\n${omitted} more; \`${NAME} list --all\` lists them.` : ""}${placesLine(chats, windows)}`,
  where: CHATS,
});

/** How many chats `history` shows unless asked for more. */
const HISTORY_CHATS_SHOWN = 10;

/** How many turns of one chat `history` shows: the ones the words are in first, then the newest. */
const HISTORY_TURNS_SHOWN = 12;

/** How much of the user's message a turn's line shows. */
const ASKED_SHOWN = 120;

/** How many chats' records `history` reads at once. */
const HISTORY_READ_LIMIT = 8;

const HistoryTurn = z.object({
  /** The day it began, YYYY-MM-DD. */
  day: z.string(),
  /** The line written for its work, where one was. */
  did: z.string().optional(),
  /** The user's message, clipped to one line. */
  said: z.string().optional(),
});
type HistoryTurn = z.output<typeof HistoryTurn>;

const HistoryChat = z.object({
  archived: z.boolean(),
  began: z.string(),
  /** Its turns left out past the ones shown. */
  hidden: z.number(),
  id: z.string(),
  last_activity: z.string(),
  title: z.string(),
  turns: z.array(HistoryTurn),
});

/** A chat as `history` reads it, its times in epoch ms. */
interface ChatHistory {
  archived: boolean;
  createdAt: number;
  title: string;
  /** Oldest first, each with the user's whole message for matching. */
  turns: { did?: string; startedAt: number; text: string }[];
  updatedAt: number;
}

/** What `history` reads of each chat, kept in the index so only a chat that changed is read again. */
const chatHistories = indexedByRecords<ChatHistory | undefined>(
  "chat_histories",
);

/**
 * A chat as `history` reads it, from its own session alone: its title and
 * marks, and its turns. None for a chat whose records do not read.
 */
async function chatHistoryOf(workspace: Workspace, chatId: ChatId) {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return undefined;
  }
  const history = await chatHistories(
    chatId,
    sessionId,
    () => readChatHistory(chatId, sessionId),
    { isSettled: () => !mayBeWorking(workspace, chatId) },
  );
  return history && { ...history, id: chatId };
}

async function readChatHistory(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<Derived<ChatHistory | undefined>> {
  const [session, transcript] = await Promise.all([
    ChatReads.chatSession({ chatId, sessionId }),
    ChatReads.transcript({ chatId, live: false, sessionId }),
  ]);
  if (session.isErr() || transcript.isErr()) {
    return unkept(undefined);
  }
  const turns = turnsOf(
    transcript.value.flatMap((message) => transcriptMessage(message) ?? []),
    { isRunning: false, sessionId },
  );
  const lines = turns.flatMap((turn) => {
    const text = [turn.opener, ...(turn.alsoSent ?? [])]
      .map((opener) => opener?.text?.text ?? opener?.fromChat?.text)
      .filter((words) => words !== undefined)
      .join("\n\n")
      .trim();
    if (text === "" && turn.summary === undefined) {
      return [];
    }
    return [
      {
        ...(turn.summary === undefined ? {} : { did: turn.summary }),
        startedAt: turn.startedAt.getTime(),
        text,
      },
    ];
  });
  const last = turns.at(-1);
  return kept({
    archived: session.value.archivedAt !== undefined,
    createdAt: session.value.createdAt.getTime(),
    title: shownTitleFrom(session.value.title, lines[0]?.text ?? ""),
    turns: lines,
    updatedAt: Math.max(
      (session.value.updatedAt ?? session.value.createdAt).getTime(),
      (last?.endedAt ?? last?.startedAt)?.getTime() ?? 0,
    ),
  });
}

/** Whether every word is somewhere in the texts, whatever its case. */
function hasEvery(words: readonly string[], texts: readonly string[]) {
  const lowered = texts.map((text) => text.toLowerCase());
  return words.every((word) => lowered.some((text) => text.includes(word)));
}

export const chatsHistory = defineCapability({
  input: z.object({
    limit: z
      .number()
      .int()
      .min(1)
      .default(HISTORY_CHATS_SHOWN)
      .describe("how many chats, newest first"),
    words: z
      .string()
      .optional()
      .describe(
        "only the chats with every word in their title, the user's messages or the lines written for their work",
      ),
  }),
  name: "chats.history",
  output: z.object({
    chats: z.array(HistoryChat),
    /** Matched but left out past the limit. */
    omitted: z.number(),
  }),
  async run({ limit, words }, ctx) {
    const wanted = (words ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const read = await parallel(
      HISTORY_READ_LIMIT,
      listChatIds().filter((id) => id !== ctx.chatId),
      (id) => chatHistoryOf(ctx.services.workspace, id),
    );
    const matched = read
      .filter((chat) => chat !== undefined)
      .filter((chat) =>
        hasEvery(wanted, [
          chat.title,
          ...chat.turns.flatMap((turn) => [turn.text, turn.did ?? ""]),
        ]),
      )
      .toSorted((a, b) => b.updatedAt - a.updatedAt);
    const chats = matched.slice(0, limit).map((chat) => {
      const { turns } = chat;
      const bearing = turns.filter((turn) =>
        wanted.some((word) => hasEvery([word], [turn.text, turn.did ?? ""])),
      );
      const shown = new Set(
        [...bearing.toReversed(), ...turns.toReversed()].slice(
          0,
          HISTORY_TURNS_SHOWN,
        ),
      );
      return {
        archived: chat.archived,
        began: day(chat.createdAt),
        hidden: turns.length - shown.size,
        id: chat.id,
        last_activity: day(chat.updatedAt),
        title: chat.title,
        turns: turns
          .filter((turn) => shown.has(turn))
          .map(
            ({ did, startedAt, text }): HistoryTurn => ({
              day: day(startedAt),
              ...(did === undefined ? {} : { did }),
              ...(text === "" ? {} : { said: clipLine(text, ASKED_SHOWN) }),
            }),
          ),
      };
    });
    return { chats, omitted: matched.length - chats.length };
  },
  summary:
    "The user's earlier chats, newest first, each with a line per turn: what the user said and what the work did. Words narrow it to the chats with every word in their title, the user's messages or those lines.",
  surfaces: {
    cli: {
      help: `A turn reads: its day, "said:" with the start of the user's message, and
"did:" with the line written for its work, which a turn of only words has
none of. A chat shows the turns the words are in, then its newest, up to ${HISTORY_TURNS_SHOWN}.
Read a chat whole in its folder under $INSTRUMENT_CHATS.`,
      positional: ["words"],
      rest: true,
      words: ["chats", "history"],
    },
    script: {},
  },
  text: ({ chats, omitted }) =>
    chats.length === 0
      ? `No other chats match. ${THIS_CHAT_LEFT_OUT}`
      : `${omitted > 0 ? `${chats.length} of ${chats.length + omitted} chats` : `${chats.length} ${chats.length === 1 ? "chat" : "chats"}`}, newest first (id, began, last active, title, then its turns):\n\n${chats
          .map(
            (chat) =>
              `${chat.id}  ${chat.began}  ${chat.last_activity}  ${chat.title}${chat.archived ? "  (archived)" : ""}\n${chat.turns
                .map(
                  (turn) =>
                    `  ${turn.day}${turn.said === undefined ? "" : `  said: ${turn.said}`}${turn.did === undefined ? "" : `  did: ${turn.did}`}`,
                )
                .join(
                  "\n",
                )}${chat.hidden > 0 ? `\n  (${chat.hidden} more ${chat.hidden === 1 ? "turn" : "turns"})` : ""}`,
          )
          .join(
            "\n\n",
          )}${omitted > 0 ? `\n\n${omitted} more; --limit lists more.` : ""}\n\n${THIS_CHAT_LEFT_OUT}`,
});

export const chatsRename = defineCapability({
  input: z.object({
    id: z.string({ error: `rename: which chat? ${NAME} list names them.` }),
    title: z
      .string({ error: "rename: a title is required." })
      .trim()
      .min(1, "rename: a title is required."),
  }),
  name: "chats.rename",
  output: Outcomes,
  render: renderOutcomes,
  run: ({ id, title }, { services }) =>
    eachChat(services.workspace, [id], async (chat) => {
      const before = await chatRecordTitle(chat.id);
      const after = cappedTitle(title);
      if (before === undefined || !(await renameChat(chat.id, title))) {
        throw new Error(`rename: ${id} could not be renamed.`);
      }
      recordChatChange({
        after,
        before,
        chat: chat.id,
        field: "title",
      });
      return `Renamed ${id}: ${after}`;
    }),
  summary: "Name a chat, in a few words that say what it is about.",
  surfaces: {
    cli: {
      help: "",
      positional: ["id", "title"],
      rest: true,
      words: ["chats", "rename"],
    },
  },
  text: outcomesText,
  where: CHATS,
});

/** The chats a command's words name: their ids, or with `--all` every chat it would change. */
async function namedOf(
  {
    all = false,
    ids: named,
    workspace,
  }: { all?: boolean; ids: readonly string[]; workspace: Workspace },
  changes: (chat: Chat) => boolean,
): Promise<readonly string[]> {
  if (all) {
    if (named.length > 0) {
      throw new Error("--all takes every chat, so give no ids with it.");
    }
    return (await listChats(workspace)).filter(changes).map((chat) => chat.id);
  }
  if (named.length === 0) {
    throw new Error(WHICH_CHATS);
  }
  return named;
}

/** A command that sets one yes-or-no mark on each chat named. */
function markCapability({
  all,
  already,
  did,
  field,
  mark,
  notThisChat,
  summary,
  to,
  word,
}: {
  /** What `--all` takes in place of ids, for a mark set on every chat at once. */
  all?: string;
  /** What a chat with nothing to change is said to be: "already archived". */
  already: string;
  /** What a line says was done: "Archived". */
  did: string;
  field: "archived" | "starred" | "unread";
  /** Whether the mark was set, or what else setting it did, said after the line. */
  mark: (
    chatId: ChatId,
    services: WorkspaceServices,
  ) => Promise<boolean | { also: readonly string[] }>;
  /** Why the chat running the command is left as it is, where marking it would end the turn marking it. */
  notThisChat?: string;
  summary: string;
  to: boolean;
  word: string;
}) {
  return defineCapability({
    input:
      all === undefined
        ? z.object({ ids })
        : z.object({
            all: z.boolean().default(false).describe(all),
            ids: z.array(z.string()).default([]),
          }),
    name: `chats.${word.replace("-", "_")}`,
    output: Outcomes,
    render: renderOutcomes,
    run: async (input, ctx) =>
      eachChat(
        ctx.services.workspace,
        await namedOf(
          { ...input, workspace: ctx.services.workspace },
          (chat) => chat[field] !== to,
        ),
        async (chat) => {
          if (notThisChat !== undefined && chat.id === ctx.chatId) {
            return { couldNot: `${word}: ${chat.id} ${notThisChat}` };
          }
          if (chat[field] === to) {
            return `${chat.id} was ${already}: ${chat.title}`;
          }
          const marked = await mark(chat.id, ctx.services);
          if (!marked) {
            return { couldNot: `${word}: ${chat.id} could not be changed.` };
          }
          recordChatChange({ after: to, before: !to, chat: chat.id, field });
          const also =
            marked === true || marked.also.length === 0
              ? ""
              : ` (${marked.also.join(", ")})`;
          return `${did} ${chat.id}: ${chat.title}${also}`;
        },
      ),
    summary,
    surfaces: {
      cli: { help: "", positional: ["ids"], words: ["chats", word] },
    },
    text: outcomesText,
    where: CHATS,
  });
}

/** What archiving a chat stopped and closed, each only when it did. */
function archivedAlso({
  archived,
  asksClosed,
  stoppedWork,
  tabsClosed,
}: ArchivedChat) {
  return (
    archived && {
      also: [
        ...(stoppedWork ? ["its turn and tasks stopped"] : []),
        ...(asksClosed === 1 ? ["its open question closed"] : []),
        ...(asksClosed > 1 ? [`its ${asksClosed} open questions closed`] : []),
        ...(tabsClosed === 1 ? ["1 tab closed"] : []),
        ...(tabsClosed > 1 ? [`${tabsClosed} tabs closed`] : []),
      ],
    }
  );
}

export const chatsArchive = markCapability({
  already: "already archived",
  did: "Archived",
  field: "archived",
  mark: async (chatId, services) =>
    archivedAlso(await archiveChatAndTabs(chatId, services)),
  notThisChat:
    "is this chat, which archiving would stop mid-turn; the user archives it.",
  summary:
    "Put chats away, as the user's own Archive does: out of the inbox, still there to find, and stopped where working or waiting on the user.",
  to: true,
  word: "archive",
});

export const chatsUnarchive = markCapability({
  already: "not archived",
  did: "Unarchived",
  field: "archived",
  mark: unarchiveChat,
  summary: "Bring chats back into the inbox.",
  to: false,
  word: "unarchive",
});

export const chatsStar = markCapability({
  already: "already starred",
  did: "Starred",
  field: "starred",
  mark: (chatId) => setChatStarred(chatId, true),
  summary: "Star chats, the user's own mark, for ones they asked to star.",
  to: true,
  word: "star",
});

export const chatsUnstar = markCapability({
  already: "not starred",
  did: "Unstarred",
  field: "starred",
  mark: (chatId) => setChatStarred(chatId, false),
  summary: "Take the star off chats.",
  to: false,
  word: "unstar",
});

export const chatsMarkRead = markCapability({
  all: "every unread chat",
  already: "already read",
  did: "Marked as read",
  field: "unread",
  mark: markChatRead,
  summary: "Mark chats as read, by id, or every unread chat with --all.",
  to: false,
  word: "mark-read",
});

export const chatsMarkUnread = markCapability({
  already: "already unread",
  did: "Marked as unread",
  field: "unread",
  mark: (chatId) => markChatUnread(chatId, { byUser: true }),
  summary:
    "Mark chats as unread, as the user's own Mark as Unread does: it holds until they come back to the chat.",
  to: true,
  word: "mark-unread",
});

/** How long `stop` waits to see the chats it stopped come to rest. */
const STOP_CONFIRM_MS = 3000;
const STOP_POLL_MS = 100;

export const chatsStop = defineCapability({
  input: z.object({ ids }),
  name: "chats.stop",
  output: Outcomes,
  render: renderOutcomes,
  async run({ ids: named }, ctx) {
    const stopped: ChatId[] = [];
    const outcomes = await eachChat(
      ctx.services.workspace,
      named,
      async (chat) => {
        if (chat.id === ctx.chatId) {
          return {
            couldNot: `stop: ${chat.id} is this chat; ending your turn ends it, and \`${TASK_COMMAND.name} stop\` a task of yours.`,
          };
        }
        if (
          !chat.working &&
          !(await hasSomethingToStop(ctx.services.workspace, chat.id))
        ) {
          return `${chat.id} was not working or waiting on the user: ${chat.title}`;
        }
        await stopChat(chat.id, {
          services: ctx.services,
        });
        stopped.push(chat.id);
        return `Stopped ${chat.id}: ${chat.title}`;
      },
    );
    // So a list read right after shows them as they are.
    const until =
      Date.now() + Math.min(STOP_CONFIRM_MS, ctx.remainingYieldMs() / 2);
    for (const id of stopped) {
      while (
        (await chatIsWorking(ctx.services.workspace, id)) &&
        Date.now() < until
      ) {
        await sleep(STOP_POLL_MS);
      }
    }
    return outcomes;
  },
  summary:
    "Stop chats that are working or waiting on the user, only ones the user asked to stop, as their own Stop does: the chat's turn and its tasks end where they are, what waits on the user closes, and what they did stays.",
  surfaces: {
    cli: { help: "", positional: ["ids"], words: ["chats", "stop"] },
  },
  text: outcomesText,
  where: CHATS,
});

/**
 * The projects of the wells each chat's tab groups sit in, by the chat, as
 * the windows list them now; none where no window is there to ask.
 */
async function wellsOfChats(
  ctx: CapabilityContext,
): Promise<(chat: ChatId) => string[]> {
  const listed = await readTabs({
    action: { kind: "list" },
    askedBy: ctx.chatId,
    group: ctx.chatId,
    tabHost: ctx.services.tabHost,
  }).catch(() => undefined);
  const windows =
    listed === undefined || "refused" in listed ? [] : listed.answer.windows;
  const groups = (windows ?? []).flatMap((window) => window.groups);
  return (chat) => {
    const address = chatAddressOf(chat);
    return groups.flatMap((group) =>
      group.project !== undefined &&
      group.sides.some(({ tabs }) =>
        tabs.some((tab) => tab.address === address),
      )
        ? [group.project]
        : [],
    );
  };
}

export const chatsProject = defineCapability({
  input: z.object({
    ids,
    project: z.string({
      error: `project: which project, or "${NO_PROJECT}"? ${PROJECTS_COMMAND.name} names them.`,
    }),
  }),
  name: "chats.project",
  output: Outcomes,
  render: renderOutcomes,
  async run({ ids: named, project }, ctx) {
    const projects = await projectsInUse();
    const found =
      project === NO_PROJECT ? undefined : projectNamed(projects, project);
    if (project !== NO_PROJECT && !found) {
      throw new Error(
        `project: no project named "${project}", so nothing was filed. ${namedProjects(projects)}`,
      );
    }
    const after = found?.id ?? null;
    // Asked once, by the first chat that moves.
    let wells: ReturnType<typeof wellsOfChats> | undefined;
    const listed = await listProjects();
    const readAs = (id: string) =>
      listed.find((each) => each.id === id)?.aliasOf ?? id;
    return eachChat(ctx.services.workspace, named, async (chat) => {
      const before = chat.project ?? null;
      const where = found ? `under ${found.name}` : "under no project";
      if (before === after) {
        return `${chat.id} was already ${where}: ${chat.title}`;
      }
      // Before the chat is filed, so its tab group never shows the offer to
      // move it to the group's well, out of the project asked for here.
      wells ??= wellsOfChats(ctx);
      const turnedDown = offerFilingTurnsDown({
        filedUnder: after,
        readAs,
        wells: (await wells)(chat.id),
      });
      if (turnedDown !== undefined) {
        await writeDismissals({
          [projectOfferKey(chat.id)]: { about: turnedDown, at: Date.now() },
        });
      }
      if (!(await setChatProject(chat.id, after))) {
        return { couldNot: `project: ${chat.id} could not be filed.` };
      }
      recordChatChange({ after, before, chat: chat.id, field: "project" });
      const filed = `Filed ${chat.id} ${where}: ${chat.title}`;
      return found && chat.id === ctx.chatId
        ? `${filed}\n${filedHere(
            found,
            reachedProjectFolders(
              await folderReach(chat.id),
              (await listProjects()).find((entry) => entry.id === found.id)
                ?.folders ?? [],
            ),
            await filedProjectFolder(chat.id),
          )}`
        : filed;
    });
  },
  summary: `File chats under a project that exists, or under "${NO_PROJECT}".`,
  surfaces: {
    cli: {
      help: "",
      positional: ["project", "ids"],
      words: ["chats", "project"],
    },
  },
  text: outcomesText,
  where: CHATS,
});
