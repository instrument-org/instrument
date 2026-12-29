import { EventPublisher } from "@orpc/server";

import { type CopierClient } from "../../local-records/copier-client";
import { DEVICES_KINDS } from "../../local-records/device-files";
import { type CopiedKind } from "../../local-records/records-copy";
import { type CopierService } from "../protocol";

/** The kinds of the devices folder's files, by id. */
const kindsById = new Map(DEVICES_KINDS.map((kind) => [kind.id, kind]));

function kindOf(id: string): CopiedKind {
  const kind = kindsById.get(id);
  if (!kind) {
    throw new Error(`No kind of file is called ${id}`);
  }
  return kind;
}

/**
 * What `listen` hears, from the moment this is called until `signal`
 * aborts, kept in order while the reader is busy.
 */
function heardUntil<T>(
  listen: (listener: (item: T) => void) => () => void,
  signal: AbortSignal,
  first?: T,
): AsyncIterable<T> {
  const heard = new EventPublisher<{ item: T }>({
    maxBufferedEvents: Number.POSITIVE_INFINITY,
  });
  const items = heard.subscribe("item", { signal });
  const stop = listen((item) => {
    heard.publish("item", item);
  });
  signal.addEventListener("abort", stop, { once: true });
  if (first !== undefined) {
    heard.publish("item", first);
  }
  return (async function* () {
    try {
      yield* items;
    } finally {
      stop();
    }
  })();
}

/**
 * Main's side of the copier service: each call reaches `copier()`, main's
 * one client of the copier, read when the call comes, since main starts the
 * copier after it builds its services.
 */
export function copierServiceOf(copier: () => CopierClient): CopierService {
  return {
    changes: (signal) =>
      Promise.resolve(
        heardUntil<string[]>(
          (listener) =>
            copier().subscribe((files) => {
              listener([...files]);
            }),
          signal,
        ),
      ),
    chatPutBack: (chat) => {
      copier().sendPutBack(chat);
      return Promise.resolve();
    },
    chatTrashed: (chat) => {
      copier().chatTrashed(chat);
      return Promise.resolve();
    },
    fetched: () => copier().fetched(),
    heldChats: (signal) =>
      Promise.resolve(
        heardUntil<string[]>(
          (listener) =>
            copier().onHeldChats((chats) => {
              listener([...chats]);
            }),
          signal,
        ),
      ),
    judged: (chat, stays) => {
      copier().judged(chat, stays);
      return Promise.resolve();
    },
    look: () => {
      copier().look();
      return Promise.resolve();
    },
    lookAt: (chat) => copier().lookAt(chat),
    lookedOnce: () => copier().lookedOnce(),
    chatFiles: (signal) =>
      Promise.resolve(
        heardUntil<string[]>(
          (listener) =>
            copier().onChatFiles((files) => {
              listener([...files]);
            }),
          signal,
        ),
      ),
    ownReady: (file, waitMs) => copier().ownReady(file, waitMs),
    removeForGood: (chat) => copier().removeForGood(chat),
    settled: () => copier().settled(),
    statuses: (signal) =>
      Promise.resolve(
        heardUntil(
          (listener) => copier().onStatus(listener),
          signal,
          copier().status,
        ),
      ),
    takeIn: (kinds) => copier().takeIn(kinds.map(kindOf)),
    takeInOwn: (kind, waitMs) => copier().takeInOwn(kindOf(kind), waitMs),
  };
}
