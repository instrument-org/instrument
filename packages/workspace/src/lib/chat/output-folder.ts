import {
  APP_FLAVOR,
  APP_NAME,
  type AppFlavor,
  HOME_FOLDERS,
  homeFoldersOf,
} from "@instrument-org/shared";
import fs from "node:fs/promises";
import path from "node:path";

import { FILES_FOLDER_NAME } from "../../constants";
import { homeFolder, testCopy } from "../test-copy";
import { hasWorkspaceConfig } from "../workspace-config";
import { workspacePlaces } from "../workspace-places";

/** Creates the output folder if it is not there yet, answering whether it made it now. */
export async function ensureOutputFolder(): Promise<boolean> {
  return (
    (await fs.mkdir(outputFolderPath(), { recursive: true })) !== undefined
  );
}

/**
 * The flavor's Instrument folder in the home folder (`HOME_FOLDERS`,
 * `~/Instrument` for the app people install): where finished work goes while
 * the workspace is kept in the app's own data, and the folder suggested when
 * the person picks where to keep their Instrument folder.
 *
 * The home folder rather than Documents, which macOS asks the person about
 * before any program reads or writes in it. That question used to arrive on
 * the first launch's first screen, before anything had said what the folder
 * was for, and the folder-icon step waited behind it.
 */
export function instrumentFolderUnchosen(): string {
  return path.join(homeFolder(), HOME_FOLDERS.instrument);
}

/**
 * Where the app people install put finished work before the home folder:
 * `Instrument` in Documents. An install that has this folder keeps using it,
 * so its finished work does not split across two folders; the app decides
 * that where it can tell this is not a first launch (`unchosenOutputFolder`).
 * Nothing for a development run or a preview, which would otherwise take the
 * installed app's folder for their own, unless it is a test copy in its own
 * folder: its home folder is a stand-in, and it looks for its own flavor's
 * folder there.
 */
export function instrumentFolderInDocuments(
  flavor: AppFlavor = APP_FLAVOR,
): string | undefined {
  if (flavor.kind === "release") {
    return path.join(homeFolder(), "Documents", APP_NAME);
  }
  return testCopy()?.folder
    ? path.join(homeFolder(), "Documents", homeFoldersOf(flavor).instrument)
    : undefined;
}

/** The output folder this process names without the workspace's config ({@link setOutputFolderHere}). */
let outputDirHere: string | undefined;

/**
 * Says where the output folder is in a process with no workspace config to
 * read it from: main, where the workspace runs in its host process.
 */
export function setOutputFolderHere(dir: string): void {
  outputDirHere = dir;
}

/**
 * Where everything Instrument makes lands when nobody said where, created on
 * first use and reached by every chat (see folder-reach.ts), so a task can be
 * handed it like any other folder and the user can find it in the Finder
 * like any other folder: the workspace's own folder once the person picked
 * one, or the folder the app names for a workspace in its own data (the
 * config's `outputDir` in both cases, or {@link setOutputFolderHere}'s), and
 * otherwise {@link instrumentFolderUnchosen}.
 */
export function outputFolderPath(): string {
  return (
    outputDirHere ??
    (hasWorkspaceConfig() ? workspacePlaces().outputDir : undefined) ??
    instrumentFolderUnchosen()
  );
}

/**
 * The user's Files folder at the top of their Instrument folder: what the
 * agents made for them, in folders the agents name for the work.
 */
export function filesFolderPath(): string {
  return path.join(outputFolderPath(), FILES_FOLDER_NAME);
}
