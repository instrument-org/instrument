import { storeFileOpenIcon } from "../app-protocol";
import {
  appForBundleId,
  defaultApp,
  fileIcon,
  openWithApps,
} from "../mac-native";
import { type CandidateApp, type ResolvedApp } from "./types";

// Twice the menu's 64px, downsampled by storeFileOpenIcon. Asking macOS for
// the icon's native size instead produces a 1024px PNG per app.
const ICON_RENDER_SIZE = 128;

// Enumeration is cheap, so scan well past the menu's cap and let curation run
// before anything is truncated.
const CANDIDATE_SCAN_LIMIT = 64;

// Apps bundled inside another app (Xcode's Instruments, Electron helpers) are
// reachable through Launch Services but are not things a user opens documents
// with.
function isNested(appPath: string) {
  return appPath.slice(0, appPath.lastIndexOf("/")).includes(".app/");
}

// Copies unpacked by package managers and test harnesses claim file types just
// like a real install, and a developer machine accumulates many of them.
const UNUSABLE_LOCATIONS = [
  "/caches/",
  "/.cache/",
  "/node_modules/",
  "/.trash/",
  "/private/var/folders/",
];

function isUnusableLocation(appPath: string) {
  const lower = appPath.toLowerCase();
  return UNUSABLE_LOCATIONS.some((fragment) => lower.includes(fragment));
}

/**
 * Every app Launch Services will open the file with (default flagged),
 * structurally filtered but not yet curated, so the result is safe to
 * persist across policy changes. Structurally unusable apps are dropped
 * before deduping, so an app that also has a copy in a cache directory is
 * still offered from its real location. Product curation happens in
 * candidate-policy; icons are resolved separately, per app.
 */
export async function enumerateDarwinCandidates(
  fullPath: string,
): Promise<CandidateApp[]> {
  const found = await openWithApps(fullPath);
  const apps: CandidateApp[] = [];
  const seen = new Set<string>();
  for (const app of found?.apps ?? []) {
    if (apps.length >= CANDIDATE_SCAN_LIMIT) {
      break;
    }
    // Whatever the system already opens this file with stays listed, so no
    // rule here can disagree with the "Open in {app}" button beside the menu.
    const isDefault = app.appPath === found?.defaultPath;
    // Background agents declare document types but have no window to open
    // into.
    if (
      !isDefault &&
      (isNested(app.appPath) ||
        isUnusableLocation(app.appPath) ||
        app.background)
    ) {
      continue;
    }
    const appName = app.appName.replace(/\.app$/, "");
    const key = app.bundleId || appName;
    if (!appName || seen.has(key)) {
      continue;
    }
    seen.add(key);
    apps.push({
      appName,
      appPath: app.appPath,
      bundleId: app.bundleId,
      isDefault,
    });
  }
  return apps;
}

/** The icon of the app at `appPath`, as raw base64 `size` pixels wide; empty when it has none. */
async function renderAppIcon(appPath: string, size: number) {
  return (await fileIcon(appPath, size))?.toString("base64") ?? "";
}

// The icon of an installed app by its bundle identifier, as raw base64,
// rendered at twice `size`, and the app's path; both empty when no such app
// is installed.
export async function renderDarwinBundleIcon(bundleId: string, size: number) {
  const appPath = (await appForBundleId(bundleId)) ?? "";
  return {
    appPath,
    iconBase64: appPath ? await renderAppIcon(appPath, size * 2) : "",
  };
}

// Which of the bundle identifiers Launch Services finds an app for. An app in
// the Trash is not installed.
export async function findDarwinInstalledApps(bundleIds: string[]) {
  const found = await Promise.all(
    bundleIds.map(async (bundleId) => {
      const appPath = await appForBundleId(bundleId);
      return appPath && !appPath.includes("/.Trash/") ? bundleId : undefined;
    }),
  );
  return new Set(found.filter((bundleId) => bundleId !== undefined));
}

// Renders one icon per app path, returning raw base64, empty for an app
// without one. Storage is the caller's concern so a batch can be persisted
// in one pass.
export async function renderDarwinIcons(appPaths: string[]) {
  return new Map(
    await Promise.all(
      appPaths.map(
        async (appPath) =>
          [appPath, await renderAppIcon(appPath, ICON_RENDER_SIZE)] as const,
      ),
    ),
  );
}

// The default app for a file path, or for a URL with a scheme, which resolves
// the app that handles that scheme: an https URL names the default browser.
// Its real icon, which works for asset-catalog-only apps where reading the
// .icns would fail.
export async function resolveDarwinTarget(
  target: string,
): Promise<null | ResolvedApp> {
  const app = await defaultApp(target);
  if (!app?.appName) {
    return null;
  }
  return {
    appName: app.appName.replace(/\.app$/, ""),
    bundleId: app.bundleId,
    iconUrl: await storeFileOpenIcon(
      await renderAppIcon(app.appPath, ICON_RENDER_SIZE),
    ),
  };
}
