import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resolveThroughAliases } from "./finder-entries";

let folder: string;

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), "finder-entries-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(folder, { force: true, recursive: true });
});

// Only macOS keeps files by name only, and only there is one told apart.
describe.skipIf(process.platform !== "darwin")("resolveThroughAliases", () => {
  it("asks the system about a small file kept in the cloud without reading it", async () => {
    // Extended rather than written, it has a size and no blocks on disk,
    // which is how a file whose contents are only in the cloud looks.
    const inCloud = path.join(folder, "note");
    await fs.writeFile(inCloud, "");
    await fs.truncate(inCloud, 1000);
    const opens = vi.spyOn(fs, "open");
    const resolve = vi.fn(async () => undefined);

    await expect(resolveThroughAliases(inCloud, resolve)).resolves.toBe(
      inCloud,
    );
    expect(resolve).toHaveBeenCalledWith(inCloud);
    expect(opens).not.toHaveBeenCalled();
  });

  it("reads a small file on disk to tell it is no alias, without asking the system", async () => {
    const here = path.join(folder, "note.txt");
    await fs.writeFile(here, "notes for the week");
    const resolve = vi.fn(async () => undefined);

    await expect(resolveThroughAliases(here, resolve)).resolves.toBe(here);
    expect(resolve).not.toHaveBeenCalled();
  });
});
