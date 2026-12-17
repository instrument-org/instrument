// What `app.asar` may hold. electron-builder's `files` is a list of patterns
// whose merging is easy to get wrong, and a wrong one packs the app's sources
// and source maps without a word.

const PACKED_AT_TOP = new Set([
  "node_modules",
  "out",
  "package.json",
  "resources",
]);

/**
 * The entries of `app.asar`, as `listPackage` gives them, that the app never
 * loads: anything outside the folders it is packed from, and source maps.
 */
export function findStrayAsarFiles(entries: string[]) {
  return entries
    .map((entry) => entry.replaceAll("\\", "/").replace(/^\//, ""))
    .filter(
      (file) =>
        !PACKED_AT_TOP.has(file.split("/")[0] ?? "") || file.endsWith(".map"),
    );
}
