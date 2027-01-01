import path from "node:path";

import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";

import { connectionsFileIn } from "../apps/stored-connections";
import { projectFoldersFileIn } from "../chat/project-folders-file";
import { setAsideDamagedRecord } from "../json-record-file";
import { MODEL_CACHE_FILES } from "../model-access/model-caches";

/**
 * Sets aside each of the workspace's own JSON files on this computer that is
 * not JSON, as a power cut can leave one, so it is saved to again: an update
 * refuses a file it can't read (`updateJsonRecord`), at every launch after.
 * Called once as the host starts, before anything reads them. A file that
 * can't be opened now may be whole, and is left. Not `permissions.json`,
 * which closes everything until the person resets it, since what it closed is
 * unknown.
 */
export async function setAsideDamagedRecords({
  userDataDir,
  workspaceMachineDir,
}: {
  userDataDir: string;
  workspaceMachineDir: string;
}): Promise<void> {
  const { agentState, feedbackOffers, macosAllowed, ratingCards, videoJobs } =
    WORKSPACE_MACHINE_ENTRIES;
  const files = [
    ...[agentState, feedbackOffers, macosAllowed, ratingCards, videoJobs].map(
      (name) => path.join(workspaceMachineDir, name),
    ),
    connectionsFileIn(workspaceMachineDir),
    projectFoldersFileIn(workspaceMachineDir),
    ...Object.values(MODEL_CACHE_FILES).map((name) =>
      path.join(userDataDir, name),
    ),
  ];
  await Promise.all(
    files.map(async (file) => {
      try {
        const aside = await setAsideDamagedRecord(file);
        if (aside !== undefined) {
          console.error(`Kept ${file}, which is not JSON, as ${aside}`);
        }
      } catch (error) {
        console.error(`Can't set aside ${file}, which is not JSON`, error);
      }
    }),
  );
}
