import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getPath: () => "" } }));
vi.mock("./file-thumbnails", () => ({ pruneThumbnails: vi.fn() }));

const { keepDrawingPicture, keptDrawingPicture } =
  await import("./drawing-pictures");

let deps: { dir: string };
const digest = "a".repeat(64);

beforeEach(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "drawing-pictures-"));
  deps = { dir: path.join(root, "kept") };
});

afterEach(async () => {
  await fs.rm(path.dirname(deps.dir), { force: true, recursive: true });
});

it("reads back the picture kept for a drawing in its theme, and none for another", async () => {
  expect(await keptDrawingPicture(digest, "light", deps)).toBeNull();
  await keepDrawingPicture(digest, "light", "<svg/>", deps);
  expect(await keptDrawingPicture(digest, "light", deps)).toBe("<svg/>");
  expect(await keptDrawingPicture(digest, "dark", deps)).toBeNull();
  expect(await keptDrawingPicture("b".repeat(64), "light", deps)).toBeNull();
});
