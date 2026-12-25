import { type HostPortGrant } from "@instrument-org/workspace/workspace-host-protocol";
import { type MessagePortMain } from "electron";

import { captureServerException } from "./capture-server-exception";

/** One start of the workspace's host process, once it has answered `hello`. */
export interface HostRun {
  /** Posts `port` to this run's process, named by `grant`. */
  grant(grant: HostPortGrant, port: MessagePortMain): void;
  pid: number;
  /** Which start this is, counted from 1 (`HostStart.run`). */
  run: number;
  /**
   * Sends this run control `start`, and settles with its answer. The
   * host's heartbeat starts once it is answered.
   */
  start(): Promise<void>;
}

/** How one run of the host process ended. */
export interface HostRunEnd {
  /**
   * Set where the run's end cut off what it was doing without the app
   * asking (`CUT_OFF`: a crash, running out of memory, the heartbeat's kill
   * of a host that stopped answering, a kill from outside the app) rather
   * than the quit or a development seam.
   */
  cutOff?: true;
  pid: number;
  /** Why it ended, as the supervisor tells it (`HostEnd`'s reason, or `unresponsive`). */
  reason: string;
  run: number;
}

const runListeners = new Set<(run: HostRun) => void>();
const startListeners = new Set<(run: number) => void>();
const endListeners = new Set<(end: HostRunEnd) => void>();
const stoppedForGoodListeners = new Set<(stopped: null) => void>();

/** Calls `listener` with each run of the host process that starts; answers the unsubscribe. */
export function onHostRun(listener: (run: HostRun) => void): () => void {
  runListeners.add(listener);
  return () => {
    runListeners.delete(listener);
  };
}

/**
 * Calls `listener` with the number of each run of the host process whose
 * workspace started (`noteHostStarted`); answers the unsubscribe.
 */
export function onHostStarted(listener: (run: number) => void): () => void {
  startListeners.add(listener);
  return () => {
    startListeners.delete(listener);
  };
}

/** Calls `listener` with each run of the host process that ends; answers the unsubscribe. */
export function onHostEnd(listener: (end: HostRunEnd) => void): () => void {
  endListeners.add(listener);
  return () => {
    endListeners.delete(listener);
  };
}

/**
 * Calls `listener` once the supervisor stops starting the host process for
 * the rest of the app's run; answers the unsubscribe.
 */
export function onHostStoppedForGood(listener: () => void): () => void {
  stoppedForGoodListeners.add(listener);
  return () => {
    stoppedForGoodListeners.delete(listener);
  };
}

/** Each listener in turn; one that throws is captured, and the rest still hear. */
function tell<T>(listeners: ReadonlySet<(value: T) => void>, value: T): void {
  for (const listener of listeners) {
    try {
      listener(value);
    } catch (error) {
      captureServerException(error);
    }
  }
}

/** Tells every `onHostRun` listener that `run` started. */
export function emitHostRun(run: HostRun): void {
  tell(runListeners, run);
}

/** Tells every `onHostStarted` listener that run `run`'s workspace started. */
export function emitHostStarted(run: number): void {
  tell(startListeners, run);
}

/** Tells every `onHostEnd` listener that a run ended. */
export function emitHostEnd(end: HostRunEnd): void {
  tell(endListeners, end);
}

/** Tells every `onHostStoppedForGood` listener that no run of the host process follows. */
export function emitHostStoppedForGood(): void {
  tell(stoppedForGoodListeners, null);
}
