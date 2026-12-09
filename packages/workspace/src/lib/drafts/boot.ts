import { convertBetaDrafts, type DraftsMigration } from "./migrate";
import { moveTopLevelDrafts } from "./move-in";

export interface DraftsSettled {
  /** The beta's drafts converted where they are. */
  converted: DraftsMigration;
  /** The drafts a build before kept in the top-level `Drafts/`, moved in. */
  movedIn: DraftsMigration;
}

/**
 * Puts the workspace's drafts in order, as the app does at each launch before
 * a window reads one: the drafts a build before kept in the top-level
 * `Drafts/` are moved into `.instrument/drafts/`, and then the drafts an
 * early beta left there in its own shape are converted.
 *
 * A send the app was interrupted partway through is settled later, once the
 * local copy of the records has taken in what the workspace folder had
 * (`settleSentDrafts`), by the drafts' writer.
 *
 * The days in the folder names are read in this computer's own zone, which
 * is the zone the person opening the folder is in.
 */
export async function settleDrafts({
  machineDir,
  rootDir,
}: {
  /** This computer's folder for the workspace, for the paths a move rewrites. */
  machineDir: string;
  rootDir: string;
}): Promise<DraftsSettled> {
  const movedIn = moveTopLevelDrafts({ machineDir, rootDir });
  const converted = await convertBetaDrafts({
    rootDir,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  return { converted, movedIn };
}
