import type { Stats } from "node:fs";

import type { CloudService } from "../schemas/cloud-service";
import type { FinderEntry } from "../schemas/finder-entry";

/**
 * What the system says of the person's files and drives, and of the apps
 * that keep them, beyond what reading the disk answers. Each member is absent where
 * the process has none.
 */
export interface HostFiles {
  /**
   * The folder the person chooses in the system's own panel, or null when
   * they cancel. macOS opens a folder it guards to the app for good once the
   * person chooses it there. The panel opens at `startingAt`, with `message`
   * above its list and `buttonLabel` on its button, on the window `window`
   * names by its `webContents` id, or the one in front with none. Absent
   * where no app is behind the workspace.
   */
  chooseFolder?: (asked: {
    buttonLabel: string;
    message: string;
    startingAt: string;
    window?: number;
  }) => Promise<null | string>;
  /**
   * What the system's file manager calls each drive at `roots` (`C:\`), by
   * its root, for the Files sidebar's Locations: "Local Disk (C:)" on
   * Windows. Answers within a moment with what it knows, so the sidebar never
   * waits on the system; a root it does not name yet goes by its letter.
   * Absent off Windows, where a disk is named by the folder it is mounted at.
   */
  driveNames?: (roots: string[]) => Promise<Record<string, string>>;
  /** Desktop decoration after the default output folder exists. */
  ensureOutputFolderIcon?: (folderPath: string) => Promise<void>;
  /**
   * What the Finder knows about a folder's entries beyond what `stat` says
   * (packages, hidden extensions, hidden entries), for the file browser's
   * listing. Absent off macOS and in builds without the Mac module.
   */
  finderEntries?: (folder: string) => Promise<FinderEntry[]>;
  /**
   * Where the file or folder with an id (its inode number, or its file id on
   * Windows) is now, on the disk `folder` is on: the disk's own answer, with no
   * search. Undefined for one deleted or in the Trash, and on a disk that
   * finds none by id. Absent on Linux, which has no way to ask.
   */
  pathOfFileId?: (
    folder: string,
    fileId: string,
  ) => Promise<string | undefined>;
  /**
   * Where a Finder alias leads, for the file browser to follow one as it
   * follows a symbolic link; undefined for a path that is not an alias.
   * Absent off macOS and in builds without the Mac module.
   */
  resolveAlias?: (path: string) => Promise<string | undefined>;
  /**
   * Whether the person's own views of this computer keep a file or folder
   * closed: the app's own data (each workspace's keys, sign-ins and browser
   * profiles, its records), which the channel the viewers read files
   * through refuses too. Files leaves such an entry out of a listing, and
   * answers such a folder as refused by the app. Absent, nothing is.
   */
  isRefusedFile?: (hostPath: string) => Promise<boolean>;
  /**
   * Where macOS stands on the app reaching a Mac app: Calendar, Reminders,
   * Contacts and Photos by their own privacy settings, any other app by
   * whether it may be controlled. `request` raises the system's prompt when nobody has
   * answered it, and waits for the answer. `automation` asks whether an app
   * whose data has a setting of its own may be controlled (Photos' search),
   * opening it hidden first where it isn't running unless `opens` is false.
   * `unknown` where macOS can't say now (an app it only answers for while it
   * runs); absent off macOS.
   */
  macAppAccess?: (
    app: { bundleId: string; name: string },
    options: { automation?: true; opens?: false; request: boolean },
  ) => Promise<"allowed" | "denied" | "not-asked" | "unknown">;
  /**
   * Whether one of macOS's own permission prompts is on screen now, as the
   * window list says: what a look the system holds is waiting on. Absent off
   * macOS.
   */
  macosPromptOnScreen?: () => Promise<boolean>;
  /**
   * Asks the service syncing a folder to download a file it keeps by name
   * only, without reading it, and answers once asked. Absent, nothing asks.
   */
  requestDownload?: (file: string) => Promise<void>;
  /**
   * The cloud service syncing the folder a path is in (`cloudServiceOf` on
   * this computer), which `filePresence` asks to tell a file not delivered
   * yet from one that is gone. Absent, no folder is taken for a synced one.
   */
  cloudServiceOf?: (file: string) => CloudService | undefined;
  /**
   * Whether a file is on this computer by name only, read from its own flag
   * (macOS's `SF_DATALESS`) without downloading it, given the stats a look
   * just read. Absent, its block count alone tells (`keptByNameOnly`).
   */
  isDataless?: (file: string, stats: Stats) => boolean;
}
