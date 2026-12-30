import ms from "ms";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { type ChatId } from "../schemas/chat-id";
import { type StoreId } from "../schemas/store-id";
import { driveOf } from "./disk-space";
import { isStorageFullError } from "./is-storage-full-error";
import { recordChanged } from "./record-changes";
import { report } from "./reporter";
import { shellPath } from "./shell-path";
import { workspacePlaces } from "./workspace-places";

/** How often the disk is tried while a turn waits. */
const CHECK_MS = ms("5 seconds");

/**
 * What has to fit on the disk before a turn goes on: more than the lines it
 * waits to save, so it does not stop again at the next one.
 */
const SPARE_BYTES = 8 * 1024 * 1024;

/** How long a wait goes on before the chat no longer keeps the computer awake. */
const LONG_WAIT_MS = ms("5 minutes");

/** The file the disk is tried with, in the workspace's machine folder and gone after each try. */
const TRIAL_FILE = "disk-room.tmp";

interface Wait {
  chatId: ChatId;
  /** Settles each save that waits: true to try it again, false to fail it. */
  settle: ((isRoom: boolean) => void)[];
  since: number;
}

/**
 * The sessions with a turn running, whose saves wait for room on a full disk
 * rather than fail. A save outside a turn fails at once, so a message the
 * person sends stays in the box.
 */
const turns = new Set<StoreId.Session>();
const waits = new Map<StoreId.Session, Wait>();
/** When each session's last wait ended, while its turn runs. */
const ended = new Map<StoreId.Session, number>();
let timer: NodeJS.Timeout | undefined;

/** A turn of the session began: its saves wait for room from here on. */
export function holdSavesForRoom(sessionId: StoreId.Session): void {
  turns.add(sessionId);
}

/**
 * The session's turn is over or being stopped: a save that waits fails, and
 * so does any after it that finds no room, so nothing holds up the stop.
 */
export function letSavesFail(sessionId: StoreId.Session): void {
  turns.delete(sessionId);
  end(sessionId, false);
  ended.delete(sessionId);
}

/** {@link letSavesFail} for every session, as the workspace closes. */
export function letAllSavesFail(): void {
  for (const sessionId of turns) {
    letSavesFail(sessionId);
  }
}

/**
 * Waits for room to save in, for a save of the session's that failed with
 * `error`, and answers whether to try it again. At once and with false for
 * an error that is not a full disk's, and outside a turn.
 */
export function roomToSave(
  chatId: ChatId,
  sessionId: StoreId.Session,
  error: unknown,
): Promise<boolean> {
  if (!turns.has(sessionId) || !isStorageFullError(error)) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const wait = waits.get(sessionId);
    if (wait) {
      wait.settle.push(resolve);
      return;
    }
    waits.set(sessionId, { chatId, settle: [resolve], since: Date.now() });
    // Also what has the app say that the disk is full.
    report(error, { area: "llm-request", chatId, sessionId });
    recordChanged(chatId, "agent");
    setTimeout(() => {
      if (waits.has(sessionId)) {
        recordChanged(chatId, "agent");
      }
    }, LONG_WAIT_MS).unref();
    checkLater();
  });
}

/** Whether the session's turn waits for room to save in. */
export function waitsForRoom(sessionId: StoreId.Session): boolean {
  return waits.has(sessionId);
}

/** Whether it has waited so long that nothing is lost by the computer going to sleep. */
export function waitsLongForRoom(sessionId: StoreId.Session): boolean {
  const wait = waits.get(sessionId);
  return wait !== undefined && Date.now() - wait.since >= LONG_WAIT_MS;
}

/** When the running turn's last wait for room ended, if it had one. */
export function roomWaitEndedAt(
  sessionId: StoreId.Session,
): number | undefined {
  return ended.get(sessionId);
}

/** The drive a chat's records are saved on, as people write it on Windows (`C:`). */
export function recordsDrive(): string | undefined {
  return driveOf({ folder: shellPath(workspacePlaces().chatsDir) });
}

function end(sessionId: StoreId.Session, isRoom: boolean): void {
  const wait = waits.get(sessionId);
  if (!wait) {
    return;
  }
  waits.delete(sessionId);
  ended.set(sessionId, Date.now());
  for (const settle of wait.settle) {
    settle(isRoom);
  }
  recordChanged(wait.chatId, "agent");
}

function checkLater(): void {
  timer ??= setTimeout(() => {
    void hasRoom().then((isRoom) => {
      timer = undefined;
      if (isRoom) {
        for (const sessionId of waits.keys()) {
          end(sessionId, true);
        }
      }
      if (waits.size > 0) {
        checkLater();
      }
    });
  }, CHECK_MS).unref();
}

/**
 * Whether the disk takes a file of `SPARE_BYTES`. Found by writing one, since
 * a full disk can still say it has space, and random, since a disk that
 * compresses takes zeros for nothing. A failure of any other kind says
 * nothing about room, so the save itself is tried.
 */
async function hasRoom(): Promise<boolean> {
  const file = path.join(workspacePlaces().workspaceMachineDir, TRIAL_FILE);
  try {
    await fs.writeFile(file, randomBytes(SPARE_BYTES), { flush: true });
    return true;
  } catch (error) {
    return !isStorageFullError(error);
  } finally {
    await fs.rm(file, { force: true }).catch(() => undefined);
  }
}
