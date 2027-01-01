import { type PlatformRefusal } from "@instrument-org/ai-gateway";

import { type ChatId } from "../schemas/chat-id";
import { type Ask } from "../schemas/chat-state";
import { type Stopper } from "../schemas/stop-notice";
import { type StoreId } from "../schemas/store-id";
import { type Chat } from "./chat/chats";
import { type SentFromDraft } from "./drafts/send-from-folder";
import { type RunRefusal } from "./schedule/run-verdict";

/** Something that happened in the workspace, as the app is told of it (`followAgent`). */
export type AgentNews =
  /** A turn or a search our platform refused for the account. */
  | { refusal: PlatformRefusal; type: "requestRefused" }
  /**
   * A chat came to rest (`chat.settled`). Told with what a notification of
   * it says, read as it settled, so the app asks nothing more of it; a chat
   * the person's own Stop settled is no news to them, and has none of that.
   */
  | {
      /** The cards the chat waits on the person for, oldest first. */
      asks: Ask[];
      /** Whether the person's phone asked for its turn. */
      askedByPhone: boolean;
      /** Who stopped the turn that ended last, when a stop ended it. */
      by?: Stopper;
      chatId: ChatId;
      /** What its last turn ended on (`latestTurnText`); absent when it only acted. */
      lastWords?: string;
      /** Whether the turn was a scheduled run's. */
      scheduledRun: boolean;
      status?: Chat["status"];
      title?: string;
      type: "chatSettled";
    }
  /**
   * A message the person sent was written, before the turn it starts: with
   * the draft it was sent from, and the addresses in its words with no words
   * of their own. Told again of a draft whose turn is not over each time the
   * app starts to listen.
   */
  | {
      chatId: ChatId;
      /** `carried` is what of the draft's folder the message took, where that is known. */
      draft?: { carried?: SentFromDraft; id: string };
      links: string[];
      messageId: StoreId.Message;
      type: "messageWritten";
    }
  /** A draft claimed for a message that will not be sent, or whose message is no longer in its chat, is the person's again. */
  | { chatId: ChatId; draft: string; type: "messageTakenBack" }
  /** A project's folder was renamed with the project, so what the app keeps by path follows it. */
  | { from: string; to: string; type: "projectFolderMoved" }
  /**
   * A scheduled run ended on the person: `stalled` after every nudge, or at
   * once where its model request was refused (`refusal`), `notStarted` where a
   * turn of it could not start, or `waiting` on them.
   */
  | {
      chatId: ChatId;
      ended: "notStarted" | "stalled" | "waiting";
      refusal?: RunRefusal;
      type: "scheduledRunEnded";
    }
  /** The computer that runs a chat's schedule missed a run while it was asleep or closed, and the person is using this one. */
  | {
      away: "asleep" | "closed";
      chatId: ChatId;
      /** That computer's name. */
      computer: string;
      type: "scheduledRunMissed";
    }
  /**
   * A card one of a chat's tasks put up while the chat still works, which
   * the chat's settling would not tell of until every other task is done. A
   * card the chat's own session asked for ends its turn, and the chat's
   * settling tells of it.
   */
  | { ask: Ask; chatId: ChatId; title?: string; type: "taskAsked" }
  /**
   * The turn of a chat's own session was cut off as an earlier run of the
   * host process ended, since the app launched. Told in each run that finds
   * it: a later one finds a message still unanswered behind the reply.
   */
  | {
      /** Whether the person's phone asked for the turn. */
      askedByPhone: boolean;
      /** When the turn was last seen to go on, before that end. */
      at: Date;
      chatId: ChatId;
      /** Whether the turn was a scheduled run's. */
      scheduledRun: boolean;
      title: string;
      type: "turnCutOff";
    }
  /**
   * A session's turn ended, here or on the computer it was asked of: with
   * the drafts whose messages it was the turn of, which are done with, and
   * the addresses with no words of their own in its replies.
   */
  | {
      chatId: ChatId;
      draftsAnswered: string[];
      links: string[];
      type: "turnEnded";
    };

const listeners = new Set<(news: AgentNews) => void>();
/** The news kept for the app to start listening (`tellAppOnceListening`). */
const kept: AgentNews[] = [];

/** Tells the app of `news`; nothing hears it while the app is not listening. */
export function tellApp(news: AgentNews): void {
  for (const listener of listeners) {
    listener(news);
  }
}

/** Tells the app of `news`, now or as it next starts to listen. */
export function tellAppOnceListening(news: AgentNews): void {
  if (isAppListening()) {
    tellApp(news);
  } else {
    kept.push(news);
  }
}

/** Whether the app is listening, for news that takes reading to tell. */
export function isAppListening(): boolean {
  return listeners.size > 0;
}

/** Calls `listener` with each piece of news as it is told; answers the way to stop. */
export function onAgentNews(listener: (news: AgentNews) => void): () => void {
  listeners.add(listener);
  for (const news of kept.splice(0)) {
    listener(news);
  }
  return () => {
    listeners.delete(listener);
  };
}
