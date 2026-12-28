// Leaves one copy in the renderer's build of what the document viewers carry
// as data. The Word, PowerPoint and Excel libraries each embed the same office
// fonts, and the Excel one embeds its chart engine, as JavaScript modules of
// base64: once per library, and again for a library's worker.

import type { Plugin } from "vite";

import { realpathSync } from "node:fs";
import fs from "node:fs/promises";
import { findPackageJSON } from "node:module";
import path from "node:path";
import { gunzipSync } from "node:zlib";

/** Each library's built files. */
function libraryDirs() {
  return ["react-docx", "react-pptx", "react-xlsx"].map((name) => {
    const manifest = findPackageJSON(`@extend-ai/${name}`, import.meta.url);
    if (!manifest) {
      throw new Error(`@extend-ai/${name} is not installed`);
    }
    return path.join(realpathSync(path.dirname(manifest)), "dist");
  });
}

/** A base64 literal long enough to be a font or an engine. */
const EMBEDDED_DATA = /[A-Za-z0-9+/=]{20000,}/g;

/** The libraries' modules holding embedded data, each with its text less comments and spacing. */
async function dataModules() {
  const modules: { file: string; text: string }[] = [];
  for (const dir of libraryDirs()) {
    for (const name of (await fs.readdir(dir)).toSorted()) {
      if (!/-[A-Z0-9]{8}\.js$/.test(name)) {
        continue;
      }
      const file = path.join(dir, name);
      const code = await fs.readFile(file, "utf8");
      if (code.search(EMBEDDED_DATA) !== -1) {
        const text = code.replaceAll(/^\s*\/\/.*$/gm, "").replaceAll(/\s/g, "");
        modules.push({ file, text });
      }
    }
  }
  return modules;
}

/**
 * Resolves every module of embedded data that says the same as another to the
 * first of them. The renderer and its workers are built apart, so both take
 * the plugin: they then write the same module under the same name, one file.
 * One that imports something is written twice even so, since each build names
 * the file it imports from differently; the Excel library's shape engine
 * (`loader-*`, 0.5 MB) is the only one.
 */
export function oneCopyOfViewerData(): Plugin {
  const firstOf = new Map<string, string>();
  return {
    apply: "build",
    async buildStart() {
      const byText = new Map<string, string>();
      for (const { file, text } of await dataModules()) {
        const first = byText.get(text) ?? file;
        byText.set(text, first);
        firstOf.set(file, first);
      }
    },
    enforce: "pre",
    name: "one-copy-of-viewer-data",
    resolveId(source, importer) {
      return importer && source.startsWith("./")
        ? firstOf.get(path.resolve(path.dirname(importer), source))
        : undefined;
    },
  };
}

/**
 * The WebAssembly the libraries embed. Each is also a file the library names
 * for a browser that cannot unpack the embedded copy, which Chromium can.
 */
export async function embeddedWasm(): Promise<Buffer[]> {
  const engines: Buffer[] = [];
  for (const { text } of await dataModules()) {
    for (const [data] of text.matchAll(EMBEDDED_DATA)) {
      const bytes = Buffer.from(data, "base64");
      if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
        engines.push(gunzipSync(bytes));
      }
    }
  }
  return engines;
}
