import { type SyncedStore } from "@instrument-org/workspace/synced-stores";
import { z } from "zod";

/**
 * That the Getting started project was made in a workspace, kept in the
 * `onboarding` synced store (`.instrument/devices/<device>/onboarding.jsonl`)
 * under one key, so every computer on the workspace reads it and none makes
 * the project a second time, whatever the person did with it since. A key
 * is there or it is not: a value this build cannot read still says it was
 * made. Only the debug page's Make again writes it once it is there.
 *
 * A store of its own rather than a key in the projects store, whose readers
 * take every key as a project's id: a build that does not know `onboarding`
 * never opens it, and its copier passes over the file.
 */
export const GETTING_STARTED_KEY = "getting-started";

/** What the record says: the project made, and its drafts, which Make again takes back where they were never sent. */
const MadeSchema = z.looseObject({
  /**
   * The computers using the workspace when it was made, by device id: each
   * puts the project in its own sidebar once (`isOwedHere`), and a computer
   * that joins the workspace later never does. None from a build before
   * this field.
   */
  computers: z.array(z.string()).optional(),
  /** The drafts made for its groups, by id. */
  drafts: z.array(z.string()),
  /** Each draft's tab group, by name, for another computer to list. None from a build before this field. */
  groups: z.array(z.object({ draft: z.string(), name: z.string() })).optional(),
  /** The project, by id. */
  project: z.string(),
});

export type GettingStartedMade = z.output<typeof MadeSchema>;

/** Whether Getting started was made in the workspace, here or on another computer. */
export function isGettingStartedMade(store: Pick<SyncedStore, "get">): boolean {
  return store.get(GETTING_STARTED_KEY) !== undefined;
}

/** What was made last, where this build can read it. */
export function gettingStartedMade(
  store: Pick<SyncedStore, "get">,
): GettingStartedMade | undefined {
  return MadeSchema.safeParse(store.get(GETTING_STARTED_KEY)).data;
}

/**
 * Records what was made, and that the computer making it showed it, answered
 * once it is on disk.
 */
export function recordGettingStartedMade(
  store: Pick<SyncedStore, "apply">,
  made: GettingStartedMade,
  device: string,
): Promise<void> {
  return store.apply([
    { key: GETTING_STARTED_KEY, t: "set", value: made },
    { key: shownKey(device), t: "set", value: true },
  ]);
}

/**
 * The key saying a computer put Getting started in its sidebar, written by
 * that computer, so a project it unpinned stays unpinned.
 */
function shownKey(device: string) {
  return `shown:${device}`;
}

/**
 * Whether this computer still owes the person Getting started in its
 * sidebar: it was using the workspace when another computer made it, and
 * has not shown it since.
 */
export function isOwedHere(
  store: Pick<SyncedStore, "get">,
  device: string,
): boolean {
  return (
    gettingStartedMade(store)?.computers?.includes(device) === true &&
    store.get(shownKey(device)) === undefined
  );
}

/** Records that this computer showed Getting started, answered once it is on disk. */
export function recordShownHere(
  store: Pick<SyncedStore, "apply">,
  device: string,
): Promise<void> {
  return store.apply([{ key: shownKey(device), t: "set", value: true }]);
}
