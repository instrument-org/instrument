import path from "node:path";

/**
 * The folder holding Darkline, the PDF command line, as
 * apps/studio/scripts/download-darkline.ts vendors it into Studio's
 * `resources/darkline/`. Dev, tests and scripts bake in its absolute path. A
 * packaged build bakes in null: electron-builder unpacks `resources/**` into
 * `app.asar.unpacked/` beside the asar, under the process's resources path.
 */
declare const __DARKLINE_DIR__: null | string;

const DARKLINE_DIR =
  __DARKLINE_DIR__ ??
  path.join(
    electronResourcesPath(),
    "app.asar.unpacked",
    "resources",
    "darkline",
  );

/** Electron's `process.resourcesPath`, which Node's own types do not declare. */
function electronResourcesPath(): string {
  const value: unknown = Reflect.get(process, "resourcesPath");
  if (typeof value !== "string") {
    throw new TypeError(
      "Darkline is resolved from Electron's resources path, and this process has none",
    );
  }
  return value;
}

export const DARKLINE_PATH = path.join(
  DARKLINE_DIR,
  process.platform === "win32" ? "darkline.exe" : "darkline",
);
