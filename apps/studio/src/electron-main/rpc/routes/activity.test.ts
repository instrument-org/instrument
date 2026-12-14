import { type Action } from "@instrument-org/workspace/electron";
import { call, os } from "@orpc/server";
import { expect, it, vi } from "vitest";

import { type InitialRPCContext } from "../context";

const cleared = vi.hoisted((): { which?: (action: Action) => boolean }[] => []);

vi.mock("@/electron-main/rpc/base", () => ({ base: os }));
vi.mock("@/electron-main/browser-view/download-list", () => ({
  clearDownloads: vi.fn(),
  removeDownloadsAt: vi.fn(),
}));
vi.mock("@/electron-main/browser-view/history-store", () => ({
  getHistoryStore: () => ({ clearFileOpens: vi.fn() }),
}));
vi.mock("electron", () => ({ app: {}, BrowserWindow: {}, dialog: {} }));
vi.mock("@/electron-main/windows/calling-window", () => ({
  getCallingWindow: vi.fn(),
}));
vi.mock("@instrument-org/workspace/electron", async (original) => ({
  ...(await original<object>()),
  actionLog: () => ({
    clear: (_since?: number, which?: (action: Action) => boolean) => {
      cleared.push(which === undefined ? {} : { which });
    },
  }),
  clearOwnActivity: vi.fn(),
}));

import { activity } from "./activity";

it("keeps a permission row when both boxes are cleared", async () => {
  await call(
    activity.clear,
    { changes: true, opened: true, requests: false },
    // Nothing of the context is read on this path.
    { context: {} as unknown as InitialRPCContext },
  );
  const at = new Date(0).toISOString();
  const taken = cleared[0]?.which;
  expect(
    (
      [
        { at, did: "allowed", kind: "permission", path: "/Users/mac-user" },
        { at, kind: "folder", path: "/Users/mac-user/Documents" },
        { at, kind: "edit", path: "/Users/mac-user/Documents/list.md" },
      ] satisfies Action[]
    ).map((action) => taken?.(action) ?? true),
  ).toEqual([false, true, true]);
});
