import { type ChatId } from "../schemas/chat-id";
import { publisher } from "../rpc/publisher";
import { chatIsWorking } from "./chat/chats";
import { endsTurnAskedOfHere } from "./chat/turns-elsewhere";
import { changesTo } from "./live-changes";

/**
 * What the host app hears from the workspace, without reaching its event
 * bus. The bus stays the workspace's own, so the workspace can move out of
 * the host's process with these as the only calls that cross; what the host
 * tells the workspace goes through calls of the workspace's own
 * (`appChanged`).
 */

/**
 * Fires each time the workspace's apps change, until `signal` aborts: what
 * the app did to one, and while anyone listens, any change to the apps store,
 * made here or on another device. Subscribed as it is called, as `liveRead`
 * needs.
 */
export function appListChanges(signal: AbortSignal | undefined) {
  return changesTo("app.updated", signal);
}

/** Fires each time the app directory changes, until `signal` aborts. */
export function appCatalogChanges(signal: AbortSignal | undefined) {
  return publisher.subscribe("app.catalogChanged", { signal });
}

/**
 * Each chat that came to rest (`chat.settled`), until `signal` aborts, with
 * whether its turn was asked for from another of the person's devices.
 * `maxBuffered` is how many a listener still busy with one keeps of those
 * after it.
 */
export async function* chatSettles({
  maxBuffered,
  signal,
}: {
  maxBuffered?: number;
  signal?: AbortSignal;
} = {}) {
  for await (const settle of publisher.subscribe("chat.settled", {
    ...(maxBuffered === undefined ? {} : { maxBufferedEvents: maxBuffered }),
    signal,
  })) {
    yield {
      ...settle,
      askedElsewhere: await endsTurnAskedOfHere(settle.id),
    };
  }
}

/**
 * Each session whose turn ended (`session.done`), with whose stop ended it,
 * until `signal` aborts.
 */
export function turnEnds(signal?: AbortSignal) {
  return publisher.subscribe("session.done", { signal });
}

/**
 * Each turn this computer asked another computer to run that ended there,
 * until `signal` aborts.
 */
export function turnEndsElsewhere(signal?: AbortSignal) {
  return publisher.subscribe("turn.endedElsewhere", { signal });
}

/**
 * Each permission card one of a chat's tasks put up while the chat is still
 * working, until `signal` aborts: a card the chat's settling would not tell
 * the person of until every other task is done. A card the chat's own
 * session asked for ends its turn, and the chat's settling tells of it.
 */
export async function* taskAskOpens({
  isWorking = chatIsWorking,
  signal,
}: {
  isWorking?: (id: ChatId) => Promise<boolean>;
  signal?: AbortSignal;
} = {}) {
  for await (const opened of publisher.subscribe("ask.opened", { signal })) {
    if (opened.byTask && (await isWorking(opened.id))) {
      yield { askId: opened.askId, id: opened.id };
    }
  }
}
