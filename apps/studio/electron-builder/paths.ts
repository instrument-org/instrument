import { APP_PRODUCT_NAME } from "@instrument-org/shared";
import { agentBrowserBinary } from "@instrument-org/shared/agent-browser-binary";
import { Arch } from "electron-builder";
import { existsSync } from "node:fs";
import path from "node:path";

import { enginePackage } from "./verify-dictation-engine";
import { darklineProgram } from "./darkline-release";

export type ElectronPlatform = "darwin" | "linux" | "win32";

export function isElectronPlatform(value: string): value is ElectronPlatform {
  return value === "darwin" || value === "linux" || value === "win32";
}

/**
 * The packaged ffmpeg folder within the unpacked tree, vendored into
 * `resources/ffmpeg/` by scripts/download-ffmpeg.ts: `bin/` with both
 * programs, and `lib/` with FFmpeg's libraries on macOS and Linux. They are
 * spawned as subprocesses, so they have to be on the real filesystem rather
 * than inside the asar.
 */
export function resolvePackagedFfmpegDir(
  appOutDir: string,
  platformName: ElectronPlatform,
) {
  return path.join(
    resolveUnpackedDir(appOutDir, platformName),
    "resources",
    "ffmpeg",
  );
}

/**
 * Locate the packaged pnpm CLI entry within the unpacked tree, or `undefined`
 * if it is missing. Forked as a subprocess to install task dependencies, so it
 * must be unpacked; pnpm 11 no longer unpacks automatically (see the
 * `asarUnpack` note in electron-builder.ts), which this guards against.
 */
export function resolvePackagedPnpm(
  appOutDir: string,
  platformName: ElectronPlatform,
) {
  const candidate = path.join(
    resolveUnpackedDir(appOutDir, platformName),
    "node_modules",
    "pnpm",
    "bin",
    "pnpm.mjs",
  );

  return existsSync(candidate) ? candidate : undefined;
}

/**
 * The packaged agent-browser binary for the build's target within the unpacked
 * tree, with the package it comes from. `path` is `undefined` when that
 * package's binary is missing, as when the build ran on a host whose install
 * fetched another platform's package.
 */
export function resolvePackagedAgentBrowser(
  appOutDir: string,
  platformName: ElectronPlatform,
  arch: Arch,
) {
  const binary = agentBrowserBinary(platformName, Arch[arch]);
  if (!binary) {
    return { packageName: undefined, path: undefined };
  }
  const candidate = path.join(
    resolveUnpackedDir(appOutDir, platformName),
    "node_modules",
    ...binary.packageName.split("/"),
    ...binary.path.split("/"),
  );
  return {
    packageName: binary.packageName,
    path: existsSync(candidate) ? candidate : undefined,
  };
}

/**
 * Locate the packaged ripgrep binary within the unpacked tree, or `undefined`
 * if it is missing.
 */
export function resolvePackagedRipgrep(
  appOutDir: string,
  platformName: ElectronPlatform,
  arch: Arch,
) {
  const candidate = path.join(
    resolveUnpackedDir(appOutDir, platformName),
    "node_modules",
    ...ripgrepPlatformPackage(platformName, arch).split("/"),
    "bin",
    platformName === "win32" ? "rg.exe" : "rg",
  );

  return existsSync(candidate) ? candidate : undefined;
}

/**
 * Locate the packaged uv binary within the unpacked tree, or `undefined` if it
 * is missing. Vendored into `resources/uv/` by scripts/download-uv.ts and
 * unpacked via `asarUnpack: ["resources/**"]`.
 */
export function resolvePackagedUv(
  appOutDir: string,
  platformName: ElectronPlatform,
) {
  const candidate = path.join(
    resolveUnpackedDir(appOutDir, platformName),
    "resources",
    "uv",
    platformName === "win32" ? "uv.exe" : "uv",
  );

  return existsSync(candidate) ? candidate : undefined;
}

/**
 * Resolve the packaged app's resources directory, which the running app reads
 * as `process.resourcesPath`: `Contents/Resources` in the macOS bundle,
 * `resources/` beside the executable elsewhere.
 */
export function resolveResourcesDir(
  appOutDir: string,
  platformName: ElectronPlatform,
) {
  return platformName === "darwin"
    ? path.join(appOutDir, `${APP_PRODUCT_NAME}.app`, "Contents", "Resources")
    : path.join(appOutDir, "resources");
}

/**
 * The packaged 7-Zip folder within the unpacked tree, vendored into
 * `resources/7zip/` by scripts/download-7zip.ts.
 */
export function resolvePackagedSevenZipDir(
  appOutDir: string,
  platformName: ElectronPlatform,
) {
  return path.join(
    resolveUnpackedDir(appOutDir, platformName),
    "resources",
    "7zip",
  );
}

/** The packaged folder of the speech engine's libraries within the unpacked tree. */
export function resolvePackagedDictationEngineDir(
  appOutDir: string,
  platformName: ElectronPlatform,
  arch: Arch,
) {
  return path.join(
    resolveUnpackedDir(appOutDir, platformName),
    "node_modules",
    ...enginePackage(platformName, Arch[arch]).split("/"),
  );
}

/**
 * The packaged speech model and voices within the unpacked tree, vendored
 * into `resources/speech/` by scripts/download-speech.ts.
 */
export function resolvePackagedSpeechDir(
  appOutDir: string,
  platformName: ElectronPlatform,
) {
  return path.join(
    resolveUnpackedDir(appOutDir, platformName),
    "resources",
    "speech",
  );
}

/**
 * The packaged Darkline within the unpacked tree, vendored into
 * `resources/darkline/` by scripts/download-darkline.ts.
 */
export function resolvePackagedDarkline(
  appOutDir: string,
  platformName: ElectronPlatform,
) {
  return path.join(
    resolveUnpackedDir(appOutDir, platformName),
    "resources",
    "darkline",
    darklineProgram(platformName),
  );
}

/**
 * The packaged gawk, jq, sed and sqlite3 folder within the unpacked tree, vendored into
 * `resources/data-tools/` by scripts/download-data-tools.ts.
 */
export function resolvePackagedDataToolsDir(
  appOutDir: string,
  platformName: ElectronPlatform,
) {
  return path.join(
    resolveUnpackedDir(appOutDir, platformName),
    "resources",
    "data-tools",
  );
}

/**
 * The packaged uutils folder within the unpacked tree, vendored into
 * `resources/uutils/` by scripts/download-uutils.ts.
 */
export function resolvePackagedUutilsDir(
  appOutDir: string,
  platformName: ElectronPlatform,
) {
  return path.join(
    resolveUnpackedDir(appOutDir, platformName),
    "resources",
    "uutils",
  );
}

/**
 * Resolve the packaged `app.asar.unpacked` directory for a given build. macOS
 * nests it inside the `.app` bundle; Windows/Linux place it under `resources/`.
 */
export function resolveUnpackedDir(
  appOutDir: string,
  platformName: ElectronPlatform,
) {
  return platformName === "darwin"
    ? path.join(
        appOutDir,
        `${APP_PRODUCT_NAME}.app`,
        "Contents",
        "Resources",
        "app.asar.unpacked",
      )
    : path.join(appOutDir, "resources", "app.asar.unpacked");
}

/**
 * Name of the per-platform `@vscode/ripgrep-<platform>-<arch>` package that
 * ships the prebuilt binary. Since 1.18.0 the binary lives in these optional
 * dependency packages instead of being downloaded by a postinstall script.
 * Mirrors the package's own naming: `@vscode/ripgrep-${os}-${cpu}` where the
 * `cpu` is the Node arch name (`x64`, `arm64`, `ia32`), matching the
 * electron-builder `Arch` enum keys.
 */
function ripgrepPlatformPackage(platformName: ElectronPlatform, arch: Arch) {
  return `@vscode/ripgrep-${platformName}-${Arch[arch]}`;
}
