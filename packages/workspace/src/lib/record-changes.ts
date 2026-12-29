import { AsyncIteratorClass } from "@orpc/server";

import { publisher } from "../rpc/publisher";
import { type ChatId } from "../schemas/chat-id";
import { type StoreId } from "../schemas/store-id";
import { bumpChatGeneration } from "./chat-generation";

/**
 * What moved in a record:
 *
 * - `messages`: a message or part of its transcript was written or removed.
 * - `session`: a session record, something a session keeps beside its
 *   transcript (the sites its browser went to, a turn begun, ended or stopped),
 *   or one of its settings (title, star, archive, unread, project, model).
 * - `settings`: what this computer allows in it, the folders and apps
 *   granted or refused there (`permissions.json`).
 * - `state`: where the user left off in it (this device's state file, and
 *   its seen mark in the window's).
 * - `agent`: its agent started, moved between states, ended, or was held
 *   from starting or let go.
 * - `removed`: it is gone, with everything in it.
 */
export type RecordChange =
  | "agent"
  | "messages"
  | "removed"
  | "session"
  | "settings"
  | "state";

/** One change to one chat. */
export interface RecordChanged {
  /** Set when another device wrote the message, and its files brought it here. */
  arrived?: true;
  id: ChatId;
  kind: RecordChange;
  /**
   * On a write to a transcript, the message it was to, and whether it took
   * the message out: what a live transcript re-reads by.
   */
  message?: {
    id: StoreId.Message;
    removed: boolean;
    sessionId: StoreId.Session;
  };
  /**
   * Set when the change was to the running turn's memory alone (a reply
   * streaming in, a call still being typed) and wrote nothing: what a reader
   * that shows only written records can leave unread.
   */
  live?: true;
}

/**
 * Says that something about a record moved, and counts it, so what a reader
 * derived from the chat is derived again (`chat-generation.ts`).
 */
export function recordChanged(
  id: ChatId,
  kind: Exclude<RecordChange, "removed">,
): void {
  bumpChatGeneration(id);
  publisher.publish("record.changed", { id, kind });
}

/**
 * Says that a message of a transcript, or one of its parts, changed, naming
 * the message and whether it was taken out, with `arrived` that another
 * device wrote it, and with `live` that the change was to the running turn's
 * memory alone. A `live` change leaves the chat's
 * generation where it was: what is kept by it is derived from written
 * records, as the index keeps it under a stamp of the files.
 */
export function recordMessageChanged(
  id: ChatId,
  message: NonNullable<RecordChanged["message"]>,
  { arrived = false, live = false }: { arrived?: boolean; live?: boolean } = {},
): void {
  if (!live) {
    bumpChatGeneration(id, message.sessionId);
  }
  publisher.publish("record.changed", {
    id,
    kind: "messages",
    message,
    ...(arrived && { arrived: true as const }),
    ...(live && { live: true as const }),
  });
}

/**
 * A step in a chat's deletion, for the windows with a tab on it and the Undo
 * offered: `deleted` as it leaves the lists, by the person here or by another
 * computer; `back` as it is listed again; `removed` once nothing of it is
 * left here.
 */
export type ChatDeletion =
  | { by: "elsewhere" | "here"; chat: ChatId; did: "deleted" }
  | { chat: ChatId; did: "back" | "removed" };

/** Says a step in a chat's deletion. */
export function chatDeletion(step: ChatDeletion): void {
  publisher.publish("chat.deletion", step);
}

/** Hears every step in every chat's deletion; answers the stop. */
export function onChatDeletion(
  listener: (step: ChatDeletion) => void,
): () => void {
  return publisher.subscribe("chat.deletion", listener);
}

/** Says that a chat is gone, once the index has forgotten it. */
export function recordRemoved(id: ChatId): void {
  publisher.publish("record.changed", { id, kind: "removed" });
}

/**
 * Every record change since the consumer last pulled, one batch per pull,
 * each change once however often it happened, and `live` only when every
 * time it happened was in memory alone. A callback subscription
 * hears every change as it is published, so nothing is dropped behind a
 * slow consumer, and the subscription is made when this is called rather
 * than on the first pull: a read taken right after has nothing land
 * unheard between the two. Ends when `signal` aborts or the iterator is
 * returned.
 */
export function recordChanges(
  signal: AbortSignal | undefined,
  {
    keep = () => true,
    live,
  }: {
    /** Which changes to hear; every one when left out. */
    keep?: (change: RecordChanged) => boolean;
    /**
     * Whether changes to a running turn's memory alone are heard: up to ten
     * a second for each session streaming. Only a reader that shows what is
     * still streaming in takes them; one that reads written records alone
     * would read them again for nothing.
     */
    live: boolean;
  },
) {
  const pending = new Map<string, RecordChanged>();
  let wake: (() => void) | undefined;
  const notify = () => {
    const resume = wake;
    wake = undefined;
    resume?.();
  };
  const unsubscribe = publisher.subscribe("record.changed", (change) => {
    if ((live || change.live !== true) && keep(change)) {
      const key = `${change.id}\n${change.kind}`;
      const earlier = pending.get(key);
      const { live: _live, ...written } = change;
      // A change written stays written, whatever memory change follows it.
      pending.set(key, earlier && !earlier.live ? written : change);
      notify();
    }
  });

  let closed = false;
  const close = () => {
    if (closed) {
      return;
    }
    closed = true;
    unsubscribe();
    signal?.removeEventListener("abort", close);
    notify();
  };
  // An abort listener on an already-aborted signal never fires.
  if (signal?.aborted) {
    close();
  } else {
    signal?.addEventListener("abort", close, { once: true });
  }

  return new AsyncIteratorClass<RecordChanged[], void>(
    async () => {
      while (!closed) {
        if (pending.size === 0) {
          // Set synchronously, so no change lands between the check and the wait.
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          continue;
        }
        const batch = [...pending.values()];
        pending.clear();
        return { done: false, value: batch };
      }
      return { done: true, value: undefined };
    },
    () => {
      close();
      return Promise.resolve();
    },
  );
}
