import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);

// Shared values for the build-time globals declared in
// src/lib/ffmpeg.ts, src/lib/seven-zip.ts, src/lib/darkline.ts,
// src/lib/data-tools.ts, src/lib/agent-browser.ts, src/lib/speech/files.ts and
// src/lib/pictures/pdfium-wasm.ts. ffmpeg, 7-Zip, Darkline, gawk, jq, sed,
// sqlite3 and the speech model are the copies `pnpm --filter
// @instrument-org/studio ffmpeg:download`, `7zip:download`,
// `darkline:download`, `data-tools:download` and `speech:download` vendor. Used by vitest.config.ts (via vite `define`)
// and by define-globals-apply.ts (assigned to globalThis at runtime since tsx
// doesn't process `define`).
export const GLOBAL_DEFINES = {
  __AGENT_BROWSER_DIR__: path.dirname(
    require.resolve("agent-browser/package.json"),
  ),
  __DARKLINE_DIR__: path.resolve(
    import.meta.dirname,
    "../../../../apps/studio/resources/darkline",
  ),
  __DATA_TOOLS_DIR__: path.resolve(
    import.meta.dirname,
    "../../../../apps/studio/resources/data-tools",
  ),
  __FFMPEG_DIR__: path.resolve(
    import.meta.dirname,
    "../../../../apps/studio/resources/ffmpeg",
  ),
  __PDFIUM_WASM_PATH__: require.resolve("@embedpdf/pdfium/pdfium.wasm"),
  __SEVEN_ZIP_DIR__: path.resolve(
    import.meta.dirname,
    "../../../../apps/studio/resources/7zip",
  ),
  __SPEECH_DIR__: path.resolve(
    import.meta.dirname,
    "../../../../apps/studio/resources/speech",
  ),
  __SPEECH_WASM_PATH__: require.resolve("phonon-tts/wasm/phonon_tts_bg.wasm"),
};

export function applyGlobalDefines() {
  Object.assign(globalThis, GLOBAL_DEFINES);
}
