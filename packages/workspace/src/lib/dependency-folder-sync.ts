import { execFile } from "node:child_process";
import { lstat, mkdir, readdir, rmdir } from "node:fs/promises";
import path from "node:path";

import { systemNote } from "../model-text/notes/system-note";
import {
  CLOUD_SERVICE_NAMES,
  type CloudService,
} from "../schemas/cloud-service";
import { findCloudService } from "./cloud-service";
import { reachOf } from "./permissions/rules";
import { programEnv } from "./program-search-path";
import {
  classifyHostPath,
  type WorkspaceFsLayout,
} from "./workspace-fs-layout";

/**
 * Keeps a dependency folder an install is about to make (`node_modules`,
 * `.venv`) out of cloud sync: tens of thousands of small files a service
 * would otherwise upload, holding up every other file it syncs.
 *
 * The folder is made empty and marked with the extended attributes the
 * services skip a folder by before the install writes into it, wherever it
 * is, so a project moved into a synced folder later stays covered. A folder
 * that already has files is never marked: a service would take a folder it
 * already has off the person's other devices. Where a service syncs the
 * project, the install's output says what happened, so the agent knows.
 */

/** The attributes the services skip a folder by, as `platform` names them. */
export function markAttributes(platform = process.platform): string[] {
  // oxlint-disable-next-line typescript/switch-exhaustiveness-check -- Node's platform list, and only macOS and Linux have attributes to set here
  switch (platform) {
    case "darwin": {
      return [
        // iCloud Drive, macOS 12.3 and later; undocumented by Apple.
        "com.apple.fileprovider.ignore#P",
        // Documented by Dropbox.
        "com.dropbox.ignored",
      ];
    }
    case "linux": {
      return ["user.com.dropbox.ignored"];
    }
    default: {
      return [];
    }
  }
}

/** The services a mark has been seen to keep a folder out of. */
const SKIPPED_BY = new Set<CloudService>(["dropbox", "icloud-drive"]);

/** How the folder is looked at and marked, which tests replace. */
export interface SyncMarks {
  /** Whether this computer has a mark to set. */
  available: boolean;
  has: (folder: string) => Promise<boolean>;
  mark: (folder: string) => Promise<void>;
  serviceOf: (folder: string) => Promise<CloudService | undefined>;
}

function succeeds(program: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(program, args, { env: programEnv(), timeout: 5000 }, (error) => {
      resolve(error === null);
    });
  });
}

/**
 * This computer's marks: the Mac's own `xattr`, and on Linux `setfattr`
 * and `getfattr` where they are installed.
 */
export const HOST_MARKS: SyncMarks = {
  available: markAttributes().length > 0,
  has: (folder) => {
    const [first] = markAttributes();
    if (first === undefined) {
      return Promise.resolve(false);
    }
    return process.platform === "darwin"
      ? succeeds("/usr/bin/xattr", ["-p", first, folder])
      : succeeds("getfattr", ["-n", first, folder]);
  },
  mark: async (folder) => {
    for (const attribute of markAttributes()) {
      await (process.platform === "darwin"
        ? succeeds("/usr/bin/xattr", ["-w", attribute, "1", folder])
        : succeeds("setfattr", ["-n", attribute, "-v", "1", folder]));
    }
  },
  serviceOf: findCloudService,
};

type Entries = "empty" | "files" | "missing" | "not-a-folder";

async function entriesOf(folder: string): Promise<Entries> {
  try {
    const stat = await lstat(folder);
    if (!stat.isDirectory()) {
      return "not-a-folder";
    }
    return (await readdir(folder)).length === 0 ? "empty" : "files";
  } catch {
    return "missing";
  }
}

export interface DependencyFolderGuard {
  /**
   * After the install: marks the folder again where the install replaced
   * a marked one (uv makes a `.venv` anew when it rebuilds one), takes away
   * the empty folder it made when the install wrote nothing there, and
   * gives the note for the command's output, or "".
   */
  finish: () => Promise<string>;
}

/**
 * Whether the chat may make `folder` (a host path), as the rules decide any
 * write: in a folder it reaches that is not read-only, with the folder
 * itself allowed.
 */
export function chatMayMake(
  layout: WorkspaceFsLayout,
  folder: string,
): boolean {
  const held = classifyHostPath(layout, folder);
  return (
    held !== null &&
    !held.escapes &&
    !held.mount.readOnly &&
    reachOf(layout.rules, folder, "write").level === "allow"
  );
}

/**
 * Readies `folder` for an install that may write it. `mayWrite` says
 * whether the chat may make the folder, as the rules decide any write.
 */
export async function keepOutOfSync(
  folder: string,
  { marks = HOST_MARKS, mayWrite }: { marks?: SyncMarks; mayWrite: boolean },
): Promise<DependencyFolderGuard> {
  const [service, before] = await Promise.all([
    marks.serviceOf(path.dirname(folder)),
    entriesOf(folder),
  ]);
  let made = false;
  let marked = false;
  if (marks.available) {
    if (before === "missing" && mayWrite) {
      try {
        await mkdir(folder);
        made = true;
      } catch {
        // The install makes it, unmarked.
      }
    }
    if (made || before === "empty") {
      await marks.mark(folder);
      marked = true;
    }
  }
  const markedBefore =
    marked || (before === "files" && (await marks.has(folder)));

  return {
    finish: async () => {
      const after = await entriesOf(folder);
      if (after === "empty" && made) {
        await rmdir(folder).catch(() => undefined);
        return "";
      }
      if (after !== "files") {
        return "";
      }
      if (markedBefore && !(await marks.has(folder))) {
        await marks.mark(folder);
      }
      // A folder with files before the install was synced or kept out
      // before this command, so there is nothing new to say of it.
      if (service === undefined || before === "files") {
        return "";
      }
      const name = path.basename(folder);
      const serviceName = CLOUD_SERVICE_NAMES[service];
      return marked && SKIPPED_BY.has(service)
        ? systemNote`
            \`${name}\` is kept out of ${serviceName}, which syncs this folder.
          `
        : systemNote`
            ${serviceName} syncs this folder, so \`${name}\` can upload with it. Install, build and run from a copy in your work folder instead.
          `;
    },
  };
}
