// land: every landing. It reads source as text, which `vitest related` cannot
// trace to the change that breaks it, so `land-checks.sh tests` always runs it.
// turn end, regenerating: apps/studio/src/client/components/settings/*, apps/studio/src/electron-main/menus/*, apps/studio/src/shared/*, packages/workspace/system-skills/instrument-guide/reference.md
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

import workspacePackage from "@instrument-org/workspace/package.json";

import { productGuideReference } from "./product-guide";

// Loading the menu bar's modules on a busy computer outlasts the default 5 s.
vi.setConfig({ testTimeout: 30_000 });

// The menu bar is built as the main process builds it on a Mac, with the
// little of Electron it touches while building stood in for.
vi.mock("electron", () => ({
  app: { getName: () => "Instrument" },
  BrowserWindow: { getFocusedWindow: () => null },
  Menu: { getApplicationMenu: () => null },
  nativeImage: { createMenuSymbol: () => ({}) },
  shell: {},
}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  getWorkspacePreferences: () => ({ get: () => undefined }),
  isDeveloperMode: () => false,
  showsBookmarksBar: () => true,
  toggleBookmarksBar: () => undefined,
}));
// What its items do, none of which building the menu runs.
vi.mock("@/electron-main/app-command", () => ({ runAppCommand: () => {} }));
vi.mock("@/electron-main/lib/open-external", () => ({}));
vi.mock("@/electron-main/rpc/publisher", () => ({ publisher: {} }));
vi.mock("@/electron-main/stores/workspace/window-state", () => ({}));
vi.mock("@/electron-main/lib/setup-state", () => ({ isSetupUp: () => false }));
// Loading the agent takes longer than this test may, and picks programs by the
// platform it loads on, so the menus reach the workspace's entries for main
// only for their types.
for (const [entry, file] of Object.entries(workspacePackage.exports)) {
  if (file.startsWith("./src/entries/")) {
    const name = entry.replace("./", "@instrument-org/workspace/");
    vi.doMock(name, () => {
      throw new Error(
        `The menu bar's modules load ${name}. Import what they need from a module that does not.`,
      );
    });
  }
}

async function macMenuBar() {
  const platform = process.platform;
  Object.defineProperty(process, "platform", { value: "darwin" });
  try {
    const { createAppWindowMenu } =
      await import("@/electron-main/menus/app-window");
    return createAppWindowMenu({
      canMerge: true,
      canReopenClosed: true,
      isAnswered: () => true,
      mergeAll: () => {},
      offered: new Map(),
      openHelp: () => {},
      openWindows: [],
      openNew: () => {},
      openNewWithChat: () => {},
      openNewScheduledChat: () => {},
      reopenClosed: () => {},
      reopenEntry: () => {},
      recentlyClosed: [],
      reopenClosedWindow: () => {},
    });
  } finally {
    Object.defineProperty(process, "platform", { value: platform });
  }
}

const GUIDE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../../packages/workspace/system-skills/instrument-guide",
);

describe("the product guide skill", () => {
  it("carries the reference as the app has it, so a new setting reaches the agent with the change that adds it", async () => {
    await expect(
      productGuideReference({ menus: await macMenuBar() }),
    ).toMatchFileSnapshot(path.join(GUIDE_DIR, "reference.md"));
  });
});
