import { runtimeLayout } from "@instrument-org/workspace/launch";
import path from "node:path";

import { getRuntimeDir } from "./runtime-dir";

/**
 * The environment for an app the person opens from here with `open` or
 * `xdg-open`: this process's, without the runtime `bin/` on its PATH. An
 * opened app that was not running inherits the environment and hands it to
 * every shell it starts, and `bin/node` is this app's own program, so a
 * terminal or editor opened from here would start the app from any shell
 * whose rc files run `node`.
 */
export function openedAppEnv(
  env: NodeJS.ProcessEnv = process.env,
  binDir: string = runtimeLayout(getRuntimeDir()).bin,
): NodeJS.ProcessEnv {
  return {
    ...env,
    PATH: env.PATH?.split(path.delimiter)
      .filter((entry) => entry !== binDir)
      .join(path.delimiter),
  };
}
