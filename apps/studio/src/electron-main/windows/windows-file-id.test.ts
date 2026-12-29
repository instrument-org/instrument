import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

import { pathOfWindowsFileId } from "./windows-file-id";

it.runIf(process.platform === "win32")(
  "finds a file by its id where it was moved, and nothing once it is deleted",
  async () => {
    // Its long name, which the answer has: a runner's temp folder can be short.
    const root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), "windows-file-id-")),
    );
    try {
      const { ino } = await fs
        .writeFile(path.join(root, "plan.md"), "text")
        .then(() => fs.stat(path.join(root, "plan.md"), { bigint: true }));
      await fs.mkdir(path.join(root, "Café"));
      const moved = path.join(root, "Café", "list.md");
      await fs.rename(path.join(root, "plan.md"), moved);
      expect(pathOfWindowsFileId(root, String(ino))?.toLowerCase()).toBe(
        moved.toLowerCase(),
      );
      await fs.rm(moved);
      expect(pathOfWindowsFileId(root, String(ino))).toBeUndefined();
    } finally {
      await fs.rm(root, { force: true, recursive: true });
    }
  },
);
