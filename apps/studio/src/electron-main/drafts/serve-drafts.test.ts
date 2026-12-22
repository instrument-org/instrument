import {
  type CopierClient,
  DeviceIdSchema,
  newDeviceId,
  whenWorkspaceHasPhone,
} from "@instrument-org/workspace/electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import { startMainPlace } from "@/tests/main-place";

import { openDrafts } from "./serve-drafts";

const workspace = vi.hoisted(() => ({ dir: "" }));

vi.mock("electron", () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  shell: { trashItem: vi.fn() },
}));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  getWorkspaceFolder: () => workspace.dir,
  workspaceWindowDir: () => path.join(workspace.dir, "window"),
}));
vi.mock("../lib/electron-logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
// The real look, watched for the folder it is given.
vi.mock("@instrument-org/workspace/electron", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@instrument-org/workspace/electron")>();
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

  openDrafts(HERE);

  await vi.waitFor(() => {
    expect(whenWorkspaceHasPhone).toHaveBeenCalled();
  });
  await expect(
    vi.mocked(whenWorkspaceHasPhone).mock.results[0]?.value,
  ).resolves.toBe(true);
});
