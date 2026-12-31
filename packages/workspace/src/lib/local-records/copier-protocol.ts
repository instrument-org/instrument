import {
  EventContextsSchema,
  SerializedErrorSchema,
} from "@instrument-org/shared/exceptions";
import { z } from "zod";

/**
 * The messages between the main process and the copier
 * (`copier-main.ts`), as JSON over the copier's IPC channel. Each side reads
 * what the other sends through these schemas and drops anything else, so a
 * copier and a main process of different builds (a restart mid-update)
 * never act on a message they misread.
 *
 * Main tells the copier what changed here and asks it to look; the copier
 * answers each call by its id, tells main which of the devices' files it
 * took in, and says how far behind it is.
 */

/** What the copier is started with, as its one argument. */
export const CopierStartSchema = z.object({
  device: z.string(),
  /** Asks for a file's download without reading it: the launcher's `download`; reads it where there is none. */
  downloader: z.string().optional(),
  /** The workspace's `.instrument/`. */
  folderDataDir: z.string(),
  /**
   * Until when (epoch ms) its `chats/` and `devices/` may still be on their
   * way from another computer, so the copier makes neither: one made here
   * first makes the sync service name the one that arrives something else.
   */
  foldersMayArriveUntil: z.number().optional(),
  /** The workspace's machine folder, whose `records/` is the local copy. */
  machineDir: z.string(),
  workspaceDbFile: z.string().optional(),
});
export type CopierStart = z.output<typeof CopierStartSchema>;

const CallSchema = z.discriminatedUnion("op", [
  z.object({ file: z.string(), op: z.literal("ownReady"), waitMs: z.number() }),
  z.object({ kinds: z.array(z.string()), op: z.literal("takeIn") }),
  z.object({
    kind: z.string(),
    op: z.literal("takeInOwn"),
    waitMs: z.number(),
  }),
  z.object({ op: z.literal("fetched") }),
  /** Sends what this device wrote and the copier has not, for at most `waitMs`: the quit's last word. */
  z.object({ op: z.literal("flush"), waitMs: z.number() }),
  z.object({ op: z.literal("settled") }),
  /** Takes in what the workspace folder has of one chat, by the purges as they are now. */
  z.object({ chat: z.string(), op: z.literal("lookAt") }),
  /**
   * Takes a chat with a `removing/` note out of the workspace folder for good;
   * answers a `Removed`. With `toTrash`, what only the workspace folder has of
   * it is put in the local copy first.
   */
  z.object({
    chat: z.string(),
    op: z.literal("removeForGood"),
    toTrash: z.boolean(),
  }),
]);
export type CopierCall = z.output<typeof CallSchema>;

/**
 * What came of taking a chat out of the workspace folder for good: `gone`
 * from there; `changed`, for a log or setting there with more in it than was
 * taken in, so all of it is as it was; or `later`, for a folder that is not
 * there or not answering, or a file whose download it waits on.
 */
export const RemovedSchema = z.enum(["gone", "changed", "later"]);
export type Removed = z.output<typeof RemovedSchema>;

export const ToCopierSchema = z.discriminatedUnion("t", [
  z.object({ call: CallSchema, id: z.number(), t: z.literal("call") }),
  /**
   * Whether a chat some computer purged, which the copier holds (`held`),
   * stays: something in its copies here no purge had read. One that does not
   * goes on being held.
   */
  z.object({ chat: z.string(), stays: z.boolean(), t: z.literal("judged") }),
  /** A window came forward: look at the workspace folder. */
  z.object({ t: z.literal("look") }),
]);
export type ToCopier = z.output<typeof ToCopierSchema>;

const CopyStatusSchema = z.object({
  /** Chats whose logs and settings are still coming in, on a first launch above all. */
  arriving: z.array(z.string()),
  /**
   * How many chats have been arriving since the last status that listed
   * none, those here since included, so a count of them never goes
   * backward. The first status that lists none again still has the count.
   */
  arrivingTotal: z.number(),
  /** Files kept by name only that are downloading or waiting to. */
  downloads: z.number(),
  /** Chats a file of which could not be copied, with why. */
  failed: z.array(z.object({ chat: z.string(), error: z.string() })),
  /** Whether the workspace folder, or the workspace's record in it, was not there at the last look, so nothing is sent. */
  folderMissing: z.boolean(),
  /** Whether the copier has looked through the whole workspace folder once. */
  lookedOnce: z.boolean(),
  /** Whether two operations on the workspace folder are past their time, so the copier waits on it. */
  heldUp: z.boolean(),
  /**
   * When this computer and the workspace folder last matched: nothing
   * arriving, downloading or waiting to be sent, with the folder answering.
   * Stamped when they come to match and at each look while they do.
   */
  syncedAt: z.number().optional(),
  /** This device's files waiting to be sent. */
  toSend: z.number(),
});
export type CopyStatus = z.output<typeof CopyStatusSchema>;

/** An error nothing in the copier caught, as main records it. */
const UncaughtSchema = z.object({
  error: SerializedErrorSchema,
  /** How many more of it went unsent since the last one sent. */
  heldBack: z.number(),
  mechanism: z.enum(["uncaughtException", "unhandledRejection"]),
  process: EventContextsSchema.shape.process,
});
export type CopierUncaught = z.output<typeof UncaughtSchema>;

export const FromCopierSchema = z.discriminatedUnion("t", [
  /** The answer to a call: its value, or why it failed. */
  z.object({
    error: z.string().optional(),
    id: z.number(),
    t: z.literal("answer"),
    value: z.unknown().optional(),
  }),
  /** Files of the devices folder the copier took in or set aside. */
  z.object({ files: z.array(z.string()), t: z.literal("changed") }),
  /** Every device's log and settings files of the chats the copier took in or set aside (`chat/name`). */
  z.object({ files: z.array(z.string()), t: z.literal("chatFiles") }),
  /**
   * Chats some computer purged that this one has a copy of, taken in and
   * neither placed, sent nor followed until the workspace has judged each.
   */
  z.object({ chats: z.array(z.string()), t: z.literal("held") }),
  z.object({ status: CopyStatusSchema, t: z.literal("status") }),
  /** What the copier has to say of its work, for main's log. */
  z.object({ message: z.string(), t: z.literal("note") }),
  /** A failure the copier met, for main's log; `uncaught` for one nothing in it caught, which main records. */
  z.object({
    message: z.string(),
    t: z.literal("error"),
    uncaught: UncaughtSchema.optional(),
  }),
]);
export type FromCopier = z.output<typeof FromCopierSchema>;

/** One end of the channel between main and the copier: a process's IPC, or a pair in memory for tests. */
export interface CopierChannel<In, Out> {
  close(): void;
  /** Hears each message. */
  onMessage(listener: (message: In) => void): void;
  send(message: Out): void;
}

/** Two ends joined in memory, each message passed on in a later task as a process's would be. */
export function channelPair(): {
  copier: CopierChannel<ToCopier, FromCopier>;
  main: CopierChannel<FromCopier, ToCopier>;
} {
  const toCopier = new Set<(message: ToCopier) => void>();
  const toMain = new Set<(message: FromCopier) => void>();
  let closed = false;
  const pass = <T>(listeners: Set<(message: T) => void>, message: T) => {
    const copy = structuredClone(message);
    setImmediate(() => {
      if (closed) {
        return;
      }
      for (const listener of listeners) {
        listener(copy);
      }
    });
  };
  const close = () => {
    closed = true;
  };
  return {
    copier: {
      close,
      onMessage: (listener) => toCopier.add(listener),
      send: (message) => pass(toMain, message),
    },
    main: {
      close,
      onMessage: (listener) => toMain.add(listener),
      send: (message) => pass(toCopier, message),
    },
  };
}
