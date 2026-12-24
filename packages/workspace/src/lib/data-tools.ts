import path from "node:path";

/**
 * The folder holding `gawk`, `jq`, `sed`, and on Windows `sqlite3`, as
 * apps/studio/scripts/download-data-tools.ts vendors them into Studio's
 * `resources/data-tools/`. Dev, tests and scripts bake in its absolute path.
 * A packaged build bakes in null: electron-builder unpacks `resources/**`
 * into `app.asar.unpacked/` beside the asar, under the process's resources
 * path.
 */
declare const __DATA_TOOLS_DIR__: null | string;

export const DATA_TOOLS_DIR =
  __DATA_TOOLS_DIR__ ??
  path.join(
    electronResourcesPath(),
    "app.asar.unpacked",
    "resources",
    "data-tools",
  );
/** Electron's `process.resourcesPath`, which Node's own types do not declare. */
function electronResourcesPath(): string {
  const value: unknown = Reflect.get(process, "resourcesPath");
  if (typeof value !== "string") {
    throw new TypeError(
      "gawk, jq, sed and sqlite3 are resolved from Electron's resources path, and this process has none",
    );
  }
  return value;
}
