import {
  type AgentFacts,
  type AgentNews,
  type HostClient,
} from "@instrument-org/workspace/workspace-host-protocol";

import { endAgentWork, type KnownFacts, takeAgentFacts } from "./agent-facts";
import { captureServerException } from "./capture-server-exception";
import { createScopedLogger } from "./electron-logger";
import { followHost } from "./follow-host";
import { type HostRunEnd, onHostEnd } from "./workspace-host-runs";

const log = createScopedLogger("followAgent");

/**
 * One reader of what the workspace tells main (`internal.events.agent`).
 * What one throws is reported as its own, and none of the others hears
 * less, or later, for it.
 */
export interface AgentReader {
  /** A run of the host process ended: how the workspace stood as it did. */
  ended?: (was: KnownFacts, end: HostRunEnd) => void;
  /** How the workspace stands, each time it says so. */
  facts?: (facts: KnownFacts) => void;
  /** Something that happened, one at a time and in order: the next waits for this. */
  news?: (news: AgentNews) => Promise<void> | void;
  /**
   * The stream opened, on a new run of the host process or again on one
   * still up: what happened while none was open was told to no one.
   */
  opened?: (host: HostClient) => void;
  /** Who reads, for the log. */
  what: string;
}

function failed(what: string, error: unknown): void {
  log.error(`What the agent told ${what} failed`, error);
  captureServerException(error);
}

/**
 * Follows what the workspace tells main, in the one stream of it, for each
 * of `readers`: the facts, kept for what reads them at once
 * (`agent-facts.ts`), and the news, each reader taking its own in order
 * with a line of its own, so one that is slow or fails holds up no other.
 *
 * As a run of the host process ends, each reader hears how things stood
 * before main counts nothing as at work.
 */
export function followAgent(readers: readonly AgentReader[]): void {
  const tell = (
    reader: AgentReader,
    say: (reader: AgentReader) => void,
  ): void => {
    try {
      say(reader);
    } catch (error) {
      failed(reader.what, error);
    }
  };
  const lines = readers.map((reader) => ({
    last: Promise.resolve(),
    reader,
  }));
  const takeFacts = (facts: AgentFacts) => {
    const known = takeAgentFacts(facts);
    for (const reader of readers) {
      tell(reader, ({ facts: hear }) => hear?.(known));
    }
  };
  const takeNews = (news: AgentNews) => {
    for (const line of lines) {
      const { reader } = line;
      line.last = line.last
        .then(() => reader.news?.(news))
        .catch((error: unknown) => {
          failed(reader.what, error);
        });
    }
  };
  /** Whether the run the stream opened on has ended, whose last facts may still be on their way here. */
  let isRunOver = false;
  onHostEnd((end) => {
    isRunOver = true;
    const was = endAgentWork();
    for (const reader of readers) {
      tell(reader, ({ ended }) => ended?.(was, end));
    }
  });
  followHost(
    (host, signal) => host.internal.events.agent(undefined, { signal }),
    {
      each: (word) => {
        if (word.type === "news") {
          takeNews(word.news);
        } else if (!isRunOver) {
          takeFacts(word.facts);
        }
      },
      opened: (host) => {
        isRunOver = false;
        for (const reader of readers) {
          tell(reader, ({ opened }) => opened?.(host));
        }
      },
      what: "what the workspace tells the app",
    },
  );
}
