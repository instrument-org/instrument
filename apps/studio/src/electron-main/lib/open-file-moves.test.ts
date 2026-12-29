import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The Mac's module, which each test stands in for.
vi.mock("./mac-native", () => ({ pathOfFileId: vi.fn() }));

import {
  fileIdAt,
  rememberReplaced,
  watchFileId,
  whereFileMoved,
} from "./open-file-moves";

let root: string;
beforeEach(async () => {
  root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "open-file-moves-")),
  );
});
afterEach(async () => {
  await fs.rm(root, { force: true, recursive: true });
});

const at = (...names: string[]) => path.join(root, ...names);

/** A file a viewer has open. */
async function openFile(name: string) {
  await fs.writeFile(at(name), "text");
  await watchFileId(at(name));
  return at(name);
}

/** The disk's answer for an id: the path under the test's folder that has it now. */
async function pathOf(_folder: string, fileId: string) {
  for (const entry of await fs.readdir(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    const found = path.join(entry.parentPath, entry.name);
    if (String((await fs.stat(found, { bigint: true })).ino) === fileId) {
      return found;
    }
  }
  return undefined;
}

const where = (file: string) =>
  whereFileMoved(file, { pathOf, staysAwayMs: 0 });

it("finds a file renamed, then moved again, with its first folder gone", async () => {
  await fs.mkdir(at("Trips"));
  const file = await openFile(path.join("Trips", "plan.md"));
  await fs.rename(file, at("packing.md"));
  await fs.rm(at("Trips"), { recursive: true });
  expect(await where(file)).toBe(at("packing.md"));
  await fs.rename(at("packing.md"), at("list.md"));
  expect(await where(at("packing.md"))).toBe(at("list.md"));
});

it("follows no file into the Trash, and none it never saw", async () => {
  const file = await openFile("plan.md");
  await fs.mkdir(at(".Trash"));
  await fs.rename(file, at(".Trash", "plan.md"));
  expect(await where(file)).toBeUndefined();
  expect(await where(at("never.md"))).toBeUndefined();
});

it("stays with a path a save leaves empty for a moment", async () => {
  const file = await openFile("plan.md");
  await fs.rename(file, at("plan.md~"));
  const asked = whereFileMoved(file, { pathOf, staysAwayMs: 50 });
  await fs.writeFile(file, "saved");
  expect(await asked).toBeUndefined();
});

it("finds a moved file a save replaces while it is looked for", async () => {
  const file = await openFile("plan.md");
  await fs.rename(file, at("moved.md"));
  let isSaved = false;
  const asked = whereFileMoved(file, {
    pathOf: async (folder, fileId) => {
      if (!isSaved) {
        isSaved = true;
        await fs.writeFile(at("staged"), "saved");
        const [replaced, by] = await Promise.all(
          [at("moved.md"), at("staged")].map(fileIdAt),
        );
        if (replaced && by) {
          rememberReplaced(replaced, by);
        }
        await fs.rename(at("staged"), at("moved.md"));
      }
      return pathOf(folder, fileId);
    },
    staysAwayMs: 0,
  });
  expect(await asked).toBe(at("moved.md"));
});
