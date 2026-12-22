import { type Action } from "@instrument-org/workspace/electron";
import { call, os } from "@orpc/server";
import { expect, it, vi } from "vitest";

import { type InitialRPCContext } from "../context";

const cleared = vi.hoisted(
  (): {
    kinds: Record<string, boolean>;
    otherKinds: boolean;
    since?: number;
  }[] => [],
);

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
vi.mock("@/electron-main/lib/workspace-host-client", () => ({
  hostClient: () => ({
    internal: {
      activity: {
        clearActions: (input: (typeof cleared)[number]) => {
          cleared.push(input);
          return Promise.resolve();
        },
        clearOwnActivity: vi.fn(),
      },
    },
  }),
}));

import { activity } from "./activity";

const at = new Date(0).toISOString();
const ROWS = [
  { at, did: "allowed", kind: "permission", path: "/Users/mac-user" },
  { at, kind: "folder", path: "/Users/mac-user/Documents" },
  { at, kind: "edit", path: "/Users/mac-user/Documents/list.md" },
  { at, did: "added", kind: "change", name: "Recipes", thing: "bookmark" },
  // A capped line that stopped the whole day.
  { at, dropped: 3, kind: "capped", of: "day" },
] satisfies Action[];

it.each([
  { changes: true, opened: true, taken: [false, true, true, true, true] },
  { changes: false, opened: true, taken: [false, true, false, false, false] },
])(
  "takes what the boxes picked and keeps a permission row (changes $changes, opened $opened)",
  async ({ changes, opened, taken }) => {
    cleared.length = 0;
    await call(
      activity.clear,
      { changes, opened, requests: false },
      // Nothing of the context is read on this path.
      { context: {} as unknown as InitialRPCContext },
    );
    const [{ kinds, otherKinds } = { kinds: {}, otherKinds: false }] = cleared;
    // As the action log reads the kinds it is handed (`clearActions`).
    const takes = (action: Action) => {
      const kind = action.kind === "capped" ? action.of : action.kind;
      return Object.hasOwn(kinds, kind) ? kinds[kind] : otherKinds;
    };
    expect(ROWS.map(takes)).toEqual(taken);
  },
);
