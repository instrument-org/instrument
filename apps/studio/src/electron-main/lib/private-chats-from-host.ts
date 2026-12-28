import { type ChatId } from "@instrument-org/workspace/electron";

import { captureServerException } from "./capture-server-exception";
import { isWorkspaceNotStarted, whenHostReady } from "./workspace-host-client";
import { onHostEnd, onHostRun } from "./workspace-host-runs";

/** A run of the host being followed, and the private chats its last snapshot named. */
interface FollowedRun {
  follow: AbortController;
  /** None before the run's first snapshot, or once its snapshots stopped. */
  ids: ReadonlySet<ChatId> | undefined;
  run: number;
}

let current: FollowedRun | undefined;

const forgottenListeners = new Set<(chatIds: ChatId[]) => void>();

/**
 * Whether a chat is private, as the host's snapshots say. Every chat is
 * until the current run's first snapshot, and again once that run ends, so
 * a check made without a snapshot never takes a private chat for a normal
 * one.
 */
export function isPrivateChat(chatId: ChatId): boolean {
  return current?.ids?.has(chatId) ?? true;
}

/**
 * Calls `listener` with the private chats a run of the host had when it
 * ended, which ended with it, for the private windows that showed them;
 * answers the unsubscribe.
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
 * its runs, from the run's start until it ends, when they are forgotten;
 * answers the stop.
 */
export function followPrivateChats(): () => void {
  const stopRuns = onHostRun(({ run }) => {
    current?.follow.abort();
    const followed: FollowedRun = {
      follow: new AbortController(),
      ids: undefined,
      run,
    };
    current = followed;
    void followRun(followed);
  });
  const stopEnds = onHostEnd(({ run }) => {
    if (current?.run !== run) {
      return;
    }
    const forgotten = [...(current.ids ?? [])];
    current.follow.abort();
    current = undefined;
    if (forgotten.length > 0) {
      tellForgotten(forgotten);
    }
  });
  return () => {
    stopRuns();
    stopEnds();
    current?.follow.abort();
    current = undefined;
  };
}

/** Takes each snapshot of the run's private chats until it is no longer the one followed. */
async function followRun(followed: FollowedRun): Promise<void> {
  const { signal } = followed.follow;
  try {
    const { client } = await whenHostReady();
    const snapshots = await client.internal.privateChats.live(undefined, {
      signal,
    });
    for await (const ids of snapshots) {
      if (current !== followed) {
        return;
      }
      followed.ids = new Set(ids);
    }
  } catch (error) {
    // A stream whose port closed ended with its run, which is told a
    // moment later.
    if (!signal.aborted && !isWorkspaceNotStarted(error)) {
      captureServerException(error);
    }
  }
  // Snapshots that stopped before the run ended answer nothing more, so the
  // run's chats read as private again.
  followed.ids = undefined;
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
