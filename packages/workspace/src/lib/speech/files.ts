import path from "node:path";

/**
 * The speech model and voices, as apps/studio/scripts/download-speech.ts
 * vendors them into Studio's `resources/speech/`, and the engine's
 * WebAssembly, as Studio's build copies it into `resources/vendor/`. Dev,
 * tests and scripts bake in their absolute paths. A packaged build bakes in
 * null: electron-builder unpacks `resources/**` into `app.asar.unpacked/`
 * beside the asar, under the process's resources path.
 */
declare const __SPEECH_DIR__: null | string;
declare const __SPEECH_WASM_PATH__: null | string;

function packagedResource(...parts: string[]): string {
  const resources: unknown = Reflect.get(process, "resourcesPath");
  if (typeof resources !== "string") {
    throw new TypeError(
      "The speech model is resolved from Electron's resources path, and this process has none",
    );
  }
  return path.join(resources, "app.asar.unpacked", "resources", ...parts);
}

export function speechFilePaths(): { modelDir: string; wasmPath: string } {
  return {
    modelDir: __SPEECH_DIR__ ?? packagedResource("speech"),
    wasmPath: __SPEECH_WASM_PATH__ ?? packagedResource("vendor", "speech.wasm"),
  };
}
