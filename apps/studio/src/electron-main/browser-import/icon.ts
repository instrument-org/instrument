import { storeFileOpenNativeImage } from "@/electron-main/lib/app-protocol";
import { getMacAppIconUrl } from "@/electron-main/lib/file-open-target";
import { resolveDesktopId } from "@/electron-main/lib/file-open-target/resolve-linux";
import { app } from "electron";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { type ImportableBrowser } from "./browsers";

/**
 * The installed browser's own icon, as the system draws it, the way "Open
 * in" finds an app's: by its bundle identifier on a Mac, from its program
 * on Windows and its desktop entry on Linux. Null where none is found, for
 * a plain globe in its place.
 */
export async function browserIconUrl(
  browser: ImportableBrowser,
): Promise<null | string> {
  try {
    if (process.platform === "darwin") {
      return await getMacAppIconUrl(browser.macBundleId);
    }
    if (process.platform === "win32") {
      const exe = await windowsProgram(browser);
      if (!exe) {
        return null;
      }
      return await storeFileOpenNativeImage(
        await app.getFileIcon(exe, { size: "normal" }),
      );
    }
    if (process.platform === "linux" && browser.linuxDesktopId) {
      return (await resolveDesktopId(browser.linuxDesktopId))?.iconUrl ?? null;
    }
  } catch {
    // No icon is the globe.
  }
  return null;
}

/** Where the browser's program is: installed for this person, or for everyone. */
async function windowsProgram(
  browser: ImportableBrowser,
): Promise<string | undefined> {
  if (!browser.windowsExe) {
    return undefined;
  }
  // Read as any process's, since the app's own declares only its variables.
  const env: NodeJS.ProcessEnv = process.env;
  const bases = [
    // oxlint-disable-next-line studio/no-os-words -- a path on Windows, never shown
    env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
    env.ProgramFiles,
    env["ProgramFiles(x86)"],
  ].filter((base): base is string => base !== undefined && base !== "");
  for (const base of bases) {
    const exe = path.join(base, browser.windowsExe);
    if (
      await fs.stat(exe).then(
        () => true,
        () => false,
      )
    ) {
      return exe;
    }
  }
  return undefined;
}
