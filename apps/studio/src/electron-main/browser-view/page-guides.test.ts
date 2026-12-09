import { type Draft, type DraftsSnapshot } from "@/shared/drafts";
import { type GuideProgress } from "@/shared/guides";
import {
  type ChatId,
  type DeviceId,
  openSyncedStore,
  type SyncedStore,
} from "@instrument-org/workspace/electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { requestText } from "./guide-progress";
import { serveGuides, writeGuidesAs } from "./page-guides";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock("./log", () => ({ log: { info: vi.fn(), warn: vi.fn() } }));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  getWorkspaceFeatures: () => ({ context_ring: false, guides: true }),
}));
const workspace = vi.hoisted(() => ({ dir: "" }));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  getWorkspaceFolder: () => workspace.dir,
}));
// The real store, unwatched, so each one a test opens is closed after it.
const opened = vi.hoisted((): SyncedStore[] => []);
vi.mock(
  import("@instrument-org/workspace/electron"),
  async (importOriginal) => {
    const real = await importOriginal();
    return {
      ...real,
      openSyncedStore: vi.fn(async (options) => {
        const store = await real.openSyncedStore({ ...options, watch: false });
        opened.push(store);
        return store;
      }),
    };
  },
);

const DEVICE = "dev_AAAAAAAA" as DeviceId;
const CHAT = "2026-12-08-pricing-comparison" as ChatId;
const QUOTE = "Compare pricing · Step 1 · Collect the plans";

const devicesDir = () => path.join(workspace.dir, ".instrument", "devices");

beforeEach(() => {
  workspace.dir = fs.mkdtempSync(path.join(os.tmpdir(), "page-guides-"));
  writeGuidesAs(DEVICE);
  vi.mocked(openSyncedStore).mockClear();
});

afterEach(() => {
  for (const store of opened.splice(0)) {
    store.close();
  }
  fs.rmSync(workspace.dir, { force: true, recursive: true });
});

/** Serves the guides over drafts a test changes, answering the change. */
function serve() {
  let listener: ((snapshot: DraftsSnapshot) => void) | undefined;
  serveGuides({
    drafts: {
      stage: () => Promise.reject(new Error("not staged here")),
      unstage: () => Promise.resolve(true),
      watch: (each) => {
        listener = each;
      },
    },
    entryOf: () => undefined,
    personUsedAt: () => undefined,
    windows: {
      open: () => {},
      start: () => Promise.reject(new Error("not started here")),
      statusOf: () => ({}),
      watch: () => {},
    },
  });
  return (drafts: Draft[]) => listener?.({ acks: {}, drafts });
}

const sentDraft = (id: string): Draft => ({
  createdAt: 1,
  id,
  send: { chatId: CHAT, messageId: "m1", stage: "sent" },
  updatedAt: 1,
  words: requestText(QUOTE, "Find each plan's price."),
});

describe("the guides at a change to the drafts", () => {
  it("opens no store in a workspace no guide was used in", async () => {
    const change = serve();
    change([sentDraft("d1")]);
    change([]);
    // Each change looks for the store's files before opening it.
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(openSyncedStore).not.toHaveBeenCalled();
  });

  it("settles a request an earlier run kept once its draft is sent", async () => {
    const earlier = await openSyncedStore({
      device: DEVICE,
      devicesDir: devicesDir(),
      domain: "guides",
    });
    await earlier.apply([
      {
        key: "pricing",
        t: "set",
        value: {
          steps: {
            plans: {
              request: { digest: "d", draft: "d1", quote: QUOTE },
            },
          },
        } satisfies GuideProgress,
      },
    ]);
    vi.mocked(openSyncedStore).mockClear();

    serve()([sentDraft("d1")]);

    await vi.waitFor(async () => {
      const store = await openSyncedStore({
        device: DEVICE,
        devicesDir: devicesDir(),
        domain: "guides",
      });
      expect(store.get("pricing")).toMatchObject({
        steps: { plans: { chat: CHAT } },
      });
    });
  });
});
