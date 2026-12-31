import {
  INBOX,
  type InboxBatch,
  type InboxMessage,
  type MainState,
  type HostClient,
} from "@instrument-org/workspace/workspace-host-protocol";
import { isEqual } from "radashi";

import { captureServerException } from "./capture-server-exception";
import { onHostEnd } from "./workspace-host-runs";

/*
 * What main tells the workspace's host process, which nothing here waits
 * on: `postToHost`, and the run it goes to. What main asks the host is in
 * `workspace-host-client.ts`, which this file imports none of.
 */

/** A run of the host process main has linked (`bindHostRun`). */
export interface LinkedRun {
  client: HostClient;
  closed: AbortSignal;
  /** The batch of messages told this tick, numbered already and posted at the tick's end. */
  gathering?: InboxBatch;
  run: number;
  /** The number of the last inbox batch main posted to this run, from 1. */
  seq: number;
}

let linkedRun: LinkedRun | undefined;
let startedRun: LinkedRun | undefined;

/** The run that has started, where there is one now. */
export function currentRun(): LinkedRun | undefined {
  return startedRun;
}

/**
 * Messages a run's first batch sends whole (`mainState`), covers
 * (`mainStateChanged`) or sends again from what main last told
 * (`toldAgainEachRun`), as `INBOX` marks each, so one told while no run is
 * linked is not kept for the next.
 */
const SENT_IN_FIRST_BATCH = new Set(
  Object.entries(INBOX).flatMap(([type, { eachRun }]) =>
    eachRun === "first" || eachRun === "covered" || eachRun === "again"
      ? [type]
      : [],
  ),
);

/**
 * Changes of the network's status kept to tell each run again: twice the
 * drops the workspace keeps (`connection-drops.ts`), a start and an end
 * each.
 */
const CONNECTION_NOTES_KEPT = 200;

let inFront: Extract<InboxMessage, { type: "setWorkspaceInFront" }> | undefined;
const connectionNotes: Extract<InboxMessage, { type: "noteConnection" }>[] = [];
let servedCatalog:
  | Extract<InboxMessage, { type: "applyServedAppCatalog" }>
  | undefined;
let servedModelSettings:
  | Extract<InboxMessage, { type: "applyServedModelSettings" }>
  | undefined;

/** Keeps what a run of the host process needs told again from `message`. */
function rememberForRuns(message: InboxMessage): void {
  switch (message.type) {
    case "applyServedAppCatalog": {
      servedCatalog = message;
      return;
    }
    case "applyServedModelSettings": {
      servedModelSettings = message;
      return;
    }
    case "noteConnection": {
      if (connectionNotes.at(-1)?.connected === message.connected) {
        return;
      }
      connectionNotes.push(message);
      if (connectionNotes.length > CONNECTION_NOTES_KEPT) {
        connectionNotes.shift();
      }
      return;
    }
    case "setWorkspaceInFront": {
      inFront = message;
      return;
    }
    case "accountSignedIn":
    case "lookAgainAtBundledMacApps":
    case "mainState":
    case "mainStateChanged":
    case "notePageDownload":
    case "notePageFollowedLink":
    case "notePageKept":
    case "notePageOpenedTab":
    case "notePageRefusedPicker":
    case "notePersonUsedTab":
    case "programSearchPath":
    case "scheduledChatsResume":
    case "videoProviderConnected":
  }
}

/**
 * What main told the workspace that lives in the host's memory, told again
 * to each run: whether a window is in front, the network's changes, and
 * the app catalog and model settings our API served.
 */
function toldAgainEachRun(): InboxMessage[] {
  return [
    ...(inFront ? [inFront] : []),
    ...connectionNotes,
    ...(servedCatalog ? [servedCatalog] : []),
    ...(servedModelSettings ? [servedModelSettings] : []),
  ];
}

/** Messages told while no run was linked that wait for the next. */
const waitingForRun: InboxMessage[] = [];

/** Messages kept until a run has started (`untilStarted` in `INBOX`). */
const waitingForStart: InboxMessage[] = [];

/**
 * Posts `batch` to `run`; where it fails, posts its number again empty,
 * since the host holds every later batch until it has it. Where the run
 * ended before it answered, what is kept until a run has started is kept
 * again. Settles, never failing, once the host has answered the first post
 * or it failed.
 */
function sendBatch(run: LinkedRun, batch: InboxBatch): Promise<void> {
  const failed = (error: unknown) => {
    if (!run.closed.aborted) {
      captureServerException(error);
    }
  };
  return run.client.internal.inbox.post(batch).catch((error: unknown) => {
    failed(error);
    if (run.closed.aborted) {
      endHostRun(run.run);
      for (const message of batch.messages) {
        if (INBOX[message.type].beforeStart === "untilStarted") {
          tellHostRun(message);
        }
      }
      return;
    }
    run.client.internal.inbox
      .post({ messages: [], seq: batch.seq })
      .catch(failed);
  });
}

/** Tells `message` to the linked run in this tick's batch. */
function gatherForRun(run: LinkedRun, message: InboxMessage): void {
  if (run.gathering) {
    run.gathering.messages.push(message);
    return;
  }
  run.seq += 1;
  const batch: InboxBatch = { messages: [message], seq: run.seq };
  run.gathering = batch;
  queueMicrotask(() => {
    run.gathering = undefined;
    void sendBatch(run, batch);
  });
}

/**
 * Tells the host process `message` in this tick's batch, to the started run
 * or, for one that waits only for a run, to the linked one. Told before
 * then, it is kept or dropped as `INBOX` says, and not kept where the next
 * run's first batch sends it anyway (`SENT_IN_FIRST_BATCH`).
 */
function tellHostRun(message: InboxMessage): void {
  const { beforeStart } = INBOX[message.type];
  if (linkedRun && (beforeStart === "wait" || startedRun === linkedRun)) {
    gatherForRun(linkedRun, message);
    return;
  }
  if (beforeStart === "untilStarted") {
    // One page used again and again while no run is up says it once.
    if (!waitingForStart.some((kept) => isEqual(kept, message))) {
      waitingForStart.push(message);
    }
    return;
  }
  if (beforeStart === "wait" && !SENT_IN_FIRST_BATCH.has(message.type)) {
    waitingForRun.push(message);
  }
}

/** Forgets run `run` as linked and as started, once it has ended. */
function endHostRun(run: number): void {
  if (startedRun?.run === run) {
    startedRun = undefined;
  }
  if (linkedRun?.run === run) {
    linkedRun = undefined;
  }
}

onHostEnd(({ run }) => {
  endHostRun(run);
});

/**
 * Links main to run `run` of the host process over `client`, until `closed`
 * fires or the run ends (`onHostEnd`), and posts the run's first inbox
 * batch at once: `state`, all of main's state the host reads synchronously
 * as main has it now (`fullMainState`), what the workspace keeps in memory
 * that main told it before (which window is in front, the network's
 * changes, the served app catalog), then what waited for a run. Settles,
 * never failing, once the run has answered that batch or posting it failed.
 */
export function linkRun({
  client,
  closed,
  run,
  state,
}: {
  client: HostClient;
  closed: AbortSignal;
  run: number;
  state: MainState;
}): Promise<void> {
  const linking: LinkedRun = { client, closed, run, seq: 1 };
  if (startedRun && startedRun.run !== run) {
    startedRun = undefined;
  }
  linkedRun = linking;
  closed.addEventListener(
    "abort",
    () => {
      endHostRun(run);
    },
    { once: true },
  );
  return sendBatch(linking, {
    messages: [
      { state, type: "mainState" },
      ...toldAgainEachRun(),
      ...waitingForRun.splice(0),
    ],
    seq: 1,
  });
}

/**
 * Takes run `run` as started, tells it what was kept until one had, and
 * answers it, where it is the linked one.
 */
export function startLinkedRun(run: number): LinkedRun | undefined {
  if (linkedRun?.run !== run) {
    return undefined;
  }
  startedRun = linkedRun;
  for (const message of waitingForStart.splice(0)) {
    gatherForRun(startedRun, message);
  }
  return startedRun;
}

/** Forgets the run linked and the run started: main reaches neither from here. */
export function forgetRuns(): void {
  linkedRun = undefined;
  startedRun = undefined;
}

/**
 * Whether a run of the host process has started and not ended, so a message
 * told now reaches it whatever `INBOX` says of its type.
 *
 * @testonly
 */
export function isHostRunStarted(): boolean {
  return startedRun !== undefined;
}

/**
 * The number of the last inbox batch main posted to run `run`, which each
 * answer main gives that run is stamped with (`stampInboxSeq`); 0 where it
 * is not the linked run.
 */
export function postedInboxSeq(run: number): number {
  return linkedRun?.run === run ? linkedRun.seq : 0;
}

/**
 * Tells the running workspace something one way. Messages told in one tick
 * go together, and each batch after the one before it, so the workspace
 * applies them in the order they were told. One told before a run started
 * waits for it, is kept until it has, or is dropped, as `INBOX` says of its
 * type. Each
 * run's batches are numbered from 1, and the host applies them in that
 * order (`tellHostRun`).
 */
export function postToHost(message: InboxMessage): void {
  rememberForRuns(message);
  tellHostRun(message);
}
