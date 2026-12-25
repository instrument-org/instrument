import { untilAborted } from "@/client/lib/keep-listening";
import { rpcClient } from "@/client/rpc/client";
import { WorkspaceStoppedError } from "@/client/rpc/host-link";
import { type ChatId, type ListedAt } from "@instrument-org/workspace/client";
import { type QueryClient, queryOptions } from "@tanstack/react-query";

import {
  addPaint,
  type ChatListState,
  type ChatRowChange,
  dropPaint,
  emptyChatListState,
  landPaint,
  shareChatList,
  shownChats,
  takeChatListEvent,
} from "./chat-list-fold";
import { type Chat, railMarkOf } from "./chats";

/** What each window holds of the list, by the window's query client. */
const states = new WeakMap<QueryClient, ChatListState>();

function stateOf(client: QueryClient): ChatListState {
  let state = states.get(client);
  if (!state) {
    state = emptyChatListState();
    states.set(client, state);
  }
  return state;
}

const CHAT_LIST_KEY = ["chat-list"] as const;

/** Callers waiting on the held list to reach a revision, by the window's query client. */
const waiters = new WeakMap<QueryClient, Set<() => boolean>>();

/** How long `chatListed` waits before giving up on the list. */
const LISTED_WAIT_MS = 2000;

/** Whether the held list has taken in what `at` names, or was read again since. */
function hasReached(state: ChatListState, at: ListedAt) {
  const { held } = state;
  return held !== undefined && (held.epoch !== at.epoch || held.rev >= at.rev);
}

/** The first wait before reading the list again after it failed, doubling each time. */
const READ_AGAIN_FIRST_MS = 1000;
/** The longest wait between tries. */
const READ_AGAIN_MAX_MS = 30_000;

/**
 * Waits before the `failures`th try in a row to read the list again: 1 s,
 * then twice as long each time, at most 30 s. Ends early, throwing, when the
 * window stops wanting the list.
 */
function waitToReadAgain(failures: number, signal: AbortSignal) {
  const ms = Math.min(
    READ_AGAIN_FIRST_MS * 2 ** (failures - 1),
    READ_AGAIN_MAX_MS,
  );
  return new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(
        signal.reason instanceof Error
          ? signal.reason
          : new Error("The chat list was no longer wanted"),
      );
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal.addEventListener("abort", stop, { once: true });
  });
}

/** Puts what the window shows of the list into its query, once it holds a list. */
function show(client: QueryClient, state: ChatListState) {
  const shown = shownChats(state);
  if (shown) {
    client.setQueryData(CHAT_LIST_KEY, shown);
  }
  for (const settled of waiters.get(client) ?? []) {
    settled();
  }
  return shown;
}

/**
 * Resolves once the list this window holds has taken in what a request
 * answered with (`at`), so a reader of the list finds the row the request
 * made; at once when there is no list to wait for, and after a short wait
 * at most, so a list that stopped never holds up what waits on it.
 */
export function chatListed(client: QueryClient, at: ListedAt | null) {
  const state = stateOf(client);
  if (!at || hasReached(state, at)) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const set = waiters.get(client) ?? new Set();
    waiters.set(client, set);
    const settle = () => {
      clearTimeout(timer);
      set.delete(settled);
      resolve();
      return true;
    };
    const settled = () => hasReached(state, at) && settle();
    const timer = setTimeout(settle, LISTED_WAIT_MS);
    set.add(settled);
  });
}

/**
 * The window's live chat list, with what every reader of it shares: a chat
 * that did not change keeps its object across updates, dates and all, so the
 * rows memoized on it stay put when another chat moves. Every reader passes
 * the same options, since the one query holds one set.
 *
 * `chats.live.rows` sends every row and then only what changed, which is
 * folded into the rows held here; a change that does not go on from them
 * (the workspace started its list over, or one was missed) reads the list
 * again from the start, on the same query. What the query holds is those
 * rows with the window's paints over them (`paintChatRow`), so every reader
 * sees a click at once and no answer from before the request takes it back.
 */
export function chatListOptions() {
  return queryOptions({
    // Never settles while the window wants the list: a list that failed or
    // ended is read again from the start after a wait that grows with each
    // try in a row, and the window shows what it last had meanwhile. Once no
    // run of the host follows, nothing it last had is at work, and it is
    // read again once a fresh host's port arrives.
    queryFn: async ({ client, signal }): Promise<Chat[]> => {
      const state = stateOf(client);
      let failures = 0;
      for (;;) {
        let missed = false;
        let stopped: WorkspaceStoppedError | undefined;
        try {
          const events = await rpcClient.workspace.chats.live.rows.call(
            undefined,
            { signal },
          );
          for await (const event of events) {
            if (signal.aborted) {
              throw signal.reason;
            }
            if (!takeChatListEvent(state, event)) {
              // Leaving the loop ends this subscription; the next one opens
              // with every row, at once.
              missed = true;
              break;
            }
            failures = 0;
            show(client, state);
          }
        } catch (error) {
          if (signal.aborted) {
            throw error;
          }
          if (error instanceof WorkspaceStoppedError) {
            stopped = error;
          }
        }
        if (signal.aborted) {
          throw signal.reason;
        }
        if (stopped) {
          state.noRunFollows = true;
          show(client, state);
          await untilAborted(stopped.portArrives, signal);
          signal.throwIfAborted();
        } else if (!missed) {
          // Failed, or ended though nothing asked it to.
          failures += 1;
          await waitToReadAgain(failures, signal);
        }
      }
    },
    queryKey: CHAT_LIST_KEY,
    structuralSharing: shareChatList,
  });
}

/**
 * Paints a change onto a chat's row in this window from the click rather
 * than from the round trip: every reader of the list sees the row move, or
 * its mark change, the moment it is asked for. `landed` takes the request's
 * answer, and the paint goes once the list the window holds is at the
 * revision it names, so an answer the list sent from before the request
 * never takes it back; `failed` takes it back at once.
 */
export function paintChatRow(
  client: QueryClient,
  id: ChatId,
  change: ChatRowChange,
) {
  const state = stateOf(client);
  const paint = addPaint(state, id, change);
  show(client, state);
  return {
    failed: () => {
      dropPaint(state, paint);
      show(client, state);
    },
    landed: (at: ListedAt | null) => {
      landPaint(state, paint, at);
      show(client, state);
    },
  };
}

export type ChatRowPainting = ReturnType<typeof paintChatRow>;

/**
 * What the window's own chrome draws from the chat list, in the list's
 * order: each chat's title, and the mark it wears where it wears one. Pairs
 * of plain values, so an answer that moves neither keeps both as they were
 * and the window is not drawn again for it.
 */
export function chromeOfChats(chats: Chat[]) {
  return {
    marks: chats.flatMap((chat) => {
      const mark = railMarkOf([chat]);
      return mark ? [[chat.id, mark] as const] : [];
    }),
    titles: chats.map((chat) => [chat.id, chat.title] as const),
  };
}
