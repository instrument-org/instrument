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
import {
  classifyHostPath,
  type WorkspaceFsLayout,
} from "./workspace-fs-layout";

/**
 * Keeps a dependency folder an install is about to make (`node_modules`,
 * `.venv`) out of the cloud service that syncs its project: tens of
 * thousands of small files that service would otherwise upload, holding up
 * every other file it syncs.
 *
 * A service that skips a folder by an extended attribute gets the folder
 * made empty and marked before the install writes into it. A folder that
 * already has files is never marked: the service would take a folder it
 * already has off the person's other devices. The install's output says
 * what happened, so the agent knows the folder syncs.
 */

/** The extended attribute each service skips a folder by. */
export const SKIP_ATTRIBUTES: Partial<Record<CloudService, string>> = {
  // macOS 12.3 and later; undocumented by Apple.
  "icloud-drive": "com.apple.fileprovider.ignore#P",
  // Documented by Dropbox.
  dropbox: "com.dropbox.ignored",
};

/** How the folder is looked at and marked, which tests replace. */
export interface SyncMarks {
  has: (folder: string, attribute: string) => Promise<boolean>;
  mark: (folder: string, attribute: string) => Promise<void>;
  serviceOf: (folder: string) => Promise<CloudService | undefined>;
}

function runXattr(args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    execFile("/usr/bin/xattr", args, { timeout: 5000 }, (error) => {
      resolve(error === null);
    });
  });
}

/** The Mac's own `xattr`; every service with an attribute is a Mac one. */
export const MAC_MARKS: SyncMarks = {
  has: (folder, attribute) => runXattr(["-p", attribute, folder]),
  mark: async (folder, attribute) => {
    await runXattr(["-w", attribute, "1", folder]);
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
   * one that was kept out (uv makes a `.venv` anew when it rebuilds one),
   * takes away the empty folder it made when the install wrote nothing
   * there, and gives the line for the command's output, or "".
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
 * Readies `folder` for an install that may write it, when a cloud service
 * syncs the folder it is in; undefined where none does. `mayWrite` says
 * whether the chat may make the folder, as the rules decide any write.
 */
export async function keepOutOfSync(
  folder: string,
  { marks = MAC_MARKS, mayWrite }: { marks?: SyncMarks; mayWrite: boolean },
): Promise<DependencyFolderGuard | undefined> {
  const service = await marks.serviceOf(path.dirname(folder));
  if (service === undefined) {
    return undefined;
  }
  const attribute = SKIP_ATTRIBUTES[service];
  const name = path.basename(folder);
  const serviceName = CLOUD_SERVICE_NAMES[service];
  const before = await entriesOf(folder);

  if (attribute === undefined) {
    return {
      finish: async () =>
        (await entriesOf(folder)) === "files"
          ? systemNote`
              ${serviceName} syncs this folder, so \`${name}\` uploads with it. Install, build and run from a copy in your work folder instead.
            `
          : "",
    };
  }

  let made = false;
  let keptOut = false;
  if (before === "missing" && mayWrite) {
    try {
      await mkdir(folder);
      made = true;
    } catch {
      // The install makes it, unmarked, and the line below says so.
    }
  }
  if (made || before === "empty") {
    await marks.mark(folder, attribute);
    keptOut = true;
  }
  const markedBefore =
    keptOut || (before === "files" && (await marks.has(folder, attribute)));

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
      if (markedBefore) {
        if (!(await marks.has(folder, attribute))) {
          await marks.mark(folder, attribute);
        }
        return keptOut
          ? systemNote`
              \`${name}\` is kept out of ${serviceName}, which syncs this folder.
            `
          : "";
      }
      return before === "files"
        ? systemNote`
            \`${name}\` here syncs with ${serviceName}. To keep it out, delete it and install again.
          `
        : systemNote`
            ${serviceName} syncs this folder, so \`${name}\` uploads with it. Install, build and run from a copy in your work folder instead.
          `;
    },
  };
}
