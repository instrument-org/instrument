import { DeviceIdSchema, newDeviceId } from "@instrument-org/workspace/device";
import { type CopierClient } from "@instrument-org/workspace/local-records";
import { openSyncedStore } from "@instrument-org/workspace/synced-stores";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import { startMainPlace } from "@/tests/main-place";

import { startGettingStarted } from "./make-getting-started";
import { recordGettingStartedMade } from "./made-once";

vi.mock("electron", () => ({ app: { isPackaged: false } }));
vi.mock("@/electron-main/drafts/serve-drafts", () => ({
  applyDraftOpsInMain: vi.fn(),
  watchDrafts: vi.fn(),
}));
vi.mock("@/electron-main/lib/electron-logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock("@/electron-main/lib/setup-state", () => ({
  isSetupUp: () => false,
  setupStateKnown: () => Promise.resolve(),
  setupStillAsks: () => false,
}));
vi.mock("@/electron-main/stores/workspace/kept-state", () => ({
  changeProjectWells: vi.fn(),
}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  getWorkspaceFeatures: () => ({}),
}));
vi.mock("@/electron-main/windows/app-window", () => ({
  listGettingStarted: vi.fn(),
}));
// The project another computer made is gone here.
vi.mock("@/electron-main/lib/workspace-host-client", () => ({
  hostClient: () => ({
    internal: { chats: { listProjects: () => Promise.resolve([]) } },
  }),
}));

const HERE = DeviceIdSchema.parse("dev_AAAAAAAA");
const THERE = newDeviceId();

let rootDir = "";
let copier: CopierClient | undefined;

afterEach(() => {
  copier?.stop();
  fs.rmSync(rootDir, { force: true, recursive: true });
});

it("reads and records Getting started another computer made in main's place, with no workspace places installed", async () => {
  rootDir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "getting-started-")),
  );
  copier = startMainPlace({ device: HERE, rootDir });
  const devicesDir = copier.localDir;
  const there = await openSyncedStore({
    device: THERE,
    devicesDir,
    domain: "onboarding",
    watch: false,
  });
  await recordGettingStartedMade(
    there,
    { computers: [HERE, THERE], drafts: ["d1"], project: "p1" },
    THERE,
  );
  there.close();

  startGettingStarted({
    device: HERE,
    records: { lookedOnce: () => Promise.resolve() },
  });

  await vi.waitFor(() => {
    expect(
      fs.readFileSync(path.join(devicesDir, HERE, "onboarding.jsonl"), "utf8"),
    ).toContain(`shown:${HERE}`);
  });
});
