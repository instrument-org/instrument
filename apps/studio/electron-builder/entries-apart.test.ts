import { describe, expect, it } from "vitest";

import { entriesLoadedByAnother } from "./entries-apart";

const entry = (fileName: string, imports: string[], lazy: string[] = []) => ({
  dynamicImports: lazy,
  fileName,
  imports,
  isEntry: true,
});
const chunk = (fileName: string, imports: string[], lazy: string[] = []) => ({
  ...entry(fileName, imports, lazy),
  isEntry: false,
});

describe("the guard that keeps the main build's programs apart", () => {
  it("follows an import() to a chunk that shares an entry's own", () => {
    expect(
      entriesLoadedByAnother([
        entry("index.js", ["shared.js"], ["files.js"]),
        entry("workspace-host.js", ["shared.js"]),
        chunk("files.js", ["electron.js", "shared.js"]),
        chunk("electron.js", ["workspace-host.js"]),
        chunk("shared.js", []),
      ]),
    ).toEqual([["index.js", "files.js", "electron.js", "workspace-host.js"]]);
  });

  it("lets a chunk an entry loads import that entry back", () => {
    expect(
      entriesLoadedByAnother([
        entry("index.js", ["node:fs"], ["update.js"]),
        entry("bash-worker.js", ["shared.js"]),
        chunk("update.js", ["index.js"]),
        chunk("shared.js", []),
      ]),
    ).toEqual([]);
  });
});
