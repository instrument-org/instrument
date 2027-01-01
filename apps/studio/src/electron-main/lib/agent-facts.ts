import {
  type ChatAtWork,
  isUpdateMemoriesChat,
} from "@instrument-org/workspace/chats";
import {
  type BrowserTargetId,
  type ChatId,
} from "@instrument-org/workspace/schemas";
import { type AgentFacts } from "@instrument-org/workspace/workspace-host-protocol";

import { lastAgentWork } from "../browser-view/agent-work";

/*
 * How the workspace stands, as it last told main (`AgentFacts`), for what
 * answers at once and never asks the host: `follow-agent.ts` keeps it, and
 * this file imports nothing that asks.
 */

/** The facts, with what the workspace has not read yet as it was last known. */
export interface KnownFacts {
  atWork: { chats: ChatAtWork[]; pages: BrowserTargetId[] };
  /** Absent until the workspace first says; kept as last told while it is down. */
  connections?: AgentFacts["connections"];
  schedules: AgentFacts["schedules"];
}

const NONE_YET: KnownFacts = {
  atWork: { chats: [], pages: [] },
  schedules: {
    any: "not read",
    here: "not read",
    underWay: [],
    waiting: "not read",
  },
};

let known = NONE_YET;

let firstTold: () => void = () => undefined;
const told = new Promise<void>((resolve) => {
  firstTold = resolve;
});

/** Keeps what the workspace says of how it stands, and answers what is known now. */
export function takeAgentFacts({
  atWork,
  connections,
  schedules,
}: AgentFacts): KnownFacts {
  known = {
    atWork: {
      chats: atWork.chats === "not read" ? known.atWork.chats : atWork.chats,
      pages: atWork.pages,
    },
    connections,
    schedules: {
      any: schedules.any === "not read" ? known.schedules.any : schedules.any,
      here:
        schedules.here === "not read" ? known.schedules.here : schedules.here,
      underWay: schedules.underWay,
      waiting:
        schedules.waiting === "not read"
          ? known.schedules.waiting
          : schedules.waiting,
    },
  };
  firstTold();
  return known;
}

/** The connections the workspace keeps, as it last told of them; undefined before it first does. */
export function hostConnections(): KnownFacts["connections"] {
  return known.connections;
}

/** Settles once the workspace has first told its connections. */
export function hostConnectionsTold(): Promise<void> {
  return told;
}

/**
 * A run of the host process ended, and what was at work in it with it:
 * answers how the workspace stood as it did. A stream that ends in a run
 * still up leaves what is known as it was, since a crash can close the
 * run's ports before its end is told.
 */
export function endAgentWork(): KnownFacts {
  const was = known;
  known = {
    ...was,
    atWork: NONE_YET.atWork,
    schedules: { ...was.schedules, underWay: [] },
  };
  return was;
}

/** How many chats the workspace last said were at work; none while no run of the host process is up. */
export function chatsAtWorkCount(): number {
  return known.atWork.chats.length;
}

/**
 * How many scheduled chats' runs have come on this computer and wait to
 * start, but for the app's own Update memories, which nobody waits on.
 */
export function chatsWaitingToRunCount(): number {
  const { waiting } = known.schedules;
  return waiting === "not read"
    ? 0
    : waiting.filter((chatId) => !isUpdateMemoriesChat(chatId)).length;
}

/** Whether a scheduled run of the chat is under way on this computer. */
export function isScheduledRunUnderWay(chatId: ChatId): boolean {
  return known.schedules.underWay.some((run) => run.chatId === chatId);
}

/**
 * How long after an agent's command a page counts as worked in before the
 * workspace has said so: the command and the facts come over ports of their
 * own, so what the command sets off (a dialog its click opens) can come
 * first.
 */
const FACTS_ON_THEIR_WAY_MS = 1000;

/** Whether an agent with a turn running now is at work in a page. */
export function isAgentAtWorkIn(targetId: BrowserTargetId): boolean {
  return (
    known.atWork.pages.includes(targetId) ||
    Date.now() - (lastAgentWork(targetId) ?? 0) < FACTS_ON_THEIR_WAY_MS
  );
}
