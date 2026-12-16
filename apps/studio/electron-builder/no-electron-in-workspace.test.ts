import { describe, expect, it } from "vitest";

import { electronImportChains } from "./no-electron-in-workspace";

/** A module graph from `importer -> imported` pairs; a `?` marks a dynamic import. */
function graph(edges: string[]) {
  const imports = new Map<
    string,
    { dynamicallyImportedIds: string[]; importedIds: string[] }
  >();
  for (const edge of edges) {
    const [from = "", to = ""] = edge.split(/ -\??> /);
    const entry = imports.get(from) ?? {
      dynamicallyImportedIds: [],
      importedIds: [],
    };
    imports.set(from, entry);
    (edge.includes("-?>")
      ? entry.dynamicallyImportedIds
      : entry.importedIds
    ).push(to);
  }
  return electronImportChains(imports.keys(), (id) => imports.get(id) ?? null);
}

const workspace = "/repo/packages/workspace/src/lib";
const pnpm = "/repo/node_modules/.pnpm";

describe("the guard against Electron in the workspace package", () => {
  it("finds an import through a dependency the build bundles", () => {
    expect(
      graph([
        `${workspace}/a.ts -> ${workspace}/b.ts`,
        `${workspace}/b.ts -> ${pnpm}/log@1/node_modules/log/index.js`,
        `${pnpm}/log@1/node_modules/log/index.js -?> electron`,
      ]),
    ).toEqual([
      [
        `${workspace}/b.ts`,
        `${pnpm}/log@1/node_modules/log/index.js`,
        "electron",
      ],
      [
        `${workspace}/a.ts`,
        `${workspace}/b.ts`,
        `${pnpm}/log@1/node_modules/log/index.js`,
        "electron",
      ],
    ]);
  });

  it("finds an import of an Electron-only package main leaves external", () => {
    expect(graph([`${workspace}/a.ts -> electron-store`])).toEqual([
      [`${workspace}/a.ts`, "electron-store"],
    ]);
  });

  it("leaves Studio's own imports of Electron and of the workspace alone", () => {
    expect(
      graph([
        "/repo/apps/studio/src/electron-main/index.ts -> electron",
        `/repo/apps/studio/src/electron-main/index.ts -> ${workspace}/a.ts`,
        `${workspace}/a.ts -> ${pnpm}/zod@4/node_modules/zod/index.js`,
      ]),
    ).toEqual([]);
  });
});
