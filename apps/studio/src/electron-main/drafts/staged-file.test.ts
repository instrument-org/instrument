import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { temporaryFiles } from "./staged-file";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "temporary-files-"));
});

afterEach(() => {
  fs.rmSync(dir, { force: true, recursive: true });
});

it("keeps each file given to a box with no draft until the next launch, once each", async () => {
  const root = path.join(dir, "temporary");
  const from = path.join(dir, "IMG_1.mov");
  fs.writeFileSync(from, "a video");
  const stage = (itemId: string) => ({
    content: { path: from },
    itemId,
    name: "IMG_1.mov",
  });
  const run = temporaryFiles(() => root);
  const first = await run.stage(stage("a"));
  const second = await run.stage(stage("b"));
  // Its owner deletes it, and the box is drawn again.
  fs.rmSync(from);
  expect(await run.stage(stage("a"))).toEqual(first);
  expect(second.path).not.toBe(first.path);
  expect(fs.readFileSync(second.path, "utf8")).toBe("a video");

  await temporaryFiles(() => root).clear();
  expect(fs.existsSync(root)).toBe(false);
});

it("is asked for again after a copy that failed", async () => {
  const from = path.join(dir, "IMG_1.mov");
  const files = temporaryFiles(() => path.join(dir, "temporary"));
  const stage = () =>
    files.stage({ content: { path: from }, itemId: "a", name: "IMG_1.mov" });
  await expect(stage()).rejects.toThrow("ENOENT");
  fs.writeFileSync(from, "a video");
  expect((await stage()).size).toBe(7);
});
