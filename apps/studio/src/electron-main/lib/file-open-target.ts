import { APP_BUNDLE_ID } from "@instrument-org/shared";
import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";

import { storeFileOpenIcon, storeFileOpenNativeImage } from "./app-protocol";
import { appLastOpened } from "./mac-native";
import * as cacheStore from "./file-open-target/cache-store";
import {
  curateCandidates,
  isUnnamedHandler,
} from "./file-open-target/candidate-policy";
import {
  enumerateDarwinCandidates,
  findDarwinInstalledApps,
  renderDarwinBundleIcon,
  renderDarwinIcons,
  resolveDarwinTarget,
} from "./file-open-target/resolve-darwin";
import {
  resolveLinuxBrowserTarget,
  resolveLinuxTarget,
} from "./file-open-target/resolve-linux";
import {
  resolveWin32BrowserTarget,
  resolveWin32Target,
} from "./file-open-target/resolve-win32";
import {
  type CandidateApp,
  type FileOpenCandidate,
  type FileOpenTarget,
  type ResolvedApp,
} from "./file-open-target/types";

const COMMON_FILE_EXTENSIONS = [
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".txt",
  ".md",
  ".csv",
  ".json",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
];

// The browser is keyed apart from every file type: a scheme, where a file type
// is an extension, so the two can never collide in the targets cache.
const BROWSER_TARGET_KEY = "https:";

// What the Mac is asked to open when naming the browser: any https URL
// resolves to the same app, so the page on screen never leaves the process.
const BROWSER_PROBE_URL = "https://example.com/";

// Every folder is opened by the same apps, whatever its name: Launch Services
// answers for the folder type, so one entry serves them all. Not an extension
// and not a path, so it collides with neither.
const FOLDER_CANDIDATES_KEY = "folder/";

const FINDER_APP_PATH = "/System/Library/CoreServices/Finder.app";

// What a platform that cannot name the browser answers.
const UNRESOLVED_BROWSER: FileOpenTarget = {
  appName: null,
  iconUrl: null,
  launchAppPath: null,
  opensUnnamed: false,
};

// Resolution results that only make sense for this process: promises in flight,
// and per-path entries for files that have no extension to key on. Everything
// worth keeping across launches lives in cache-store.
const inFlightTargets = new Map<string, Promise<FileOpenTarget>>();
const sessionTargets = new Map<string, Promise<FileOpenTarget>>();
const candidatesCache = new Map<string, Promise<CandidateApp[]>>();
const iconCache = new Map<string, Promise<null | string>>();
const iconRefreshes = new Set<string>();

/**
 * The default browser's name and icon, for "Open in {browser}" on a web page.
 * Cached like a file type, and null fields when the platform cannot say,
 * which is the caller's cue to offer a generic way out instead.
 */
export async function getBrowserOpenTarget(): Promise<FileOpenTarget> {
  return getCachedTarget(BROWSER_TARGET_KEY, resolveBrowserTarget, () =>
    Promise.resolve(UNRESOLVED_BROWSER),
  );
}

// Large enough for the biggest plate an app is drawn on.
export const APP_ICON_SIZE = 128;
const macAppIcons = new Map<string, Promise<null | string>>();

/**
 * The icon of an installed Mac app by its bundle identifier, for an app
 * whose server drives it. Null off macOS, when the app is not installed, or
 * when it could not be rendered. Kept across launches (`cache-store.ts`):
 * the apps list waits on it as the window first draws, so a kept icon is
 * answered at once while its app is
 * as it was when the icon was rendered (`appChangedAt`), and one past its age
 * is rendered again behind it. An app updated, moved or removed since is
 * rendered again first. Once per session otherwise; a failure is dropped so
 * the next ask tries again, and an app with no icon is rendered again at the
 * next launch, so one installed later has its icon then.
 */
export function getMacAppIconUrl(bundleId: string): Promise<null | string> {
  if (process.platform !== "darwin") {
    return Promise.resolve(null);
  }
  const cached = macAppIcons.get(bundleId);
  if (cached) {
    return cached;
  }
  const key = macAppIconKey(bundleId);
  const pending = cacheStore.getIcons([key]).then(async (kept) => {
    const entry = kept.get(key);
    if (!entry?.value) {
      return renderMacAppIcon(bundleId);
    }
    if (!(await isAsRendered(entry.source))) {
      // The kept icon stands in where the app's new one cannot be rendered.
      return renderMacAppIcon(bundleId).catch(() => entry.value);
    }
    if (entry.isStale) {
      void renderMacAppIcon(bundleId).catch(() => null);
    }
    return entry.value;
  });
  macAppIcons.set(bundleId, pending);
  void pending.catch(() => {
    if (macAppIcons.get(bundleId) === pending) {
      macAppIcons.delete(bundleId);
    }
  });
  return pending;
}

/**
 * Forgets every icon rendered before macOS restyled icons (`macIconStyle`),
 * so the next ask renders it in the new style; whether it had restyled them.
 */
export async function dropRestyledIcons(): Promise<boolean> {
  const dropped = await cacheStore.dropRestyledIcons();
  if (dropped) {
    macAppIcons.clear();
    iconCache.clear();
    sessionTargets.clear();
  }
  return dropped;
}

const installedMacApps = new Map<string, Promise<Set<string>>>();

/**
 * Which of the bundle identifiers name an app installed on this Mac, asked
 * of Launch Services, which needs no permission and touches no app's data.
 * Empty off macOS. Asked once per session for the same identifiers; a
 * failure is dropped so the next ask tries again.
 */
export function getInstalledMacApps(bundleIds: string[]): Promise<Set<string>> {
  if (process.platform !== "darwin" || bundleIds.length === 0) {
    return Promise.resolve(new Set());
  }
  const key = bundleIds.toSorted().join("\n");
  const cached = installedMacApps.get(key);
  if (cached) {
    return cached;
  }
  const pending = findDarwinInstalledApps(bundleIds);
  installedMacApps.set(key, pending);
  void pending.catch(() => {
    if (installedMacApps.get(key) === pending) {
      installedMacApps.delete(key);
    }
  });
  return pending;
}

/**
 * Which of the bundle identifiers name an app installed on this Mac as of
 * now, for a check that an install just made has to pass: asked afresh each
 * time, where `getInstalledMacApps` answers from the session's first ask.
 */
export function findInstalledMacApps(
  bundleIds: string[],
): Promise<Set<string>> {
  return process.platform !== "darwin" || bundleIds.length === 0
    ? Promise.resolve(new Set())
    : findDarwinInstalledApps(bundleIds);
}

/**
 * Which of the bundle identifiers name an app installed on this Mac that was
 * opened since `since` (epoch milliseconds). Empty off macOS.
 */
export async function macAppsOpenedSince(
  bundleIds: string[],
  since: number,
): Promise<Set<string>> {
  const installed = [...(await getInstalledMacApps(bundleIds))];
  const openedAt = await Promise.all(installed.map(appLastOpened));
  return new Set(installed.filter((_, at) => (openedAt[at] ?? 0) >= since));
}

/** Where a Mac app's icon is kept among the icons kept by app path, which no bundle identifier can be mistaken for. */
function macAppIconKey(bundleId: string) {
  return `bundle-id:${bundleId}`;
}

async function renderMacAppIcon(bundleId: string) {
  const { appPath, iconBase64 } = await renderDarwinBundleIcon(
    bundleId,
    APP_ICON_SIZE,
  );
  const url = await storeFileOpenIcon(iconBase64, APP_ICON_SIZE);
  const changedAt = appPath ? await appChangedAt(appPath) : undefined;
  // None, for an app since uninstalled, replaces the icon kept for it.
  await cacheStore.setIcon(
    macAppIconKey(bundleId),
    url,
    changedAt === undefined ? undefined : { appPath, changedAt },
  );
  return url;
}

/**
 * When the app at `appPath` last changed: the modification time of its
 * `Info.plist`, which installing or updating it writes, or of the bundle
 * itself where it has none. Undefined once nothing is there.
 */
async function appChangedAt(appPath: string) {
  const stats = await fs
    .stat(path.join(appPath, "Contents", "Info.plist"))
    .catch(() => fs.stat(appPath))
    .catch(() => undefined);
  return stats?.mtimeMs;
}

/** Whether the app a kept icon was rendered from is still there, unchanged. */
async function isAsRendered(source: cacheStore.IconSource | undefined) {
  return (
    source !== undefined &&
    (await appChangedAt(source.appPath)) === source.changedAt
  );
}

// The Finder, with its own icon rendered the way every candidate app's is, for
// the row that hands a file to it. Null elsewhere, where no Open in list is
// drawn.
export async function getFileManagerApp(): Promise<{
  appPath: null | string;
  iconUrl: null | string;
}> {
  if (process.platform !== "darwin") {
    return { appPath: null, iconUrl: null };
  }
  const icons = await resolveIcons([FINDER_APP_PATH]);
  return {
    appPath: FINDER_APP_PATH,
    iconUrl: icons.get(FINDER_APP_PATH) ?? null,
  };
}

// Rejects when the lookup itself failed, so callers can tell "this file type
// has no alternate apps" apart from "we could not find out". Collapsing the two
// silently hides the picker with no way for the user to retry.
export async function getFileOpenCandidates(
  fullPath: string,
): Promise<FileOpenCandidate[]> {
  const isFolder = await fs
    .stat(fullPath)
    .then((stats) => stats.isDirectory())
    .catch(() => false);
  // A folder's name can carry a dot without that being a type of its own.
  const ext = isFolder ? "" : path.extname(fullPath).toLowerCase();
  const apps = await getCandidateApps(fullPath, { ext, isFolder });
  const candidates = curateCandidates(apps, ext);
  if (candidates.length === 0) {
    return [];
  }
  // Icons are decorative: a failed render leaves a fallback glyph in the menu
  // rather than costing the user the whole list.
  const icons = await resolveIcons(
    candidates.map((candidate) => candidate.appPath),
  );
  return candidates.map((candidate) => ({
    appName: candidate.appName,
    appPath: candidate.appPath,
    iconUrl: icons.get(candidate.appPath) ?? null,
    isDefault: candidate.isDefault,
  }));
}

export async function getFileOpenTarget(
  fullPath: string,
  { fresh = false }: { fresh?: boolean } = {},
): Promise<FileOpenTarget> {
  const isFolder = await fs
    .stat(fullPath)
    .then((stats) => stats.isDirectory())
    .catch(() => false);
  const resolve = () => resolveTarget(fullPath);
  const fallback = () => fallbackTarget(fullPath);
  const ext = path.extname(fullPath).toLowerCase();
  // Every folder opens in the same app, and a dot in a folder's name is not a
  // type: keyed by its extension, `notes.d` would answer for `.d` files.
  const key = isFolder ? FOLDER_CANDIDATES_KEY : ext;

  // Asked afresh, and kept for the label's next ask: the system's choice may
  // have changed since the kept one, and only a fresh one is safe to launch.
  if (fresh && key !== "") {
    return resolveAndStoreTarget(key, resolve).catch(fallback);
  }
  if (key !== "") {
    return getCachedTarget(key, resolve, fallback);
  }

  // Extension-less files can't share a cache key across files, so resolve them
  // per session without persisting per-path entries.
  const existing = sessionTargets.get(fullPath);
  if (existing && !fresh) {
    return existing.catch(fallback);
  }
  const pending = resolve();
  sessionTargets.set(fullPath, pending);
  void pending.catch(() => {
    if (sessionTargets.get(fullPath) === pending) {
      sessionTargets.delete(fullPath);
    }
  });
  return pending.catch(fallback);
}

// Seeds the persisted caches for the file types most commonly produced or
// viewed in Studio, so the first file a user opens has its picker ready.
// Enumerating apps costs about as much as resolving the single default app, and
// icons are shared across every file type that offers the same app, so warming
// candidates is bounded by the number of distinct apps on the machine.
export async function warmCommonFileOpenTargets() {
  if (process.platform !== "darwin") {
    return;
  }

  const cached = await Promise.all(
    COMMON_FILE_EXTENSIONS.map(async (extension) => ({
      extension,
      isCached:
        (await cacheStore.getTarget(extension)) != null &&
        (await cacheStore.getCandidates(extension)) != null,
    })),
  );
  const missingExtensions = cached
    .filter((entry) => !entry.isCached)
    .map((entry) => entry.extension);
  if (missingExtensions.length === 0) {
    return;
  }

  let tempDir: null | string = null;
  try {
    tempDir = await fs.mkdtemp(
      path.join(app.getPath("temp"), "instrument-file-open-targets-"),
    );
    // Sequential, so warming never competes with a file the user actually
    // opened for Launch Services.
    for (const extension of missingExtensions) {
      const samplePath = path.join(tempDir, `sample${extension}`);
      await fs.writeFile(samplePath, "");
      await getFileOpenTarget(samplePath);
      await getFileOpenCandidates(samplePath).catch(() => []);
    }
  } catch {
    // A missed prewarm is harmless: the first real file resolves on demand.
  } finally {
    if (tempDir) {
      await fs.rm(tempDir, { force: true, recursive: true }).catch(() => null);
    }
  }
}

async function fallbackTarget(fullPath: string): Promise<FileOpenTarget> {
  return {
    appName: null,
    iconUrl: await getFileTypeIconUrl(fullPath),
    launchAppPath: null,
    opensUnnamed: false,
  };
}

// Serves a target from the persisted cache, refreshing a stale one behind the
// caller, and otherwise resolves it once however many callers ask at a time.
// Never rejects: a failed lookup answers with `fallback`, and is not cached,
// so the next request retries.
async function getCachedTarget(
  key: string,
  resolve: () => Promise<FileOpenTarget>,
  fallback: () => Promise<FileOpenTarget>,
): Promise<FileOpenTarget> {
  const cached = await cacheStore.getTarget(key);
  if (cached) {
    if (cached.isStale) {
      // Serve the cached value immediately but refresh in the background so a
      // changed default app is picked up without ever blocking the caller.
      refreshTargetInBackground(key, resolve);
    }
    return cached.value;
  }

  const inFlight = inFlightTargets.get(key);
  if (inFlight) {
    return inFlight.catch(fallback);
  }
  const pending = resolveAndStoreTarget(key, resolve);
  inFlightTargets.set(key, pending);
  return pending.catch(fallback);
}

// The raw enumeration for a file type, before curation. Persisted in this form
// so a policy change takes effect on the next read.
async function getCandidateApps(
  fullPath: string,
  { ext, isFolder }: { ext: string; isFolder: boolean },
): Promise<CandidateApp[]> {
  if (process.platform !== "darwin") {
    // Only macOS has a portable enumeration of every app that can open a file.
    return [];
  }
  const key = isFolder ? FOLDER_CANDIDATES_KEY : ext || fullPath;
  const existing = candidatesCache.get(key);
  if (existing) {
    return existing;
  }
  const pending =
    isFolder || ext
      ? getOrResolveCandidates(key, fullPath)
      : enumerateDarwinCandidates(fullPath);
  candidatesCache.set(key, pending);
  // Launch Services occasionally rejects a file even when its default app is
  // resolvable. Drop the failure so a later request retries rather than serving
  // a rejected promise for the rest of the session.
  void pending.catch(() => {
    if (candidatesCache.get(key) === pending) {
      candidatesCache.delete(key);
    }
  });
  return pending;
}

// `app.getFileIcon` only yields the file-type icon (a generic icon for .app
// bundles), so app icons come from the per-platform resolvers instead.
async function getFileTypeIconUrl(fullPath: string) {
  try {
    const icon = await app.getFileIcon(fullPath, { size: "normal" });
    return await storeFileOpenNativeImage(icon);
  } catch {
    return null;
  }
}

async function getOrResolveCandidates(
  key: string,
  fullPath: string,
): Promise<CandidateApp[]> {
  const cached = await cacheStore.getCandidates(key);
  if (cached) {
    if (cached.isStale) {
      refreshCandidatesInBackground(key, fullPath);
    }
    return cached.value;
  }
  return resolveAndStoreCandidates(key, fullPath);
}

function refreshCandidatesInBackground(key: string, fullPath: string) {
  const pending = resolveAndStoreCandidates(key, fullPath);
  void pending.then(
    (apps) => {
      candidatesCache.set(key, Promise.resolve(apps));
    },
    // A failed refresh changes nothing: the in-memory entry already resolved
    // with the stale list, and the persisted entry stays past its TTL so the
    // next session retries.
    () => null,
  );
}

// Guarded per app path, because a grid of files whose types share an app would
// otherwise queue one redundant render of that app per file type asking for it.
function refreshIconsInBackground(appPaths: string[]) {
  const pendingPaths = appPaths.filter(
    (appPath) => !iconRefreshes.has(appPath),
  );
  if (pendingPaths.length === 0) {
    return;
  }
  for (const appPath of pendingPaths) {
    iconRefreshes.add(appPath);
  }
  void resolveAndStoreIcons(pendingPaths)
    .then(
      (icons) => {
        for (const [appPath, iconUrl] of icons) {
          iconCache.set(appPath, Promise.resolve(iconUrl));
        }
      },
      () => null,
    )
    .finally(() => {
      for (const appPath of pendingPaths) {
        iconRefreshes.delete(appPath);
      }
    });
}

function refreshTargetInBackground(
  key: string,
  resolve: () => Promise<FileOpenTarget>,
) {
  if (inFlightTargets.has(key)) {
    return;
  }
  const pending = resolveAndStoreTarget(key, resolve);
  inFlightTargets.set(key, pending);
  // Background refresh failures are non-fatal; the stale value stays cached.
  void pending.catch(() => null);
}

async function resolveAndStoreCandidates(
  key: string,
  fullPath: string,
): Promise<CandidateApp[]> {
  const apps = await enumerateDarwinCandidates(fullPath);
  await cacheStore.setCandidates(key, apps);
  return apps;
}

async function resolveAndStoreIcons(appPaths: string[]) {
  const rendered = await renderDarwinIcons(appPaths);
  const stored = new Map<string, null | string>();
  await Promise.all(
    appPaths.map(async (appPath) => {
      stored.set(appPath, await storeFileOpenIcon(rendered.get(appPath) ?? ""));
    }),
  );
  await cacheStore.setIcons(stored);
  return stored;
}

async function resolveAndStoreTarget(
  key: string,
  resolve: () => Promise<FileOpenTarget>,
): Promise<FileOpenTarget> {
  try {
    const target = await resolve();
    await cacheStore.setTarget(key, target);
    return target;
  } finally {
    inFlightTargets.delete(key);
  }
}

async function resolveAssociatedApp(
  fullPath: string,
): Promise<null | ResolvedApp> {
  // oxlint-disable-next-line typescript/switch-exhaustiveness-check -- Node's platform list: only the systems the app ships on can name a file's app
  switch (process.platform) {
    case "darwin": {
      return resolveDarwinTarget(fullPath);
    }
    case "linux": {
      return resolveLinuxTarget(fullPath);
    }
    case "win32": {
      return resolveWin32Target(fullPath);
    }
    default: {
      return null;
    }
  }
}

async function resolveBrowserTarget(): Promise<FileOpenTarget> {
  const resolved = await resolveDefaultBrowser();
  // A browser that is Instrument itself is no way out of Instrument.
  if (!resolved || resolved.bundleId === APP_BUNDLE_ID) {
    return UNRESOLVED_BROWSER;
  }
  return {
    appName: resolved.appName,
    iconUrl: resolved.iconUrl,
    launchAppPath: null,
    opensUnnamed: false,
  };
}

async function resolveDefaultBrowser(): Promise<null | ResolvedApp> {
  // oxlint-disable-next-line typescript/switch-exhaustiveness-check -- Node's platform list, and the app runs on these three alone
  switch (process.platform) {
    case "darwin": {
      return resolveDarwinTarget(BROWSER_PROBE_URL);
    }
    case "linux": {
      return resolveLinuxBrowserTarget();
    }
    case "win32": {
      return resolveWin32BrowserTarget();
    }
    default: {
      return null;
    }
  }
}

// Resolves icons for the given app paths, reusing anything already rendered.
// Never rejects: every unresolved path maps to null.
async function resolveIcons(appPaths: string[]) {
  const resolved = new Map<string, null | string>();
  const pendingByPath = new Map<string, Promise<null | string>>();
  const missing: string[] = [];
  const stale: string[] = [];

  const wanted = [...new Set(appPaths)];
  const persisted = await cacheStore.getIcons(wanted);

  for (const appPath of wanted) {
    const inFlight = iconCache.get(appPath);
    if (inFlight) {
      pendingByPath.set(appPath, inFlight);
      continue;
    }
    const entry = persisted.get(appPath);
    if (entry) {
      resolved.set(appPath, entry.value);
      if (entry.isStale) {
        stale.push(appPath);
      }
      continue;
    }
    missing.push(appPath);
  }

  if (stale.length > 0) {
    refreshIconsInBackground(stale);
  }

  if (missing.length > 0) {
    const batch = resolveAndStoreIcons(missing);
    for (const appPath of missing) {
      const pending = batch.then((icons) => icons.get(appPath) ?? null);
      iconCache.set(appPath, pending);
      void pending.catch(() => {
        if (iconCache.get(appPath) === pending) {
          iconCache.delete(appPath);
        }
      });
      pendingByPath.set(appPath, pending);
    }
  }

  await Promise.all(
    [...pendingByPath].map(async ([appPath, pending]) => {
      resolved.set(appPath, await pending.catch(() => null));
    }),
  );
  return resolved;
}

// The system would open the file in Instrument, so the button offers whichever
// app curation promoted in its place.
async function resolvePromotedTarget(
  fullPath: string,
): Promise<FileOpenTarget> {
  const candidates = await getFileOpenCandidates(fullPath);
  const promoted = candidates.find((candidate) => candidate.isDefault);
  if (!promoted) {
    return fallbackTarget(fullPath);
  }
  return {
    appName: promoted.appName,
    iconUrl: promoted.iconUrl ?? (await getFileTypeIconUrl(fullPath)),
    launchAppPath: promoted.appPath,
    opensUnnamed: false,
  };
}

async function resolveTarget(fullPath: string): Promise<FileOpenTarget> {
  const resolved = await resolveAssociatedApp(fullPath);
  if (resolved?.bundleId === APP_BUNDLE_ID) {
    return resolvePromotedTarget(fullPath);
  }
  // The file's own icon stands in for a helper's, which has none worth
  // showing.
  if (resolved && isUnnamedHandler(resolved.bundleId)) {
    return {
      appName: null,
      iconUrl: await getFileTypeIconUrl(fullPath),
      launchAppPath: null,
      opensUnnamed: true,
    };
  }
  const iconUrl = resolved?.iconUrl ?? (await getFileTypeIconUrl(fullPath));
  return {
    appName: resolved?.appName ?? null,
    iconUrl,
    launchAppPath: null,
    opensUnnamed: false,
  };
}
