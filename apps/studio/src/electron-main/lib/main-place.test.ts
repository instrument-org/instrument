import { DeviceIdSchema } from "@instrument-org/workspace/device";
import {
  CopierClient,
  installRecordsCopier,
} from "@instrument-org/workspace/local-records";
import { storeFolders } from "@instrument-org/workspace/synced-stores";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  browserSessionDir,
  mainDevicesFolder,
  mainStoreFolders,
  setMainPlace,
} from "./main-place";
import { beginWorkspaceRun } from "./workspace-run";

const device = DeviceIdSchema.parse("dev_0123ABCD");
let uninstall: () => void = () => undefined;

async function startedPlace() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "main-place-"));
  const rootDir = path.join(dir, "workspace");
  const copier = new CopierClient({
    connect: () => {
      throw new Error("The test never starts the copier");
    },
    device,
    folderDataDir: workspaceLayout(rootDir).dataDir,
    machineDir: path.join(dir, "machine"),
  });
  uninstall = installRecordsCopier(copier);
  setMainPlace({ copier, device, rootDir });
  return { copier, rootDir };
}

afterEach(() => {
  uninstall();
});

describe("main's place", () => {
  it("opens a store where the workspace's place does", async () => {
    const { rootDir } = await startedPlace();
    expect(mainStoreFolders("guides")).toEqual(
      storeFolders("guides", { device, rootDir }),
    );
  });

  it("reads the devices folder in the copier's local copy", async () => {
    const { copier, rootDir } = await startedPlace();
    expect(mainDevicesFolder()).toEqual({
      copy: copier,
      devicesDir: storeFolders("bookmarks", { device, rootDir }).devicesDir,
    });
  });

  it("finds the browser's profile in the machine folder before the workspace starts", () => {
    const machineDir = path.join(os.tmpdir(), "main-place-machine");
    beginWorkspaceRun({ id: "w1", kind: "unplaced", machineDir });
    expect(browserSessionDir()).toBe(
      path.join(machineDir, "browser", "browser-session"),
    );
  });
});
