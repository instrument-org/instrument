import {
  cloudServiceOf,
  serviceOnDisk,
} from "@instrument-org/workspace/cloud-service";
import { canonicalizeThroughMissing } from "@instrument-org/workspace/host-path";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CLOUD_FILE_CHECKS } from "@/electron-main/lib/dataless";

import { filesState } from "./files";

// What main serves shows the folder panel on a window, and no test opens one.
vi.mock("@/electron-main/lib/folder-panel", () => ({}));
vi.mock("@/electron-main/windows/calling-window", () => ({}));
vi.mock("@/electron-main/windows/foreground", () => ({}));

let dir: string | undefined;
afterEach(() => {
  vi.unstubAllEnvs();
  if (dir) {
    fs.rmSync(dir, { force: true, recursive: true });
    dir = undefined;
  }
});

describe("main's state of the cloud folders, as the host reads it", () => {
  it("answers each file's cloud service as main's own check does", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "main-state-files-"));
    const oneDrive = path.join(dir, "OneDrive - Acme");
    fs.mkdirSync(oneDrive);
    const syncthing = path.join(dir, "Sync");
    fs.mkdirSync(path.join(syncthing, ".stfolder"), { recursive: true });
    vi.stubEnv("OneDrive", oneDrive);
    const home = os.homedir();
    const { cloud } = filesState.full().files;
    if (!cloud) {
      throw new Error("Main sent no cloud folders");
    }

    for (const file of [
      path.join(home, "Library", "Mobile Documents", "Notes", "list.md"),
      path.join(home, "Library", "CloudStorage", "Dropbox", "list.md"),
      path.join(home, "Documents", "list.md"),
      path.join(home, "Desktop", "list.md"),
      path.join(oneDrive, "list.md"),
      path.join(syncthing, "list.md"),
      path.join(dir, "list.md"),
    ]) {
      // What the host answers (`cloudServiceFrom`): the file with its links
      // resolved, over the folders main sent.
      const resolved =
        canonicalizeThroughMissing(file, (existing) =>
          fs.realpathSync.native(existing),
        ) ?? file;
      const inHost = cloudServiceOf(resolved, {
        ...cloud,
        googleDriveRoots: [],
        serviceOnDisk: (at) => serviceOnDisk([file, at], { home: cloud.home }),
        syncsToICloud: (folder) => cloud.syncsToICloud[folder],
      });
      expect({ file, service: inHost }).toEqual({
        file,
        service: CLOUD_FILE_CHECKS.cloudServiceOf(file),
      });
    }
  });
});
