import { rpcClient } from "@/client/rpc/client";
import {
  applyFeedEvent,
  applyOlder,
  lastPageOf,
  type ChatId,
  type StoreId,
  type TranscriptFeed,
  type TranscriptMessage,
} from "@instrument-org/workspace/client";
import {
  hashKey,
  type QueryClient,
  queryOptions,
  skipToken,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { turnsReadIn } from "./kept-transcripts";

interface FeedInput {
  id: ChatId;
  sessionId: StoreId.Session;
}

/**
 * A session's transcript, kept current by `message.live.feed`: the first event
 * is its end and each after it only what moved, merged into what the query
 * holds, so the messages that did not move keep their objects. Nothing is
 * read without a session.
 */
export function transcriptFeedOptions(input: FeedInput | undefined) {
  const queryKey = ["transcript-feed", input?.id, input?.sessionId] as const;
  return queryOptions({
    queryFn:
      input === undefined
        ? skipToken
        : async ({ client, signal }): Promise<TranscriptFeed> => {
            const events = await rpcClient.workspace.message.live.feed.call(
              { ...input, through: turnsReadIn(input.sessionId) },
              {
                signal,
              },
            );
            let feed: TranscriptFeed | undefined;
            for await (const event of events) {
              if (signal.aborted) {
                throw signal.reason;
              }
              // From what the query holds, which has the older turns asked for since.
              const held = client.getQueryData<TranscriptFeed>(queryKey);
              // A reset after this call's first event goes on from what the
              // reader holds: the stream called again on the host's next run,
              // or the session read whole after a read that failed.
              feed = applyFeedEvent(held, event, {
                keepAbove: feed !== undefined,
              });
              if (
                event.kind === "reset" &&
                feed.messages[0]?.id !== held?.messages[0]?.id
              ) {
                // A page asked for before this holds a place it no longer has.
                olderPages.get(client)?.delete(hashKey(queryKey));
              }
              client.setQueryData(queryKey, feed);
            }
            if (!feed) {
              throw new Error(
                "The transcript’s feed closed before it sent anything.",
              );
            }
            return feed;
          },
    queryKey,
    retry: 1,
  });
}

/** Reads a chat's transcripts anew, each of its sessions' that is on screen. */
export function refetchTranscripts(client: QueryClient, chat: ChatId) {
  return client.refetchQueries({
    queryKey: ["transcript-feed", chat],
    type: "active",
  });
}

/** The request out for the page above what each feed holds, by its query's key. */
const olderPages = new WeakMap<QueryClient, Map<string, Promise<void>>>();

/**
 * Puts the page before what the query holds above it. A feed has one such
 * request out at a time, and everyone asking while it is out waits on it, so
 * no page is asked for twice. Nothing is asked when no turns are above. The
 * page goes in only while the query's first message is still the one it was
 * asked before, so one that arrives after the feed started over adds nothing.
 */
function olderPage(client: QueryClient, input: FeedInput): Promise<void> {
  const { queryKey } = transcriptFeedOptions(input);
  const key = hashKey(queryKey);
  const pages = olderPages.get(client) ?? new Map<string, Promise<void>>();
  olderPages.set(client, pages);
  const out = pages.get(key);
  if (out) {
    return out;
  }
  const held = client.getQueryData(queryKey);
  const before = held?.messages[0]?.id;
  if (!held?.hasOlder || before === undefined) {
    return Promise.resolve();
  }
  const page = rpcClient.workspace.message.older
    .call({ ...input, before })
    .then((older) => {
      client.setQueryData(queryKey, (current) =>
        current?.messages[0]?.id === before
          ? applyOlder(current, older)
          : current,
      );
    })
    .finally(() => {
      if (pages.get(key) === page) {
        pages.delete(key);
      }
    });
  pages.set(key, page);
  return page;
}

/** A session's transcript, and asking for the turns above what it holds. */
export function useTranscriptFeed(
  input: FeedInput,
  { enabled = true }: { enabled?: boolean } = {},
) {
  const options = transcriptFeedOptions(input);
  const query = useQuery({ ...options, enabled });
  const client = useQueryClient();
  // How many of this hook's loads are waiting on a page, so the flag stays up
  // until the last of them ends.
  const [olderLoads, setOlderLoads] = useState(0);
  const isLoadingOlder = olderLoads > 0;
  const whileLoadingOlder = <T>(load: Promise<T>): Promise<T> => {
    setOlderLoads((count) => count + 1);
    // A promise's `finally` rather than a `try` one, which the React
    // Compiler does not lower yet.
    return load.finally(() => {
      setOlderLoads((count) => count - 1);
    });
  };
  const first = query.data?.messages[0]?.id;
  const loadOlder = () => {
    if (isLoadingOlder || first === undefined || !query.data?.hasOlder) {
      return;
    }
    void whileLoadingOlder(olderPage(client, input));
  };
  /**
   * Asks for pages before what the query holds until it holds `id`, or there
   * are none left; says whether it holds it then.
   */
  const loadOlderUntil = (
    isWanted: (message: TranscriptMessage) => boolean,
  ): Promise<TranscriptMessage | undefined> => {
    const held = () => client.getQueryData<TranscriptFeed>(options.queryKey);
    const wanted = () => held()?.messages.find(isWanted);
    const loadUntil = async () => {
      while (
        !wanted() &&
        held()?.hasOlder &&
        held()?.messages[0] !== undefined
      ) {
        await olderPage(client, input);
      }
      return wanted();
    };
    return whileLoadingOlder(loadUntil());
  };
  const loadOlderThrough = async (id: StoreId.Message): Promise<boolean> =>
    (await loadOlderUntil((message) => message.id === id)) !== undefined;
  /** Loads back to the message a part is in, and answers its id. */
  const loadOlderToPart = async (
    id: StoreId.Part,
  ): Promise<StoreId.Message | undefined> =>
    (
      await loadOlderUntil(({ parts }) =>
        parts.some((part) => part.metadata.id === id),
      )
    )?.id;
  const { id: chatId, sessionId } = input;
  useEffect(
    () => () => {
      // Once nothing shows the feed, it keeps only the page it opens on, and
      // the turns above that back to where a reader left it. Coming back
      // draws what the query holds before the feed's first event replaces it:
      // every page read above while scrolling back, laid out whole before any
      // of it is boxed (8.6 s for a 300-turn chat on a Windows PC). What is
      // kept for a reader's place comes back as boxes (`KeptRows`).
      queueMicrotask(() => {
        const { queryKey } = transcriptFeedOptions({ id: chatId, sessionId });
        const cached = client.getQueryCache().find({ exact: true, queryKey });
        if (cached?.getObserversCount() === 0) {
          client.setQueryData(
            queryKey,
            (feed) =>
              feed && lastPageOf(feed, sessionId, turnsReadIn(sessionId)),
          );
        }
      });
    },
    [chatId, client, sessionId],
  );
  return {
    ...query,
    isLoadingOlder,
    loadOlder,
    loadOlderThrough,
    loadOlderToPart,
  };
}
