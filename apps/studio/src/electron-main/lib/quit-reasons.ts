import type { MessageBoxOptions } from "electron";

import { quitPrompt } from "./quit-prompt";

/** One reason quitting now costs something, as the quit's question names it (`quitPrompt`). */
export type QuitReason =
  /** Chats with an agent at work. */
  | { count: number; kind: "chats" }
  /** Downloads still running, by name. */
  | { kind: "downloads"; names: string[] }
  /** Jobs a chat left running, by name (`jobNamesOf`). */
  | { kind: "jobs"; names: string[] }
  /** Scheduled chats this computer runs, which wait for the next launch. */
  | { count: number; kind: "scheduled" }
  /** Files open in an editor with changes not saved, by name, and whether any is being saved still. */
  | { areSavesUnderWay: boolean; kind: "unsavedFiles"; names: string[] }
  /** One of the launch's upgrades of the workspace folder running. */
  | { kind: "updating" }
  /** Scheduled chats whose run has come and waits to start. */
  | { count: number; kind: "waiting" };

/** What a reader of reasons is asked with: whether a person started the quit (`isQuitByPerson`). */
type QuitAsk = { byPerson: boolean };

/**
 * A reason a part of main holds for as long as it lasts, or a reader asked
 * at each quit for the reasons it knows of then.
 */
type QuitReasonSource =
  | QuitReason
  | ((ask: QuitAsk) => Promise<QuitReason[]> | QuitReason[]);

/** Main's one list of what quitting now would cost, each entry added by the part it belongs to. */
const sources = new Set<{ source: QuitReasonSource }>();

/** Adds `source` to the list. Answers a function that takes it out again. */
export function addQuitReason(source: QuitReasonSource): () => void {
  const entry = { source };
  sources.add(entry);
  return () => {
    sources.delete(entry);
  };
}

/** Runs `run` with `reason` on the list until it settles. */
export async function withQuitReason<T>(
  reason: QuitReason,
  run: () => Promise<T>,
): Promise<T> {
  const remove = addQuitReason(reason);
  try {
    return await run();
  } finally {
    remove();
  }
}

/**
 * Every reason on the list now, each reader asked at once. A reader that
 * throws adds none and is reported (`capture`), so one that fails or does
 * not answer in time never keeps the quit from going ahead.
 */
export async function readQuitReasons(
  ask: QuitAsk,
  capture: (error: unknown) => void,
): Promise<QuitReason[]> {
  const read = await Promise.all(
    [...sources].map(async ({ source }) => {
      if (typeof source !== "function") {
        return [source];
      }
      try {
        return await source(ask);
      } catch (error) {
        capture(error);
        return [];
      }
    }),
  );
  return read.flat();
}

/** The quit question's words and button for `reasons`, or nothing when they cost nothing. */
export function quitPromptFor(reasons: readonly QuitReason[]) {
  let chatCount = 0;
  let scheduledCount = 0;
  const downloadNames: string[] = [];
  const jobNames: string[] = [];
  const unsavedFileNames: string[] = [];
  let areSavesUnderWay = false;
  let updating = false;
  let waitingCount = 0;
  for (const reason of reasons) {
    switch (reason.kind) {
      case "chats":
        chatCount += reason.count;
        break;
      case "downloads":
        downloadNames.push(...reason.names);
        break;
      case "jobs":
        jobNames.push(...reason.names);
        break;
      case "scheduled":
        scheduledCount += reason.count;
        break;
      case "unsavedFiles":
        unsavedFileNames.push(...reason.names);
        areSavesUnderWay ||= reason.areSavesUnderWay;
        break;
      case "updating":
        updating = true;
        break;
      case "waiting":
        waitingCount += reason.count;
        break;
    }
  }
  return quitPrompt({
    chatCount,
    downloadNames,
    jobNames,
    scheduledCount,
    areSavesUnderWay,
    unsavedFileNames,
    updating,
    waitingCount,
  });
}

/**
 * The one quit question: asks with the words for every reason on the list
 * (`showQuestion`, answering the button chosen), and answers whether the
 * quit may go ahead, at once where nothing is on it.
 */
export async function confirmQuit({
  ask,
  capture,
  showQuestion,
}: {
  ask: QuitAsk;
  capture: (error: unknown) => void;
  showQuestion: (options: MessageBoxOptions) => Promise<number>;
}): Promise<boolean> {
  const prompt = quitPromptFor(await readQuitReasons(ask, capture));
  if (!prompt) {
    return true;
  }
  const { confirm, ...words } = prompt;
  const response = await showQuestion({
    ...words,
    buttons: ["Cancel", confirm],
    cancelId: 0,
    defaultId: 0,
    noLink: true,
    type: "warning",
  });
  return response === 1;
}
