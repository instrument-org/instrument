import { APP_NAME_SLUG } from "@instrument-org/shared";
import fs from "node:fs";
import path from "node:path";

/**
 * Removes the scripts a Linux update wrote to hand the install to `dpkg`
 * (`update.ts`), and answers what it removed. Each removes itself when it
 * finishes, so one still here at launch is from an update that never ran or
 * was cut short, and it holds a command line meant for `pkexec`. One that
 * can't be removed is left for the next launch.
 */
export function removeStaleInstallScripts(userDataDir: string): string[] {
  try {
    // oxlint-disable-next-line studio/no-sync-content-read -- one listing of a folder on local disk, at launch
    const names = fs.readdirSync(userDataDir);
    return names
      .filter(
        (name) =>
          name.startsWith(`${APP_NAME_SLUG}-install-`) && name.endsWith(".sh"),
      )
      .map((name) => path.join(userDataDir, name))
      .filter((script) => {
        try {
          fs.rmSync(script);
          return true;
        } catch {
          return false;
        }
      });
    // oxlint-disable-next-line studio/no-read-error-as-missing -- a cleanup: scripts it can't list stay
  } catch {
    return [];
  }
}
