import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

import type { ExtensionAccess } from "@/electron-main/stores/workspace/browser-extensions";

import { parseManifest, unpackPackage } from "./extension-package";
import { accessOf, newAccessLines } from "./extension-permissions";
import { readExtensionIcon } from "./extension-icon";
import { compareExtensionVersions } from "./extension-store-updates";
import { log } from "./log";

const EXTENSION_ID = /^[a-p]{32}$/;

const ManifestSchema = z.looseObject({
  default_locale: z.string().optional().catch(undefined),
  description: z.string().catch(""),
  icons: z.record(z.string(), z.string()).catch({}),
  key: z.string(),
  manifest_version: z.number(),
  name: z.string(),
  update_url: z.string().optional().catch(undefined),
  version: z.string(),
});

/** One version of an extension on this computer. */
export type InstalledVersion = {
  manifest: z.output<typeof ManifestSchema>;
  path: string;
  version: string;
};

/**
 * The versions of each extension on disk, newest first, by extension id; one
 * whose folder cannot be read has none. Null when the folder they are kept
 * in cannot be read, which says nothing about what is installed.
 */
export async function readInstalls(
  extensionsDir: string,
): Promise<Map<string, InstalledVersion[]> | null> {
  let ids: string[];
  try {
    ids = await fs.readdir(extensionsDir);
  } catch (error) {
    const isMissing =
      error instanceof Error && "code" in error && error.code === "ENOENT";
    return isMissing ? new Map() : null;
  }
  const installs = new Map<string, InstalledVersion[]>();
  for (const id of ids) {
    if (EXTENSION_ID.test(id)) {
      installs.set(id, await readVersions(path.join(extensionsDir, id)));
    }
  }
  return installs;
}

async function readVersions(dir: string): Promise<InstalledVersion[]> {
  const names = await fs.readdir(dir).catch(() => []);
  const versions: InstalledVersion[] = [];
  for (const name of names) {
    const at = path.join(dir, name);
    try {
      const manifest = ManifestSchema.parse(
        parseManifest(
          await fs.readFile(path.join(at, "manifest.json"), "utf8"),
        ),
      );
      versions.push({ manifest, path: at, version: manifest.version });
    } catch {
      // Not a version's folder, or one that cannot load.
    }
  }
  return versions.toSorted((a, b) =>
    compareExtensionVersions(b.version, a.version),
  );
}

/**
 * Of the versions on disk, newest first: the newest one that asks for
 * nothing past what the person agreed to, and a newer one that does, with
 * what it asks for.
 */
export function chooseVersion(
  versions: readonly InstalledVersion[],
  granted: ExtensionAccess,
): {
  awaiting: null | { lines: string[]; version: InstalledVersion };
  loadable: InstalledVersion | null;
} {
  const loadable =
    versions.find(
      ({ manifest }) =>
        newAccessLines(granted, accessOf(manifest)).length === 0,
    ) ?? null;
  const newest = versions[0];
  return {
    awaiting:
      newest && newest !== loadable
        ? {
            lines: newAccessLines(granted, accessOf(newest.manifest)),
            version: newest,
          }
        : null,
    loadable,
  };
}

/** Where folders are unpacked before they are kept, and wait to be deleted. */
function asideDir(extensionsDir: string): string {
  return path.join(path.dirname(extensionsDir), "extensions-aside");
}

/**
 * Renames a folder, again after a moment when it is refused: Windows refuses
 * while a scanner has a file in it open.
 */
async function rename(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await fs.rename(from, to);
      return;
    } catch (error) {
      const code = error instanceof Error && "code" in error && error.code;
      if (
        attempt === 5 ||
        !["EACCES", "EBUSY", "EPERM"].includes(String(code))
      ) {
        throw error;
      }
      await sleep(attempt * 200);
    }
  }
}

/** Takes a folder out of use whole, giving where it went; null when there is none. */
async function moveAside(
  extensionsDir: string,
  dir: string,
): Promise<null | string> {
  const aside = path.join(asideDir(extensionsDir), crypto.randomUUID());
  await fs.mkdir(path.dirname(aside), { recursive: true });
  try {
    await rename(dir, aside);
    return aside;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

/** Deletes what earlier installs and removals left aside. */
export async function clearAside(extensionsDir: string): Promise<void> {
  await fs.rm(asideDir(extensionsDir), { force: true, recursive: true });
}

/**
 * Writes, beside `extensionsDir`, an extension with nothing in it but an
 * installed one's key, and so its id, and the `storage` permission: loaded
 * in that one's place, a page of it reaches what that one stored with none
 * of that one's code running. Gives its folder, which `clearAside` deletes.
 */
export async function writeStorageStandIn(
  extensionsDir: string,
  key: string,
): Promise<string> {
  const dir = path.join(asideDir(extensionsDir), crypto.randomUUID());
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    path.join(dir, "manifest.json"),
    JSON.stringify({
      key,
      manifest_version: 3,
      name: "Storage stand-in",
      permissions: ["storage"],
      version: "1",
    }),
  );
  return dir;
}

/** Takes an extension's every version off the disk. */
export async function removeInstall(
  extensionsDir: string,
  id: string,
): Promise<void> {
  await moveAside(extensionsDir, path.join(extensionsDir, id));
}

/**
 * Unpacks a verified package in a folder of its own beside `extensionsDir`
 * and hands it to `read`; what `read` leaves there is deleted.
 */
async function withUnpacked<T>(
  extensionsDir: string,
  verified: { archive: Buffer; key: Buffer },
  read: (unpacked: InstalledVersion) => Promise<T>,
): Promise<T> {
  const staging = path.join(asideDir(extensionsDir), crypto.randomUUID());
  try {
    await fs.mkdir(staging, { recursive: true });
    await unpackPackage(verified, staging);
    const manifest = ManifestSchema.parse(
      parseManifest(
        await fs.readFile(path.join(staging, "manifest.json"), "utf8"),
      ),
    );
    if (manifest.manifest_version < 3) {
      throw new Error("the extension is made for an older browser");
    }
    return await read({ manifest, path: staging, version: manifest.version });
  } finally {
    await fs.rm(staging, { force: true, recursive: true });
  }
}

/** A verified package's manifest, words and icon, with nothing kept of it. */
export async function describePackage(
  extensionsDir: string,
  verified: { archive: Buffer; key: Buffer },
): Promise<{ icon: null | string; manifest: unknown; name: string }> {
  return await withUnpacked(extensionsDir, verified, async (unpacked) => {
    const { icon, name } = await describeVersion(unpacked);
    return { icon, manifest: unpacked.manifest, name };
  });
}

/**
 * Puts a verified package's files where the version is kept, whole or not at
 * all: they are unpacked in a folder beside `extensionsDir` and moved in,
 * unless `refuse` gives a reason its manifest is not to be kept.
 */
export async function addVersion(
  extensionsDir: string,
  id: string,
  verified: { archive: Buffer; key: Buffer },
  refuse: (manifest: unknown) => string | undefined = () => undefined,
): Promise<InstalledVersion> {
  return await withUnpacked(
    extensionsDir,
    verified,
    async ({ manifest, path: staging, version }) => {
      const refusal = refuse(manifest);
      if (refusal !== undefined) {
        throw new Error(refusal);
      }
      const kept = path.join(extensionsDir, id, `${version}_0`);
      await fs.mkdir(path.dirname(kept), { recursive: true });
      const replaced = await moveAside(extensionsDir, kept);
      try {
        await rename(staging, kept);
      } catch (error) {
        if (replaced) {
          await rename(replaced, kept);
        }
        throw error;
      }
      return { manifest, path: kept, version };
    },
  );
}

/** Deletes every version but the ones named. */
export async function removeOtherVersions(
  versions: readonly InstalledVersion[],
  kept: readonly (InstalledVersion | undefined)[],
): Promise<void> {
  for (const version of versions) {
    if (!kept.some((one) => one?.path === version.path)) {
      await fs
        .rm(version.path, { force: true, recursive: true })
        .catch((error: unknown) => {
          log.warn(`an old extension version stays at ${version.path}`, error);
        });
    }
  }
}

/** A manifest's words and icon, for an extension that is not running. */
export async function describeVersion({
  manifest,
  path: dir,
}: InstalledVersion): Promise<{
  description: string;
  icon: null | string;
  name: string;
}> {
  const messages: Record<string, { message: string }> = manifest.default_locale
    ? await fs
        .readFile(
          path.join(dir, "_locales", manifest.default_locale, "messages.json"),
          "utf8",
        )
        .then((text) =>
          z
            .record(z.string(), z.object({ message: z.string() }))
            .parse(parseManifest(text)),
        )
        .catch(() => ({}))
    : {};
  const byKey = new Map(
    Object.entries(messages).map(([key, { message }]) => [
      key.toLowerCase(),
      message,
    ]),
  );
  const said = (text: string) =>
    text.replaceAll(
      /__MSG_(\w+?)__/g,
      (whole, key: string) => byKey.get(key.toLowerCase()) ?? whole,
    );
  return {
    description: said(manifest.description),
    icon: await readExtensionIcon(dir, manifest.icons),
    name: said(manifest.name),
  };
}

/** Where the Chrome Web Store has the extensions it serves look for updates, which it writes in each one's manifest. */
const STORE_UPDATE_URL = "https://clients2.google.com/service/update2/crx";

/** Whether an extension came from the Chrome Web Store, so another computer can add it by its id. */
export function isFromStore({ manifest }: InstalledVersion): boolean {
  return manifest.update_url === STORE_UPDATE_URL;
}

/** What Chromium keeps per extension in a profile's folders, named by its id. */
const DATA_FOLDERS = [
  "Local Extension Settings",
  "Managed Extension Settings",
  "Sync Extension Settings",
];

/**
 * Deletes the stored data of extensions that are not installed, from a
 * profile no extension has run in since launch, which is when none of it is
 * open.
 */
export async function removeLeftoverData(
  profileDir: string,
  isInstalled: (id: string) => boolean,
): Promise<string[]> {
  const removed = new Set<string>();
  const removeEntry = async (dir: string, entry: string, id: string) => {
    if (!EXTENSION_ID.test(id) || isInstalled(id)) {
      return;
    }
    try {
      await fs.rm(path.join(dir, entry), { force: true, recursive: true });
      removed.add(id);
    } catch (error) {
      log.warn(`a removed extension's data stays at ${dir}/${entry}`, error);
    }
  };
  for (const folder of DATA_FOLDERS) {
    const dir = path.join(profileDir, folder);
    for (const entry of await fs.readdir(dir).catch(() => [])) {
      await removeEntry(dir, entry, entry);
    }
  }
  const databases = path.join(profileDir, "IndexedDB");
  for (const entry of await fs.readdir(databases).catch(() => [])) {
    const id = /^chrome-extension_([a-p]{32})_/.exec(entry)?.[1];
    if (id) {
      await removeEntry(databases, entry, id);
    }
  }
  return [...removed];
}
