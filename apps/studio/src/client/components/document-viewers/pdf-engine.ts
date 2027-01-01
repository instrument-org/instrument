import { PDF_ENGINE_WASM_URL } from "@/client/lib/document-viewers";
import { localEngine } from "@embedpdf/engine";

/**
 * One engine for the window: it compiles its wasm in a worker the first time
 * a PDF opens, and every viewer shares it. The worker starts from a `blob:`
 * address, which the page's policy allows, and the wasm comes from the app's
 * own files.
 */
export const pdfEngine = localEngine({
  wasmUrl: PDF_ENGINE_WASM_URL,
  worker: "inline",
});
