import { type ChatId } from "../schemas/chat-id";
import { type BrowserTargetId } from "../types";
import { waitsLongOffline } from "./chat/activity";
import { type Chat } from "./chat/chats";
import { type ChatAtWork, chatsAtWorkOf } from "./chat/chats-at-work";
import { pagesWorkedIn } from "./chat/driven-tabs";
import { liveChatListAsRead } from "./chat/live-chat-list";
import {
  type ConnectionFacts,
  connectionFacts,
} from "./model-access/connection-facts";
import { report } from "./reporter";
import {
  hasScheduledChat,
  nextPausedTime,
} from "./schedule/has-scheduled-chats";
import { scheduledRunsWaiting } from "./schedule/run-schedules";
import { runsUnderWay } from "./schedule/runs-under-way";
import { type RunUnderWay } from "./schedule/scheduler";
import { type Workspace } from "./workspace";
import { workspacePlaces } from "./workspace-places";

/**
 * How the workspace stands, for what the app does around it. "not read"
 * until the chats have been, which is after the app starts to listen: what
 * it knew before stands until then.
 */
export interface AgentFacts {
  atWork: {
    /** The chats at work (`chatsAtWorkOf`), which hold the computer awake and whose turns a crash cuts off. */
    chats: "not read" | ChatAtWork[];
    /** The pages an agent with a turn running has worked in (`pagesWorkedIn`). */
    pages: BrowserTargetId[];
  };
  connections: ConnectionFacts;
  schedules: {
    /**
     * Whether the workspace has a scheduled chat, paused ones included. None
     * is said only once every chat has been read, since one still being read
     * may be the scheduled one.
     */
    any: "not read" | boolean;
    /** Whether any of them is this computer's to run, said as `any` is. */
    here: "not read" | boolean;
    /** The scheduled runs under way on this computer. */
    underWay: RunUnderWay[];
    /** The chats whose run has come on this computer and not begun; not read until the scheduler has started. */
    waiting: "not read" | ChatId[];
  };
}

/** What the facts say of the chats, as the chat list was last read. */
export interface ChatFacts {
  any: AgentFacts["schedules"]["any"];
  chats: AgentFacts["atWork"]["chats"];
  here: AgentFacts["schedules"]["here"];
}

/** What the facts say of the chats before the list has been read. */
export const CHATS_NOT_READ: ChatFacts = {
  any: "not read",
  chats: "not read",
  here: "not read",
};

/** The facts as they stand now, with `read` of the chats: everything else is in memory. */
export function agentFacts(workspace: Workspace, read: ChatFacts): AgentFacts {
  return {
    atWork: {
      chats:
        read.chats === "not read"
          ? "not read"
          : read.chats.map((chat) =>
              waitsLongOffline(workspace, chat.id)
                ? { ...chat, offline: true }
                : chat,
            ),
      pages: pagesWorkedIn(workspace),
    },
    connections: connectionFacts(),
    schedules: {
      any: read.any,
      here: read.here,
      underWay: runsUnderWay(),
      waiting: scheduledRunsWaiting(),
    },
  };
}

/** How long the chat list waits to be followed again after it failed, twice as long each time. */
const FOLLOW_AGAIN_FIRST_MS = 1000;
const FOLLOW_AGAIN_MOST_MS = 30_000;

/** The longest wait for a paused chat's run time to pass, since a timer stops while the computer sleeps. */
const PAUSED_TIME_MOST_MS = 60 * 60 * 1000;

/**
 * Follows the chat list for what the facts say of it, handing `each` what it
 * comes to at every change, until `signal` aborts, and again as a paused
 * chat's run time passes. A list that fails is reported and followed again.
 */
export async function followChatFacts(
  workspace: Workspace,
  each: (facts: ChatFacts) => void,
  signal: AbortSignal,
): Promise<void> {
  let facts = CHATS_NOT_READ;
  let pause = FOLLOW_AGAIN_FIRST_MS;
  let recount: NodeJS.Timeout | undefined;
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(recount);
    },
    { once: true },
  );
  const count = ({ allRead, chats }: { allRead: boolean; chats: Chat[] }) => {
    const { any, here } = hasScheduledChat(chats, workspacePlaces().deviceId);
    facts = {
      any: any || allRead ? any : facts.any,
      chats: chatsAtWorkOf(chats),
      here: here || allRead ? here : facts.here,
    };
    each(facts);
    clearTimeout(recount);
    const next = nextPausedTime(chats);
    if (next !== undefined) {
      recount = setTimeout(
        () => {
          count({ allRead, chats });
        },
        Math.min(next - Date.now() + 1, PAUSED_TIME_MOST_MS),
      ).unref();
    }
  };
  while (!signal.aborted) {
    try {
      for await (const read of liveChatListAsRead(workspace, signal)) {
        count(read);
        pause = FOLLOW_AGAIN_FIRST_MS;
      }
      return;
    } catch (error) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- aborts while the list is awaited
      if (signal.aborted) {
        return;
      }
      report(error);
    }
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, pause);
      signal.addEventListener("abort", done, { once: true });
    });
    pause = Math.min(pause * 2, FOLLOW_AGAIN_MOST_MS);
  }
}
