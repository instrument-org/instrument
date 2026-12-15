import path from "node:path";

/**
 * The folder holding 7-Zip, as apps/studio/scripts/download-7zip.ts vendors
 * it into Studio's `resources/7zip/`: `7zz` on macOS and Linux, `7z.exe`
 * with its `7z.dll` on Windows. Dev, tests and scripts bake in its absolute
 * path. A packaged build bakes in null: electron-builder unpacks
 * `resources/**` into `app.asar.unpacked/` beside the asar, under the
 * process's resources path.
 */
declare const __SEVEN_ZIP_DIR__: null | string;

const SEVEN_ZIP_DIR =
  __SEVEN_ZIP_DIR__ ??
  path.join(electronResourcesPath(), "app.asar.unpacked", "resources", "7zip");

/** Electron's `process.resourcesPath`, which Node's own types do not declare. */
function electronResourcesPath(): string {
  const value: unknown = Reflect.get(process, "resourcesPath");
  if (typeof value !== "string") {
    throw new TypeError(
      "7-Zip is resolved from Electron's resources path, and this process has none",
    );
  }
  return value;
}

export const SEVEN_ZIP_PATH = path.join(
  SEVEN_ZIP_DIR,
  process.platform === "win32" ? "7z.exe" : "7zz",
);
