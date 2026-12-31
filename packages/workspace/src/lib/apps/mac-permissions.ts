import os from "node:os";
import path from "node:path";

import { isEqual } from "radashi";
import { z } from "zod";

import { listFolder } from "../chat/folder-look";
import { type HostFiles } from "../host-files";
import { type MacAppDefinition, type MacAppPermission } from "../mac-apps/tool";
import { folderOfApp, macAppStatus } from "../permissions/macos";
import { report } from "../reporter";
import { appListChanged } from "./changed";

/**
 * What macOS asks about for a Mac app's tools, one permission at a time
 * (`MacAppDefinition.permissions`): where each stands, and asking for it.
 */

export const MacPermissionsSchema = z.array(
  z.object({
    /** What it lets the person's chats do. */
    allows: z.string(),
    id: z.string(),
    /** The app macOS names for it, which its switch in System Settings is under. */
    macosName: z.string(),
    /** The folder the person chooses for it, or the app's data, or controlling an app. */
    needs: z.enum(["control", "data", "folder"]),
    /**
     * `asking` while macOS's prompt or the folder panel waits on the person.
     * Controlling an app that is closed and was never seen allowed is
     * `not-asked`, since asking is what finds out. `unknown` is a look that
     * failed: at an app's data, or in a folder the account can't read.
     */
    status: z.enum(["allowed", "asking", "denied", "not-asked", "unknown"]),
  }),
);

export type MacPermissions = z.output<typeof MacPermissionsSchema>;

type Status = MacPermissions[number]["status"];

/** What the panel needs of the app behind the workspace, and the window it opens on. */
interface Asked {
  files: Pick<HostFiles, "chooseFolder">;
  window: number | undefined;
}

/** What is being asked of the person now, by app and permission. */
const asking = new Set<string>();

const keyOf = (app: MacAppDefinition, { id }: MacAppPermission) =>
  `${app.server} ${id}`;

/** The folder the permission is for, with what is in it, where it is for one. */
function folderFor(
  app: MacAppDefinition,
  { needs }: MacAppPermission,
): undefined | { holds: string; path: string } {
  if (needs === "app") {
    const own = folderOfApp(app);
    return own && { holds: own.app.holds, path: own.path };
  }
  return typeof needs === "object" && "folder" in needs
    ? { holds: needs.holds, path: path.join(os.homedir(), needs.folder) }
    : undefined;
}

/** Where a folder stands. One that isn't there has nothing for macOS to keep closed. */
async function folderStatus(folder: string): Promise<Status> {
  const looked = await listFolder(folder);
  return looked === "system"
    ? "not-asked"
    : looked === "account"
      ? "unknown"
      : "allowed";
}

/**
 * What macOS says of a permission that is no folder: asked of the person
 * where `how` is `asks`, and where it `opens`, of an app started hidden to be
 * told of, where a look leaves it closed.
 */
function askedOfMacos(
  app: MacAppDefinition,
  { needs }: MacAppPermission,
  how: "asks" | "looks" | "opens",
): Promise<Status> {
  const options =
    how === "asks"
      ? { request: true }
      : how === "looks"
        ? ({ opens: false } as const)
        : {};
  if (needs === "control") {
    return macAppStatus(app, { ...options, automation: true });
  }
  if (typeof needs === "object" && "control" in needs) {
    return macAppStatus(needs.control, options);
  }
  // One with nothing to show is started to be asked about.
  return macAppStatus(
    app,
    app.faceless && how !== "asks" ? { automation: true } : options,
  );
}

/** Where the permission stands, looked at without asking the person. */
async function standsNow(
  app: MacAppDefinition,
  permission: MacAppPermission,
  how: "looks" | "opens" = "looks",
): Promise<Status> {
  const folder = folderFor(app, permission);
  if (folder !== undefined) {
    return folderStatus(folder.path);
  }
  const status = await askedOfMacos(app, permission, how);
  return status === "unknown" && keptBy(app, permission) === "control"
    ? "not-asked"
    : status;
}

/** What macOS keeps for the permission: a folder, the app's data, or controlling an app. */
function keptBy(
  app: MacAppDefinition,
  permission: MacAppPermission,
): MacPermissions[number]["needs"] {
  return folderFor(app, permission) !== undefined
    ? "folder"
    : permission.needs === "app" && app.through === "helper"
      ? "data"
      : "control";
}

/**
 * Where each of the app's permissions stands now. It asks the person nothing
 * and opens no app they would see.
 */
export function permissionStandings(
  app: MacAppDefinition,
): Promise<MacPermissions> {
  return Promise.all(
    (app.permissions ?? []).map(async (permission) => {
      const { allows, id, needs } = permission;
      const other =
        typeof needs === "object" && "control" in needs
          ? needs.control.name
          : undefined;
      return {
        allows,
        id,
        macosName: other ?? app.macosName ?? app.name,
        needs: keptBy(app, permission),
        status: asking.has(keyOf(app, permission))
          ? ("asking" as const)
          : await standsNow(app, permission),
      };
    }),
  );
}

/**
 * Asks the person for one of the app's permissions and waits for their
 * answer: macOS's prompt where nobody has answered it, or the Mac's folder
 * panel at a folder it keeps closed. One already allowed asks nothing.
 */
export async function askPermission(
  app: MacAppDefinition,
  permission: MacAppPermission,
  { files, window }: Asked,
): Promise<{ otherFolder?: true }> {
  const key = keyOf(app, permission);
  asking.add(key);
  appListChanged();
  try {
    const folder = folderFor(app, permission);
    if (folder === undefined) {
      await askedOfMacos(app, permission, "asks");
      return {};
    }
    if ((await folderStatus(folder.path)) !== "not-asked") {
      return {};
    }
    const chosen = await files.chooseFolder?.({
      buttonLabel: "Allow",
      message: `Press Allow to let Instrument read your ${folder.holds}.`,
      startingAt: folder.path,
      ...(window !== undefined && { window }),
    });
    return typeof chosen === "string" &&
      chosen !== folder.path &&
      (await folderStatus(folder.path)) === "not-asked"
      ? { otherFolder: true }
      : {};
  } finally {
    asking.delete(key);
    appListChanged();
  }
}

/**
 * Asks for what the app's tools need past what connected it, each once the
 * one before is answered, whatever the answer was. Returns at once: the
 * app's page shows each as it is asked (`permissionStandings`).
 */
export function askFurtherPermissions(
  app: MacAppDefinition,
  asked: Asked,
): void {
  const [, ...further] = app.permissions ?? [];
  void (async () => {
    for (const permission of further) {
      // One allowed before is looked at first, its app opened to be sure of
      // it, so the page shows nothing asked that isn't.
      if (
        (await standsNow(app, permission)) === "allowed" &&
        (await standsNow(app, permission, "opens")) === "allowed"
      ) {
        continue;
      }
      await askPermission(app, permission, asked);
    }
  })().catch((error: unknown) => {
    report(error);
  });
}

/** The apps whose permissions a page shows, with how many show them and how they last stood. */
const shown = new Map<
  MacAppDefinition,
  { last: MacPermissions | undefined; pages: number }
>();

/** Says a page shows the app's permissions, so they are looked at again as the person comes back to Instrument. Answers what ends it. */
export function showingPermissions(app: MacAppDefinition): () => void {
  const page = shown.get(app) ?? { last: undefined, pages: 0 };
  page.pages += 1;
  shown.set(app, page);
  return () => {
    page.pages -= 1;
    if (page.pages === 0) {
      shown.delete(app);
    }
  };
}

/** Looks again at the permissions a page shows, which macOS sends no word of. Answers whether any moved. */
export async function lookAgainAtShownPermissions(): Promise<boolean> {
  const moved = await Promise.all(
    [...shown].map(async ([app, page]) => {
      const now = await permissionStandings(app);
      const before = page.last;
      page.last = now;
      return !isEqual(before, now);
    }),
  );
  return moved.includes(true);
}
