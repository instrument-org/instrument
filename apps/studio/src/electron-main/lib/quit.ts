import {
  isWorkingBehindIcon,
  quitFromAppMenu,
} from "@/electron-main/tray/tray-up";
import { app } from "electron";
import { type Actor, createActor, waitFor } from "xstate";

import { quitMachine } from "./quit-machine";

let quit: Actor<typeof quitMachine> | null = null;
let forcedInDev = false;
let countRunningWork: (() => Promise<RunningWork>) | undefined;
let byPerson = false;
/** Whether an unattended quit was reported before the quit was started (`requestUnattendedQuit`). */
let unattendedBeforeStart = false;

/** What quitting now would stop or lose, the downloads aside (`runningDownloads`). */
export type RunningWork = {
  agents: number;
  dictating: boolean;
  jobs: number;
  /** Whether a scheduled run is under way, or its time has come and it waits to start. */
  scheduledRun: boolean;
  /** Whether a draft is not saved (`hasUnsavedDrafts`). */
  unsavedDrafts: boolean;
  /** Whether an open file has changes that are not saved (`unsavedFilesIn`). */
  unsavedFiles: boolean;
};

/**
 * Whether closing the last window quits the app. On macOS the app stays,
 * in the Dock or behind its menu bar icon, its jobs keep working, and the
 * Dock icon or the menu bar's Open Instrument brings a window back. Elsewhere
 * it stays only while its tray icon is up to bring one back (the setting on
 * and a workspace started) and chats can still run; without that a process with no window has nothing
 * to come back from, so the last close is the quit.
 */
export function quitsWithLastWindow(): boolean {
  return process.platform !== "darwin" && !isWorkingBehindIcon();
}

/**
 * True once this quit is approved; no further prompt is needed. Before boot
 * has started the quit there is nothing to ask about, as `requestQuitApproval`
 * also says, so a close then goes ahead.
 */
export function isQuitApproved() {
  return quit?.getSnapshot().hasTag("approved") ?? true;
}

/**
 * True once a quit is approved and on its way, which a window's renderer
 * going away then is part of. False before boot has started the quit, when
 * there is no quit at all.
 */
export function isQuitUnderWay() {
  return quit?.getSnapshot().hasTag("approved") ?? false;
}

/** True once the quit's teardown has begun, which closes every page itself and ends in `app.exit`. */
export function isQuitTearingDown() {
  const state = quit?.getSnapshot();
  return (state?.matches("tearingDown") || state?.matches("exiting")) ?? false;
}

/** True while the quit waits on the person's answer to its questions. */
export function isQuitApproving() {
  return quit?.getSnapshot().matches("approving") ?? false;
}

/** Whether the dev build should run the prompt it normally skips. */
export function isQuitGuardForcedInDev() {
  return forcedInDev;
}

/**
 * Asks about running agents unless this quit is already approved, sharing a
 * prompt that is already open. Resolves to whether the quit may go ahead.
 * Before boot has started the quit there is nothing to ask about.
 */
export async function requestQuitApproval(): Promise<boolean> {
  if (!quit) {
    return true;
  }
  quit.send({ type: "approvalRequested" });
  const settled = await waitFor(quit, (state) => !state.matches("approving"));
  return settled.hasTag("approved");
}

/**
 * Whether the quit being asked about is one a person started: from a menu,
 * its shortcut or the icon (`requestQuitByPerson`), or from outside the
 * app, such as the Dock (`requestQuit`). Only that quit counts
 * the scheduled chats it stops: one the app starts itself (a restart, an
 * update, a workspace switch) brings them straight back, and an unattended
 * one asks nothing.
 */
export function isQuitByPerson() {
  return byPerson;
}

/**
 * Quits as a person asked from a menu, its shortcut or the icon: asks
 * first, counting the scheduled chats the quit stops, then quits once
 * approved. A prompt already open is shared and stays the quit it was.
 */
export async function requestQuitByPerson() {
  const asks = quit?.getSnapshot().matches("idle") === true;
  if (asks) {
    byPerson = true;
  }
  try {
    if (await requestQuitApproval()) {
      app.quit();
    }
  } finally {
    if (asks) {
      byPerson = false;
    }
  }
}

/**
 * Approves the quit without asking, for a quit whose caller has checked that
 * it stops nothing. False when a prompt is already open or the quit is
 * already under way, which leave the decision where it is.
 */
export function approveQuitQuietly(): boolean {
  if (!quit?.getSnapshot().matches("idle")) {
    return false;
  }
  quit.send({ type: "approvalGranted" });
  return isQuitApproved();
}

/**
 * Whether quitting now would stop or lose anything but a download: `idle` before the workspace
 * starts, which nothing runs without, and `unknown` when the count fails,
 * which a caller that must not interrupt anything reads as busy.
 */
export async function readRunningWork(): Promise<"busy" | "idle" | "unknown"> {
  if (!countRunningWork) {
    return "idle";
  }
  try {
    const work = await countRunningWork();
    return work.agents > 0 ||
      work.jobs > 0 ||
      work.dictating ||
      work.scheduledRun ||
      work.unsavedDrafts ||
      work.unsavedFiles
      ? "busy"
      : "idle";
  } catch {
    return "unknown";
  }
}

/**
 * Takes back an approval whose quit is not going to happen, such as an
 * install that failed after the prompt approved the quit it would end in.
 * Does nothing once teardown has started.
 */
export function withdrawQuitApproval() {
  quit?.send({ type: "approvalWithdrawn" });
}

/**
 * Settles while no quit is under way: at once where none is, else once the
 * one approved is taken back (`withdrawQuitApproval`). Never where that one
 * goes on to its teardown, which ends in `app.exit`.
 */
export function whenNoQuitUnderWay(): Promise<void> {
  return new Promise((resolve) => {
    if (!quit || !isQuitUnderWay()) {
      resolve();
      return;
    }
    const watching = quit.subscribe((state) => {
      if (!state.hasTag("approved")) {
        watching.unsubscribe();
        resolve();
      }
    });
  });
}

/**
 * Makes `work`, which asks the `quitUnderWay` it is handed between its
 * steps and stops where a quit is, and makes it again once a quit that cut
 * it short is taken back, so the app that goes on running has all of it.
 * Each step has to be safe to make again. What it throws under a quit is
 * dropped with the rest of that try. Where the quit goes on, this never
 * settles.
 */
export async function againOnceQuitWithdrawn(
  work: (quitUnderWay: () => boolean) => Promise<void>,
): Promise<void> {
  for (;;) {
    // In an object, so what `quitUnderWay` set is read after the work.
    const tried = { cutShort: false };
    const quitUnderWay = () => {
      const isUnderWay = isQuitUnderWay();
      tried.cutShort ||= isUnderWay;
      return isUnderWay;
    };
    try {
      await work(quitUnderWay);
    } catch (error) {
      quitUnderWay();
      if (!tried.cutShort) {
        throw error;
      }
    }
    if (!tried.cutShort) {
      return;
    }
    await whenNoQuitUnderWay();
  }
}

/**
 * What `before-quit` reports: approval if it is still needed, then the
 * teardown that ends in `app.exit`. Repeats while either runs are ignored.
 *
 * Every quit the app starts itself approves first or is unattended, so one
 * that arrives with nothing approved or asking is a person's: the Dock's
 * Quit on a Mac, which reaches here with no menu row behind it, or a quit
 * another app sends. It asks as the app menu's Quit does, counting the
 * scheduled chats it stops, and on a Mac with the icon up it puts the
 * windows away as Cmd+Q does (`quitFromAppMenu`), leaving the app running.
 * A logout or shutdown is unattended before it gets here
 * (`unattended-quit.ts`), so it is never put away, and so is one reported
 * before the quit was started, whose `before-quit` the start held and asks
 * again here.
 */
export function requestQuit() {
  if (!quit?.getSnapshot().matches("idle")) {
    quit?.send({ type: "quitRequested" });
    return;
  }
  if (unattendedBeforeStart) {
    quit.send({ type: "unattendedQuitRequested" });
    return;
  }
  if (process.platform === "darwin" && isWorkingBehindIcon()) {
    quitFromAppMenu();
    return;
  }
  byPerson = true;
  quit.send({ type: "quitRequested" });
  void waitFor(quit, (state) => !state.matches("approving")).finally(() => {
    byPerson = false;
  });
}

/**
 * Reports a quit no one asked for in the app (`unattended-quit.ts`), which
 * tears down without asking. The `before-quit` that follows is a repeat.
 * Reported before the quit is started, it is kept for the `before-quit`
 * that reaches the quit once it is (`requestQuit`).
 */
export function requestUnattendedQuit() {
  if (!quit) {
    unattendedBeforeStart = true;
    return;
  }
  quit.send({ type: "unattendedQuitRequested" });
}

/**
 * Opt a dev build back into the running-agent prompt, which it otherwise skips
 * so hot reload is never blocked on a dialog nobody sees. In memory only, so a
 * relaunch drops it and a forgotten toggle cannot strand a later rebuild.
 */
export function setQuitGuardForcedInDev(forced: boolean) {
  forcedInDev = forced;
}

/**
 * Start the quit with this app's prompt and teardown steps. Called once, as
 * the workspace starts, so every close and quit path from then on reaches it.
 */
export function startQuit(
  machine: typeof quitMachine,
  { runningWork }: { runningWork: () => Promise<RunningWork> },
) {
  quit = createActor(machine).start();
  countRunningWork = runningWork;
}
