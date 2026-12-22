import { EventPublisher } from "@orpc/server";

import { type CopierClient } from "../../local-records/copier-client";
import { type CopyStatus } from "../../local-records/copier-protocol";
import { DEVICES_KINDS } from "../../local-records/device-files";
import {
  type CopiedKind,
  type TakenIn,
} from "../../local-records/records-copy";
import { rowTable } from "../crossing";

/**
 * Main's records copier as the host reaches it: main relays its one copier
 * client, call by call, so the copier stays the one sender for this device.
 * A kind of file is named by its id (`CopiedKind.id`), and each stream runs
 * until its signal aborts.
 */
export interface CopierService {
  /** Each set of files of the local copy that taking in or a set-aside changed (`subscribe`). */
  changes(signal: AbortSignal): Promise<AsyncIterable<string[]>>;
  /** Says a chat is back in the local copy, whose note the host took away (`sendPutBack`). */
  chatPutBack(chat: string): Promise<void>;
  /** Says the local copy of a chat is in the Trash (`chatTrashed`). */
  chatTrashed(chat: string): Promise<void>;
  fetched(): Promise<void>;
  /** Asks the copier to look at the workspace folder. */
  look(): Promise<void>;
  /** Settles once the copier has looked at the workspace folder once. */
  lookedOnce(): Promise<void>;
  /** Each list of this device's chat files the copier took in or set aside (`onOwnChatFiles`). */
  ownChatFiles(signal: AbortSignal): Promise<AsyncIterable<string[]>>;
  ownReady(file: string, waitMs: number): Promise<void>;
  /** Answers once the copier has nothing waiting; for tests. */
  settled(): Promise<void>;
  /** The copier's status as it last said it, where it has, then each it says. */
  statuses(signal: AbortSignal): Promise<AsyncIterable<CopyStatus>>;
  takeIn(kinds: string[]): Promise<TakenIn>;
  takeInOwn(kind: string, waitMs: number): Promise<boolean>;
}

/** How each of the copier's functions crosses. */
export const copierRows = rowTable<CopierService>()({
  changes: "stream",
  chatPutBack: "call",
  chatTrashed: "call",
  fetched: "call",
  look: "call",
  lookedOnce: "call",
  ownChatFiles: "stream",
  ownReady: "call",
  settled: "call",
  statuses: "stream",
  takeIn: "call",
  takeInOwn: "call",
});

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
    look: () => {
      copier().look();
      return Promise.resolve();
    },
    lookedOnce: () => copier().lookedOnce(),
    ownChatFiles: (signal) =>
      Promise.resolve(
        heardUntil<string[]>(
          (listener) =>
            copier().onOwnChatFiles((files) => {
              listener([...files]);
            }),
          signal,
        ),
      ),
    ownReady: (file, waitMs) => copier().ownReady(file, waitMs),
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
