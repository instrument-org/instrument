// land: every landing. It reads main's source and the workspace's as text,
// which `vitest related` cannot trace.
// turn end: apps/studio/src/electron-main/**/*.ts, apps/studio/src/shared/**/*.ts, packages/*/src/**/*.ts, packages/*/package.json

import path from "node:path";
import { describe, expect, it } from "vitest";

import { MAIN_STARTUP_BANS } from "./check-startup-bundle.ts";
import {
  chainTo,
  importGraph,
  REPO,
  repoPath,
  STUDIO,
} from "./import-graph.ts";

/** What main evaluates to start, as `electron.vite.config.ts` measures it. */
const MAIN_STARTUP_ROOTS = ["boot.ts", "before-ready.ts", "index.ts"].map(
  (file) => path.join(STUDIO, "src/electron-main", file),
);

describe("main's startup", () => {
  const { externals, importedBy } = importGraph(MAIN_STARTUP_ROOTS);

  it("loads none of the workspace's actor, routers or shell", () => {
    const banned = [...importedBy.keys()].flatMap((file) => {
      return MAIN_STARTUP_BANS.modules.some((pattern) =>
        pattern.test(repoPath(file)),
      )
        ? [chainTo(file, importedBy)]
        : [];
    });
    const packages = MAIN_STARTUP_BANS.packages.flatMap((name) => {
      const from = externals.get(name);
      return from ? [`${chainTo(from, importedBy)} > ${name}`] : [];
    });
    expect([...banned, ...packages]).toEqual([]);
  });
});

describe("the AI gateway's entry for main", () => {
  it("loads neither the AI SDK nor the MCP SDK", () => {
    const { externals, importedBy } = importGraph([
      path.join(REPO, "packages/ai-gateway/src/electron.ts"),
    ]);
    const loaded = [
      "ai",
      "@ai-sdk/gateway",
      "@modelcontextprotocol/sdk",
    ].flatMap((name) => {
      const from = externals.get(name);
      return from ? [`${chainTo(from, importedBy)} > ${name}`] : [];
    });
    expect(loaded).toEqual([]);
  });
});
