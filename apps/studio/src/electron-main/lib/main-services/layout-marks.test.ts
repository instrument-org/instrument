import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import { readWorkspaceIdentity } from "@instrument-org/workspace/launch";
import { layoutMarksService } from "./layout-marks";

const folders = vi.hoisted(() => ({ running: "" }));

// The workspace this run placed, which a migration given another folder
// must leave as it is.
vi.mock("../get-workspace-folder", () => ({
  getWorkspaceFolder: () => folders.running,
}));

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "layout-marks-"));
  made.push(dir);
  return dir;
}

it("keeps each mark in the workspace the migration was given", async () => {
  folders.running = tempDir();
  const migrated = tempDir();

  await layoutMarksService().write(migrated, { legacyProjectsMigrated: true });

  expect(readWorkspaceIdentity(migrated).legacyProjectsMigrated).toBe(true);
  expect(
    readWorkspaceIdentity(folders.running).legacyProjectsMigrated,
  ).not.toBe(true);
});
