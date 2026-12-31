import { type ChatId } from "@instrument-org/workspace/schemas";

import { captureServerException } from "./capture-server-exception";
import { followHost } from "./follow-host";
import { onHostEnd } from "./workspace-host-runs";

/** The private chats as the host's stream says, and none known while no stream of a run still up has said. */
let named: ReadonlySet<ChatId> | undefined;

/** The private chats the run still up last named, kept when its stream closes before its end is told. */
let ofRun: readonly ChatId[] = [];

const forgottenListeners = new Set<(chatIds: ChatId[]) => void>();

/**
 * Whether a chat is private, as the host's snapshots say. Every chat is
 * until the current run's first snapshot, and again once that run or its
 * stream ends, so a check made without a snapshot never takes a private
 * chat for a normal one.
 *
 * @public
 */
export function isPrivateChat(chatId: ChatId): boolean {
  return named?.has(chatId) ?? true;
}

/**
 * Calls `listener` with the private chats a run of the host had when it
 * ended, which ended with it, for the private windows that showed them;
 * answers the unsubscribe.
 *
 * @public
 */
export function onPrivateChatsForgotten(
  listener: (chatIds: ChatId[]) => void,
): () => void {
  forgottenListeners.add(listener);
  return () => {
    forgottenListeners.delete(listener);
  };
}

/**
 * Follows the host's private chats (`privateChats.live`) through each of
 * its runs (`followHost`), forgetting them as a run ends.
 */
export function followPrivateChats(): void {
  onHostEnd(() => {
    const forgotten = [...ofRun];
    named = undefined;
    ofRun = [];
    if (forgotten.length > 0) {
      tellForgotten(forgotten);
    }
  });
  followHost(
    (host, signal) => host.internal.privateChats.live(undefined, { signal }),
    {
      each: (chatIds, { isRunOver }) => {
        if (!isRunOver) {
          named = new Set(chatIds);
          ofRun = chatIds;
        }
      },
      lost: () => {
        named = undefined;
      },
      what: "which chats are private",
    },
  );
}

function tellForgotten(chatIds: ChatId[]): void {
  for (const listener of forgottenListeners) {
    try {
      listener(chatIds);
    } catch (error) {
      captureServerException(error);
    }
  }
}
