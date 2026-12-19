import { app } from "electron";

import { startAgainWithShell } from "./restart-shell";

/**
 * Has the app start again once this process has exited, with the arguments it
 * was started with and any `more`. The caller exits.
 */
export function startAgainOnceExited(more: readonly string[] = []) {
  if (process.platform === "linux") {
    startAgainWithShell(more);
  } else {
    app.relaunch({ args: [...process.argv.slice(1), ...more] });
  }
}
