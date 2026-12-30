import { AsyncIteratorClass } from "@orpc/server";
import { isEqual } from "radashi";

import { publisher } from "../rpc/publisher";
import {
  type AgentFacts,
  agentFacts,
  CHATS_NOT_READ,
  followChatFacts,
} from "./agent-facts";
import { type AgentNews, onAgentNews } from "./agent-news";
import { onConnectionWaitChange } from "./connection-wait";
import { tellDraftsWritten } from "./drafts/under-way";
import { onRunsUnderWayChange } from "./schedule/runs-under-way";
import { onTabActsChange } from "./tab-activity";
import { type Workspace } from "./workspace";

/** One thing the workspace tells the app: how it stands, whole, or something that happened. */
export type AgentWord =
  | { facts: AgentFacts; type: "facts" }
  | { news: AgentNews; type: "news" };

/**
 * What the workspace tells the app, in one stream: the facts first
 * (`AgentFacts`), whole, and whole again whenever they differ, and the news
 * (`AgentNews`) in the order it happened, from this call on. News is kept
 * until it is taken, however slow the reader. It opens with the turns found
 * cut off while nothing was listening (`tellAppOnceListening`) and with each
 * draft whose message is written and whose turn is not over, which was told
 * to no one then. Ends once `signal` aborts or the iterator is
 * returned.
 */
export function followAgent(
  workspace: Workspace,
  signal: AbortSignal | undefined,
) {
  const news: AgentNews[] = [];
  let read = CHATS_NOT_READ;
  let sent: AgentFacts | undefined;
  let factsMoved = true;
  let wake: (() => void) | undefined;
  const notify = () => {
    const resume = wake;
    wake = undefined;
    resume?.();
  };
  const moved = () => {
    factsMoved = true;
    notify();
  };
  const reading = new AbortController();
  const stops = [
    onAgentNews((told) => {
      news.push(told);
      notify();
    }),
    onTabActsChange(moved),
    onRunsUnderWayChange(moved),
    onConnectionWaitChange(moved),
    publisher.subscribe("connections.changed", moved),
    publisher.subscribe("defaultModel.changed", moved),
    publisher.subscribe("record.changed", ({ kind }) => {
      if (kind === "agent") {
        moved();
      }
    }),
  ];
  tellDraftsWritten();
  void followChatFacts(
    workspace,
    (facts) => {
      read = facts;
      moved();
    },
    reading.signal,
  );

  let closed = false;
  const close = () => {
    if (closed) {
      return;
    }
    closed = true;
    reading.abort();
    for (const stop of stops) {
      stop();
    }
    signal?.removeEventListener("abort", close);
    notify();
  };
  // An abort listener on an already-aborted signal never fires.
  if (signal?.aborted) {
    close();
  } else {
    signal?.addEventListener("abort", close, { once: true });
  }

  return new AsyncIteratorClass<AgentWord, void>(
    async () => {
      while (!closed) {
        if (factsMoved) {
          factsMoved = false;
          const facts = agentFacts(workspace, read);
          if (!isEqual(facts, sent)) {
            sent = facts;
            return { done: false, value: { facts, type: "facts" } };
          }
        }
        const told = news.shift();
        if (told !== undefined) {
          return { done: false, value: { news: told, type: "news" } };
        }
        // Set synchronously, so nothing lands between the checks and the wait.
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
      return { done: true, value: undefined };
    },
    () => {
      close();
      return Promise.resolve();
    },
  );
}
