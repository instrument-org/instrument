import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { runtimeLayout } from "../runtime-dir";
import { speechVersion } from "./release";

/**
 * Where a checkout has the speech model and voices, as
 * apps/studio/scripts/download-speech.ts vendors them into Studio's
 * `resources/speech/`, and the engine's WebAssembly, as Studio's build copies
 * it into `resources/vendor/`. Dev, tests and scripts bake in their absolute
 * paths. A packaged build bakes in null: it carries the WebAssembly, which
 * electron-builder unpacks into `app.asar.unpacked/` beside the asar, under
 * the process's resources path, and downloads the model and voices.
 */
declare const __SPEECH_DIR__: null | string;
declare const __SPEECH_WASM_PATH__: null | string;

/**
 * The folder the engine reads the model and voices from: the checkout's,
 * where it has the ones this build is pinned to, and otherwise the one they
 * are downloaded into (`speechDownload`).
 */
export function speechModelDir(runtimeDir: string): string {
  return __SPEECH_DIR__ !== null && isVendored(__SPEECH_DIR__)
    ? __SPEECH_DIR__
    : path.join(runtimeLayout(runtimeDir).speech, speechVersion());
}

function isVendored(dir: string): boolean {
  const marker = path.join(dir, ".version");
  return (
    existsSync(marker) &&
    // oxlint-disable-next-line studio/no-sync-content-read -- a checkout's own file, never a workspace's
    readFileSync(marker, "utf8").trim() === speechVersion()
  );
}

export function speechWasmPath(): string {
  if (__SPEECH_WASM_PATH__ !== null) {
    return __SPEECH_WASM_PATH__;
  }
  const resources: unknown = Reflect.get(process, "resourcesPath");
  if (typeof resources !== "string") {
    throw new TypeError(
      "The speech engine is resolved from Electron's resources path, and this process has none",
    );
  }
  return path.join(
    resources,
    "app.asar.unpacked",
    "resources",
    "vendor",
    "speech.wasm",
  );
}
