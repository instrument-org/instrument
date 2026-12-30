import path from "node:path";

/**
 * PDFium's WebAssembly, as Studio's build copies it into `resources/vendor/`.
 * Dev, tests and scripts bake in its absolute path. A packaged build bakes
 * in null: electron-builder unpacks `resources/**` into `app.asar.unpacked/`
 * beside the asar, under the process's resources path.
 */
declare const __PDFIUM_WASM_PATH__: null | string;

/** Where PDFium's WebAssembly is, which the picture and PDF workers draw and read PDFs with. */
export function pdfiumWasmPath(): string {
  if (__PDFIUM_WASM_PATH__ !== null) {
    return __PDFIUM_WASM_PATH__;
  }
  const resources: unknown = Reflect.get(process, "resourcesPath");
  if (typeof resources !== "string") {
    throw new TypeError(
      "PDFium is resolved from Electron's resources path, and this process has none",
    );
  }
  return path.join(
    resources,
    "app.asar.unpacked",
    "resources",
    "vendor",
    "pdfium.wasm",
  );
}
