import { logger as log } from "@/electron-main/lib/electron-logger";
import { randomUUID } from "node:crypto";

/**
 * The private session: what every private window shares, as every Incognito
 * window shares Chromium's one off-the-record profile. It starts with the
 * first private window and ends when the last one closes or the app quits.
 * Its browser partition, its chats and their work folders last only as long
 * as it does (`docs/plans/private-window.md`).
 *
 * The parts that keep something for the session register a step to run at
 * its start or its end, so this module names none of them: the browser
 * clears its partition, the workspace deletes the private chats.
 */
type Step = (partition: string) => Promise<void> | void;

let current: { partition: string; started: Promise<void> } | undefined;
/** The end steps of the sessions before, which clear folders every session uses. */
let ended: Promise<void> = Promise.resolve();
const startSteps: Step[] = [];
const endSteps: Step[] = [];

/** Runs `step` as each private session starts, before any page loads in it. */
export function onPrivateSessionStart(step: Step): void {
  startSteps.push(step);
}

/** Runs `step` as each private session ends. */
export function onPrivateSessionEnd(step: Step): void {
  endSteps.push(step);
}

/** Whether a private session is under way. */
export function hasPrivateSession(): boolean {
  return current !== undefined;
}

/**
 * The private session's browser partition, starting a session when none is
 * under way. In memory (no `persist:`), and fresh for each session, since
 * Electron frees an in-memory partition only at quit.
 */
export function privatePartition(): string {
  return startPrivateSession().partition;
}

/**
 * Starts the private session if none is under way, and answers once the one
 * before has finished ending and every start step has run.
 */
export function privateSessionReady(): Promise<void> {
  return startPrivateSession().started;
}

function startPrivateSession(): { partition: string; started: Promise<void> } {
  if (current) {
    return current;
  }
  const partition = `private-${randomUUID()}`;
  current = {
    partition,
    started: ended.then(() => runSteps(startSteps, partition, "start")),
  };
  return current;
}

/**
 * Ends the private session, if one is under way: runs every end step, each
 * on its own, so one that fails leaves the rest to run. A launch after a
 * crash removes what an end never got to.
 */
export async function endPrivateSession(): Promise<void> {
  const ending = current;
  if (!ending) {
    return;
  }
  current = undefined;
  ended = ending.started.then(() =>
    runSteps(endSteps, ending.partition, "end"),
  );
  await ended;
}

async function runSteps(
  steps: readonly Step[],
  partition: string,
  stage: "end" | "start",
): Promise<void> {
  await Promise.all(
    steps.map(async (step) => {
      try {
        await step(partition);
      } catch (error) {
        log.error(`A private session ${stage} step failed`, error);
      }
    }),
  );
}
