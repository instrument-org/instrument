import { type LostFolder } from "@/shared/setup";

import { type OpenWorkspace } from "@instrument-org/workspace/launch";

/**
 * Where the workspace this process runs is, in its one order: no folder yet
 * (a first launch, or a folder that went missing, with where it was), then
 * placed in a folder, then started. A launch begins at the first or the
 * second; the only ways on are placing and starting.
 */
export type WorkspaceRun =
  | {
      kind: "unplaced";
      /** The local id it will be registered under. */
      id: string;
      /** The folder it had, or one picked for it since, that can't be opened, and why. */
      lost?: LostFolder;
      /** This computer's folder for it, where the window's session already is. */
      machineDir: string;
    }
  | { kind: "placed"; workspace: OpenWorkspace }
  // It runs in its host process, which main reaches a run of the host at a
  // time (`hostClient`).
  | { kind: "started"; workspace: OpenWorkspace };

let run: undefined | WorkspaceRun;

// The folder this launch opened with no `.instrument/` in it, for Help.
let openedWithoutRecords: string | undefined;

/** Records that the launch opened `dir` with nothing the app kept there (`no-records`). */
export function noteOpenedWithoutRecords(dir: string): void {
  openedWithoutRecords = dir;
}

/** The folder this launch opened with nothing the app kept there, if it did. */
export function getOpenedWithoutRecords(): string | undefined {
  return openedWithoutRecords;
}

/** Where the launch leaves the workspace, before any store opens (`setup-environment.ts`). */
export function beginWorkspaceRun(
  first: Extract<WorkspaceRun, { kind: "placed" | "unplaced" }>,
): void {
  run = first;
}

export function getWorkspaceRun(): WorkspaceRun {
  if (!run) {
    throw new Error(
      "The workspace was read before setup-environment resolved it",
    );
  }
  return run;
}

/**
 * Has setup wait for `lost`, a folder picked for an unplaced workspace that
 * can't be opened yet, as it waits for one the launch couldn't open.
 */
export function waitForFolder(lost: LostFolder): void {
  const current = getWorkspaceRun();
  if (current.kind !== "unplaced") {
    throw new Error("The workspace has a folder");
  }
  run = { ...current, lost };
}

/** Gives an unplaced workspace its folder (`placeWorkspace`). */
export function placeRun(workspace: OpenWorkspace): void {
  if (getWorkspaceRun().kind !== "unplaced") {
    throw new Error("The workspace has a folder");
  }
  run = { kind: "placed", workspace };
}

/** The placed workspace's start under way (`startWorkspace`), until it settles. */
let starting: Promise<void> | undefined;

/**
 * Records that the placed workspace's start is under way, until `start`
 * settles, done or failed (`whenStartSettled`). The launch puts its windows
 * up while the workspace starts, and what a window asks of the workspace's
 * stores in main before then waits for it.
 */
export function noteStarting(start: Promise<unknown>): void {
  const settled = start.then(
    () => undefined,
    () => undefined,
  );
  starting = settled;
  void settled.then(() => {
    if (starting === settled) {
      starting = undefined;
    }
  });
}

/**
 * Settles once no start of the workspace is under way (`noteStarting`): at
 * once where none is, as before setup places the workspace.
 */
export function whenStartSettled(): Promise<void> {
  return starting ?? Promise.resolve();
}

/** Records the placed workspace as running (`startWorkspace`). */
export function startRun(): void {
  const current = getWorkspaceRun();
  if (current.kind !== "placed") {
    throw new Error(`A workspace ${current.kind} can't start`);
  }
  run = { kind: "started", workspace: current.workspace };
}

/**
 * The workspace this process runs, once it has a folder. A read before that
 * would put a store in the wrong folder, so it throws instead.
 */
export function getResolvedWorkspace(): OpenWorkspace {
  const current = getWorkspaceRun();
  if (current.kind === "unplaced") {
    throw new Error("The workspace was read before setup placed it");
  }
  return current.workspace;
}

/**
 * The local id and machine folder of the workspace this process runs,
 * placed or not: what is this computer's own about it is there from the
 * start of a first launch.
 */
export function getLocalWorkspace(): { id: string; machineDir: string } {
  const current = getWorkspaceRun();
  return current.kind === "unplaced" ? current : current.workspace;
}
