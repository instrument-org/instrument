import { is } from "@electron-toolkit/utils";
import { APP_NAME } from "@instrument-org/shared/constants";
import { testCopy } from "@instrument-org/workspace/test-copy";
import { app } from "electron";
import path from "node:path";

let configured = false;

/**
 * Configures the Electron app's userData directory: a test copy's own folder,
 * or a development build's beside the installed app's. This MUST be called
 * before any other Electron APIs that depend on userData: the crash
 * reporter, which `boot.ts` starts first, and electron-store, which runs in
 * the module scope. Only the first call does anything.
 */
export function configureUserDataDirectory() {
  if (configured) {
    return;
  }
  configured = true;
  let folder: string | undefined;
  try {
    folder = testCopy()?.folder;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  if (folder) {
    console.log(`Test copy in ${folder}`);
    app.setPath("userData", folder);
    return;
  }

  if (is.dev) {
    let suffix = "";
    if (process.env.ELECTRON_DEV_USER_FOLDER_SUFFIX) {
      suffix = ` (${process.env.ELECTRON_DEV_USER_FOLDER_SUFFIX})`;
    }
    const DEV_APP_NAME = `${APP_NAME} (Dev${suffix})`;
    if (suffix) {
      console.log(`Using user folder ${DEV_APP_NAME}`);
    }
    // Must be done as soon as possible because it's stateful
    app.setPath(
      "userData",
      path.join(app.getPath("userData"), "..", DEV_APP_NAME),
    );
    app.setName(DEV_APP_NAME);
  }
}
