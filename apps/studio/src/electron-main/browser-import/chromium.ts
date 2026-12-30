import fs from "node:fs/promises";
import path from "node:path";

/**
 * Reads a Chromium browser's data folder: its profiles, each profile's
 * bookmarks and the extensions installed in it. Chrome, Edge, Brave, Arc,
 * Dia and the rest keep the same files: `Local State` names the profiles,
 * and each profile folder has `Bookmarks` (and `AccountBookmarks`, the
 * signed-in account's) as JSON, and its extensions under
 * `extensions.settings` in `Preferences` and `Secure Preferences`.
 */

/** A bookmark or a folder as the browser had it, in its order. */
export type ImportedItem =
  | { id: string; kind: "bookmark"; title: string; url: string }
  | { children: ImportedItem[]; id: string; kind: "folder"; title: string };

/** A profile's bookmarks under the three roots Chromium keeps, or Safari's. */
export interface ImportedBookmarks {
  bar: ImportedItem[];
  /** What the browser has beside its bar in no root's name: Safari's own folders and Reading List. */
  beside?: ImportedItem[];
  mobile: ImportedItem[];
  other: ImportedItem[];
}

/**
 * Why an installed extension can't come over: it isn't from the Chrome Web
 * Store (unpacked, installed by policy or by another app), it is Manifest V2,
 * which the Web Store no longer serves, or it blocks requests
 * (`webRequestBlocking`, `declarativeNetRequest`), which Electron doesn't run,
 * so every ad blocker.
 */
type ExtensionSkip =
  | "blocksRequests"
  | "external"
  | "manifestV2"
  | "notWebStore"
  | "policy"
  | "unpacked";

interface ImportedExtension {
  /** Off in the browser. */
  disabled: boolean;
  /** Its Chrome Web Store id. */
  id: string;
  name: string;
  skip?: ExtensionSkip;
}

/** A profile's name and bookmarks, without its extensions. */
export interface ProfileBookmarks {
  bookmarks: ImportedBookmarks;
  /** Its folder's name in the data folder, `Default` or `Profile 2`; Safari has one, `Default`. */
  dir: string;
  /** The account signed in to it, where there is one. */
  email?: string;
  /** The name the browser shows for it. */
  name: string;
}

export interface ChromiumProfile extends ProfileBookmarks {
  extensions: ImportedExtension[];
}

/** Bigger than any real bookmarks or preferences file; a larger one is not read. */
const MAX_FILE_BYTES = 64 * 1024 * 1024;

/**
 * Every profile in a Chromium data folder with its bookmarks, in the
 * browser's own order. Throws when the folder itself can't be read, as when
 * macOS refuses it.
 */
export async function readChromiumProfiles(
  folder: string,
): Promise<ProfileBookmarks[]> {
  const entries = await fs.readdir(folder);
  const localState = asRecord(await readJson(path.join(folder, "Local State")));
  const profileState = asRecord(localState?.profile);
  const infoCache = asRecord(profileState?.info_cache) ?? {};
  const order = Array.isArray(profileState?.profiles_order)
    ? profileState.profiles_order.filter((v) => typeof v === "string")
    : [];
  const dirs = [
    ...new Set([
      ...order,
      ...Object.keys(infoCache).toSorted(),
      ...entries
        .filter((name) => name === "Default" || name.startsWith("Profile "))
        .toSorted(),
    ]),
  ].filter((dir) => entries.includes(dir));
  return Promise.all(
    dirs.map(async (dir): Promise<ProfileBookmarks> => {
      const info = asRecord(infoCache[dir]);
      const name = info?.name;
      const email = info?.user_name;
      return {
        bookmarks: await readBookmarks(path.join(folder, dir)),
        dir,
        ...(typeof email === "string" && email ? { email } : {}),
        name: typeof name === "string" && name ? name : dir,
      };
    }),
  );
}

/**
 * Every profile in a Chromium data folder with its bookmarks and
 * extensions. Throws when the folder itself can't be read.
 */
export async function readChromiumFolder(
  folder: string,
): Promise<ChromiumProfile[]> {
  const profiles = await readChromiumProfiles(folder);
  return Promise.all(
    profiles.map(async (profile) => ({
      ...profile,
      extensions: await readExtensions(path.join(folder, profile.dir)),
    })),
  );
}

/** A profile's bookmarks, the account's after the profile's own in each root. */
async function readBookmarks(
  profileFolder: string,
): Promise<ImportedBookmarks> {
  const files = await Promise.all(
    ["Bookmarks", "AccountBookmarks"].map((file) =>
      readJson(path.join(profileFolder, file)),
    ),
  );
  const seen = new Set<string>();
  const rootOf = (key: string) =>
    files.flatMap((file) => {
      const root = asRecord(asRecord(asRecord(file)?.roots)?.[key]);
      return root ? itemsIn(root, seen) : [];
    });
  return {
    bar: rootOf("bookmark_bar"),
    mobile: rootOf("synced"),
    other: rootOf("other"),
  };
}

function itemsIn(
  node: Record<string, unknown>,
  seen: Set<string>,
): ImportedItem[] {
  const children = Array.isArray(node.children) ? node.children : [];
  return children.flatMap((value): ImportedItem[] => {
    const child = asRecord(value);
    if (!child) {
      return [];
    }
    const id = typeof child.guid === "string" ? child.guid : String(child.id);
    if (seen.has(id)) {
      return [];
    }
    seen.add(id);
    const title = typeof child.name === "string" ? child.name : "";
    if (child.type === "url" && typeof child.url === "string") {
      return [{ id, kind: "bookmark", title, url: child.url }];
    }
    if (child.type === "folder") {
      return [{ children: itemsIn(child, seen), id, kind: "folder", title }];
    }
    return [];
  });
}

/** Chromium's `location` values for where an extension came from. */
const FROM_WEB_STORE = 1;
const UNPACKED = new Set([4, 8]);
const POLICY = new Set([7, 9]);
const EXTERNAL = new Set([2, 3, 6]);
const COMPONENT = new Set([5, 10]);
/** `disable_reasons` bits: the person turned it off, and an unsupported manifest version. */
const DISABLED_BY_USER = 1;
const UNSUPPORTED_MANIFEST = 1 << 23;
const BLOCKING_PERMISSIONS = new Set([
  "declarativeNetRequest",
  "declarativeNetRequestWithHostAccess",
  "webRequestBlocking",
]);

/** A profile's extensions by name, leaving out themes, apps and Chromium's own. */
async function readExtensions(
  profileFolder: string,
): Promise<ImportedExtension[]> {
  const settings: Record<string, Record<string, unknown>> = {};
  for (const file of ["Preferences", "Secure Preferences"]) {
    const found = asRecord(
      asRecord(
        asRecord(await readJson(path.join(profileFolder, file)))?.extensions,
      )?.settings,
    );
    for (const [id, value] of Object.entries(found ?? {})) {
      const entry = asRecord(value);
      if (entry) {
        settings[id] = { ...settings[id], ...entry };
      }
    }
  }
  const extensions = await Promise.all(
    Object.entries(settings).map(async ([id, entry]) => {
      const location =
        typeof entry.location === "number" ? entry.location : undefined;
      // An entry with no location is one Chrome keeps for an extension it
      // offered and never installed, such as Google Docs Offline.
      if (
        !/^[a-p]{32}$/.test(id) ||
        location === undefined ||
        COMPONENT.has(location)
      ) {
        return undefined;
      }
      const { folder, manifest } = await manifestOf(profileFolder, entry);
      if (manifest?.theme !== undefined || manifest?.app !== undefined) {
        return undefined;
      }
      const reasons = disableReasons(entry);
      const name = await nameOf(manifest, folder);
      const skip = skipOf(location, entry, manifest, reasons);
      return {
        disabled: reasons.has(DISABLED_BY_USER),
        id,
        name: name ?? id,
        ...(skip ? { skip } : {}),
      } satisfies ImportedExtension;
    }),
  );
  return extensions
    .filter((extension) => extension !== undefined)
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

function skipOf(
  location: number,
  entry: Record<string, unknown>,
  manifest: Record<string, unknown> | undefined,
  reasons: Set<number>,
): ExtensionSkip | undefined {
  if (UNPACKED.has(location)) {
    return "unpacked";
  }
  if (POLICY.has(location)) {
    return "policy";
  }
  if (EXTERNAL.has(location)) {
    return "external";
  }
  if (location !== FROM_WEB_STORE || entry.from_webstore !== true) {
    return "notWebStore";
  }
  if (manifest?.manifest_version === 2 || reasons.has(UNSUPPORTED_MANIFEST)) {
    return "manifestV2";
  }
  const permissions: unknown[] = Array.isArray(manifest?.permissions)
    ? manifest.permissions
    : [];
  if (
    permissions.some(
      (p) => typeof p === "string" && BLOCKING_PERMISSIONS.has(p),
    )
  ) {
    return "blocksRequests";
  }
  return undefined;
}

/** The reasons it is off: a list in newer Chromium, a bit mask in older. */
function disableReasons(entry: Record<string, unknown>): Set<number> {
  const value = entry.disable_reasons;
  if (Array.isArray(value)) {
    return new Set(value.filter((v) => typeof v === "number"));
  }
  if (typeof value === "number" && value !== 0) {
    return new Set(
      Array.from({ length: 31 }, (_, bit) => 1 << bit).filter(
        (flag) => (value & flag) !== 0,
      ),
    );
  }
  return entry.state === 0 ? new Set([DISABLED_BY_USER]) : new Set();
}

/**
 * Its manifest: kept in the preferences by older Chromium, read from its
 * folder under the profile's `Extensions` by newer.
 */
async function manifestOf(
  profileFolder: string,
  entry: Record<string, unknown>,
): Promise<{ folder?: string; manifest?: Record<string, unknown> }> {
  const kept = asRecord(entry.manifest);
  const relative = entry.path;
  if (
    typeof relative !== "string" ||
    path.isAbsolute(relative) ||
    relative.includes("..")
  ) {
    return { manifest: kept };
  }
  const folder = path.join(profileFolder, "Extensions", relative);
  return {
    folder,
    manifest:
      kept ?? asRecord(await readJson(path.join(folder, "manifest.json"))),
  };
}

/** Its name, looked up in its default locale where the manifest names a message. */
async function nameOf(
  manifest: Record<string, unknown> | undefined,
  folder: string | undefined,
): Promise<string | undefined> {
  const raw = typeof manifest?.name === "string" ? manifest.name.trim() : "";
  const message = /^__MSG_(.+)__$/.exec(raw)?.[1];
  if (!message) {
    return raw || undefined;
  }
  const locale = manifest?.default_locale;
  if (!folder || typeof locale !== "string") {
    return undefined;
  }
  const messages = asRecord(
    await readJson(path.join(folder, "_locales", locale, "messages.json")),
  );
  const match = Object.entries(messages ?? {}).find(
    ([key]) => key.toLowerCase() === message.toLowerCase(),
  )?.[1];
  const text = asRecord(match)?.message;
  return typeof text === "string" && text ? text : undefined;
}

/** A JSON file's value, or nothing where it is missing, too big or not JSON. */
async function readJson(file: string): Promise<unknown> {
  try {
    const { size } = await fs.stat(file);
    if (size > MAX_FILE_BYTES) {
      return undefined;
    }
    // Parsed JSON is unknown until each field is checked where it is read.
    return JSON.parse(await fs.readFile(file, "utf8")) as unknown;
  } catch {
    return undefined;
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? // An object from parsed JSON, keyed by strings.
      (value as Record<string, unknown>)
    : undefined;
}
