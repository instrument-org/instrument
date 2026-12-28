// land: every landing. It bundles main's source and the workspace's, which
// `vitest related` cannot trace.
// turn end: apps/studio/src/electron-main/**/*.ts, apps/studio/src/shared/**/*.ts, packages/*/src/**/*.ts, packages/*/package.json

import { MainConfigFactory } from "electron-vite";
import path from "node:path";
import { build } from "vite";
import { expect, it } from "vitest";

import { hostOnlyChains, noHostOnlyModules } from "./host-only-modules";

const STUDIO = path.resolve(import.meta.dirname, "..");

it("builds main with no module that is the workspace's host's alone", async () => {
  // As `electron.vite.config.ts` builds main, but for what is about its output.
  const main = new MainConfigFactory(
    {
      build: {
        externalizeDeps: {
          exclude: ["ai-gateway", "shared", "workspace"].map(
            (name) => `@instrument-org/${name}`,
          ),
        },
        lib: { entry: path.join(STUDIO, "src/electron-main/boot.ts") },
        write: false,
      },
      plugins: [noHostOnlyModules()],
      resolve: { alias: { "@": path.join(STUDIO, "src") } },
    },
    { configFile: false, logLevel: "error" },
    { root: STUDIO },
  );
  await expect(build(await main.build())).resolves.toBeDefined();
}, 60_000);

it("names the import that keeps a host-only module, past one that uses none of it", () => {
  const module = (name: string) => `/repo/packages/workspace/src/${name}.ts`;
  const boot = "/repo/apps/studio/src/electron-main/boot.ts";
  const files = "/repo/apps/studio/src/electron-main/files.ts";
  const imports: Record<string, string[]> = {
    [boot]: [module("launch"), files],
    [files]: [module("lib/protection")],
    [module("launch")]: [module("lib/workspace-places")],
    [module("lib/protection")]: [module("lib/workspace-places")],
  };
  expect(
    hostOnlyChains({
      entries: [boot],
      importsOf: (id) => imports[id] ?? [],
      kept: new Map(
        Object.entries({
          [boot]: "launch(); files();",
          [files]: "blocked();",
          [module("launch")]: "function launch() {}",
          [module("lib/records/chat-records")]: "",
          [module("lib/protection")]: "dir = workspacePlaces$1().runtimeDir",
          [module("lib/workspace-places")]: "function workspacePlaces$1() {}",
        }).map(([id, code]) => [id, { code, exports: ["workspacePlaces"] }]),
      ),
    }),
  ).toEqual([
    [boot, files, module("lib/protection"), module("lib/workspace-places")],
  ]);
});
