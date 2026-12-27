import {
  DeviceIdSchema,
  newDeviceId,
  whenWorkspaceHasPhone,
} from "@instrument-org/workspace/device";
import { type CopierClient } from "@instrument-org/workspace/local-records";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DRAFTS_CHANNEL, type DraftOpBatch } from "@/shared/drafts";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import { startMainPlace } from "@/tests/main-place";
import { ipcMain } from "electron";

import { openDrafts } from "./serve-drafts";

const workspace = vi.hoisted(() => ({ dir: "" }));

vi.mock("electron", () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  shell: { trashItem: vi.fn() },
}));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  getWorkspaceFolder: () => workspace.dir,
  workspaceMachineDir: () => path.join(workspace.dir, "machine"),
  workspaceWindowDir: () => path.join(workspace.dir, "window"),
}));
vi.mock("../lib/electron-logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
// The real look, watched for the folder it is given.
vi.mock("@instrument-org/workspace/device", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@instrument-org/workspace/device")>();
  return {
    ...real,
    whenWorkspaceHasPhone: vi.fn(real.whenWorkspaceHasPhone),
  };
});

const HERE = DeviceIdSchema.parse("dev_AAAAAAAA");

let copier: CopierClient | undefined;

afterEach(() => {
  copier?.stop();
  fs.rmSync(workspace.dir, { force: true, recursive: true });
});

it("finds a phone using the workspace in main's place, with no workspace config set", async () => {
  workspace.dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "serve-drafts-")),
  );
  copier = startMainPlace({ device: HERE, rootDir: workspace.dir });
  const phone = path.join(copier.localDir, newDeviceId());
  fs.mkdirSync(phone, { recursive: true });
  fs.writeFileSync(
    path.join(phone, "device.json"),
    JSON.stringify({ name: "iPhone", platform: "ios" }),
  );

  openDrafts(HERE, { onDiskFull: vi.fn() });

  await vi.waitFor(() => {
    expect(whenWorkspaceHasPhone).toHaveBeenCalled();
  });
  await expect(
    vi.mocked(whenWorkspaceHasPhone).mock.results[0]?.value,
  ).resolves.toBe(true);
});

it("applies a window's change sent while the workspace starts once its drafts are open, in place of refusing it", async () => {
  workspace.dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "serve-drafts-")),
  );
  // Fresh modules: the drafts this file opened above are not open here.
  vi.resetModules();
  const drafts = await import("./serve-drafts");
  const run = await import("@/electron-main/lib/workspace-run");
  const place = await import("@/tests/main-place");
  vi.mocked(ipcMain.handle).mockClear();
  drafts.serveDrafts();
  const apply = vi
    .mocked(ipcMain.handle)
    .mock.calls.find(([channel]) => channel === DRAFTS_CHANNEL.apply)?.[1];
  let started: () => void = () => undefined;
  run.noteStarting(
    new Promise<void>((resolve) => {
      started = resolve;
    }),
  );

  // The window came up before the launch's upgrades were done.
  const applied = apply?.({} as never, {
    client: "window",
    ops: [
      {
        draft: { createdAt: 1, id: "a", updatedAt: 1, words: "Plan the trip" },
        type: "create",
      },
    ],
    seq: 1,
  });
  copier = place.startMainPlace({ device: HERE, rootDir: workspace.dir });
  drafts.openDrafts(HERE, { onDiskFull: vi.fn() });
  started();
  await applied;

  const seen: string[] = [];
  drafts.watchDrafts((snapshot) => {
    seen.push(...snapshot.drafts.map((draft) => draft.words));
  });
  expect(seen).toEqual(["Plan the trip"]);
});

/**
 * A launch of main's drafts in fresh modules, as far as its windows' changes:
 * served, and its start under way until `started` settles.
 */
async function launch(started: Promise<void>) {
  vi.resetModules();
  const drafts = await import("./serve-drafts");
  const run = await import("@/electron-main/lib/workspace-run");
  const place = await import("@/tests/main-place");
  vi.mocked(ipcMain.handle).mockClear();
  drafts.serveDrafts();
  const handler = vi
    .mocked(ipcMain.handle)
    .mock.calls.find(([channel]) => channel === DRAFTS_CHANNEL.apply)?.[1];
  run.noteStarting(started);
  return {
    apply: (batch: DraftOpBatch) => handler?.({} as never, batch),
    drafts,
    /** Opens the drafts, with main's place set as the start sets it. */
    open: () => {
      copier = place.startMainPlace({ device: HERE, rootDir: workspace.dir });
      drafts.openDrafts(HERE, { onDiskFull: vi.fn() });
    },
  };
}

/** Every draft's words, once the drafts' first read is over. */
async function wordsOnceRead(
  drafts: typeof import("./serve-drafts"),
): Promise<string[]> {
  return new Promise((resolve) => {
    const stop = drafts.watchDrafts((snapshot) => {
      if (snapshot.loading === undefined) {
        stop();
        resolve(snapshot.drafts.map((draft) => draft.words));
      }
    });
  });
}

it("applies a change sent while the drafts are read after the ones held before they opened", async () => {
  workspace.dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "serve-drafts-")),
  );
  const { apply, drafts, open } = await launch(Promise.resolve());
  const held = apply({
    client: "window",
    ops: [
      {
        draft: { createdAt: 1, id: "a", updatedAt: 1, words: "Plan" },
        type: "create",
      },
    ],
    seq: 1,
  });
  // The upgrades are done and the drafts' first read is under way.
  open();
  const sent = apply({
    client: "window",
    ops: [{ at: 2, id: "a", set: { words: "Plan the trip" }, type: "update" }],
    seq: 2,
  });
  await Promise.all([held, sent]);

  const seen: string[] = [];
  drafts.watchDrafts((snapshot) => {
    seen.push(...snapshot.drafts.map((draft) => draft.words));
  });
  expect(seen).toEqual(["Plan the trip"]);
});

describe("a window's changes sent while a launch's upgrades run, and the app quits", () => {
  it("are applied by the next launch once its drafts are open", async () => {
    workspace.dir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "serve-drafts-")),
    );
    // A quit approved during the upgrades: the start never settles.
    const first = await launch(new Promise<void>(() => undefined));
    void first.apply({
      client: "window",
      ops: [
        {
          draft: { createdAt: 1, id: "a", updatedAt: 1, words: "Plan" },
          type: "create",
        },
      ],
      seq: 1,
    });
    void first.apply({
      client: "window",
      ops: [
        {
          at: 2,
          id: "a",
          set: { words: "Plan the trip" },
          type: "update",
        },
      ],
      seq: 2,
    });

    const second = await launch(Promise.resolve());
    second.open();

    expect(await wordsOnceRead(second.drafts)).toEqual(["Plan the trip"]);
    expect(
      fs.readdirSync(
        path.join(workspace.dir, "machine", "waiting-ops", "drafts"),
      ),
    ).toEqual([]);
  });

  it("leave a draft changed since on another device as that device left it", async () => {
    workspace.dir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "serve-drafts-")),
    );
    const first = await launch(new Promise<void>(() => undefined));
    void first.apply({
      client: "window",
      ops: [{ at: 2, id: "a", set: { words: "From the Mac" }, type: "update" }],
      seq: 1,
    });
    // The phone wrote the draft after the Mac's change was made.
    const folder = path.join(workspaceLayout(workspace.dir).draftsDir, "plan");
    fs.mkdirSync(folder, { recursive: true });
    const later = new Date(Date.now() + 60_000).toISOString().slice(0, 19);
    fs.writeFileSync(
      path.join(folder, "DRAFT.md"),
      `---\nid: a\ncreated: 2026-01-01T00:00:00Z\nupdated: ${later}Z\n---\nFrom the phone\n`,
    );

    const second = await launch(Promise.resolve());
    second.open();

    expect(await wordsOnceRead(second.drafts)).toEqual(["From the phone"]);
  });
});
