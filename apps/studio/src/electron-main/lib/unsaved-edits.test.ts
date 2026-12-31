import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const machine = vi.hoisted(() => ({ dir: "" }));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceMachineDir: () => machine.dir,
}));

const { readUnsavedEdits, removeUnsavedEdits, writeUnsavedEdits } =
  await import("./unsaved-edits");

// A newline and bytes that are not text, which the first line must not claim.
const EDITED = new Uint8Array([0x25, 0x0a, 0xff, 0x00, 0x0a, 0x7b]);

beforeEach(async () => {
  machine.dir = await fs.mkdtemp(path.join(os.tmpdir(), "unsaved-edits-"));
});
afterEach(async () => {
  await fs.rm(machine.dir, { force: true, recursive: true });
});

it("gives back a file's edits until they are dropped", async () => {
  const form = path.join(machine.dir, "form.pdf");
  await writeUnsavedEdits({ baseVersion: "a", data: EDITED, path: form });

  // The file has changed since, which is the opener's to say.
  expect(await readUnsavedEdits({ path: form, version: "b" })).toEqual({
    baseVersion: "a",
    data: EDITED,
  });

  await removeUnsavedEdits(form);
  expect(await readUnsavedEdits({ path: form, version: "a" })).toBeNull();
});

it("follows a file renamed while closed, and never gives a copy its edits", async () => {
  const form = path.join(machine.dir, "form.pdf");
  const other = path.join(machine.dir, "other.pdf");
  await fs.writeFile(form, "form");
  await writeUnsavedEdits({ baseVersion: "a", data: EDITED, path: form });

  expect(await readUnsavedEdits({ path: other, version: "a" })).toBeNull();

  await fs.rm(form);
  expect(await readUnsavedEdits({ path: other, version: "b" })).toBeNull();
  expect(await readUnsavedEdits({ path: other, version: "a" })).toEqual({
    baseVersion: "a",
    data: EDITED,
  });

  await fs.writeFile(other, "form");
  expect(await readUnsavedEdits({ path: form, version: "a" })).toBeNull();
});

it("does not take edits it can't read for none", async () => {
  const form = path.join(machine.dir, "form.pdf");
  await writeUnsavedEdits({ baseVersion: "a", data: EDITED, path: form });
  const folder = path.join(machine.dir, "unsaved-edits");
  const [name = ""] = await fs.readdir(folder);
  // A folder in the file's place is there, and fails to read as a file.
  await fs.rm(path.join(folder, name));
  await fs.mkdir(path.join(folder, name));

  await expect(
    readUnsavedEdits({ path: form, version: "a" }),
  ).rejects.toThrow();
});
